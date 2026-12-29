/**
 * 免费额度用量（Cloudflare GraphQL 分析接口，有几分钟延迟），给服务器状态页和写入闸门用。
 * Workers、队列超出免费额度只会失败、不扣费；R2 超出会计费，所以写入前先看 R2 用量，接近免费额度就拒绝写入。
 * 额度按整个账户算（账户里别的存储桶、Worker 也占）。
 * shortcut: 额度写死为 2026 年的免费额度，Cloudflare 调整或换套餐后要改；「本月」按 UTC 自然月算，账单周期可能不同
 */
export interface Meter {
  name: string;
  used: number;
  limit: number;
  unit?: 'bytes';
}

export const R2_FREE = { storage: 10_000_000_000, classA: 1_000_000, classB: 10_000_000 };
const BLOCK_AT = 0.9;

const QUERY = `query($a: String!, $d: Date!, $t: Time!, $m: Time!) { viewer { accounts(filter: {accountTag: $a}) {
  workers: workersInvocationsAdaptive(limit: 1000, filter: {datetime_geq: $t}) { sum { requests } }
  queues: queueMessageOperationsAdaptiveGroups(limit: 10, filter: {date: $d}) { sum { billableOperations } }
  r2ops: r2OperationsAdaptiveGroups(limit: 1000, filter: {datetime_geq: $m}) { sum { requests } dimensions { actionType } }
  r2storage: r2StorageAdaptiveGroups(limit: 100, filter: {datetime_geq: $m}) { max { payloadSize metadataSize } dimensions { bucketName } }
} } }`;

interface Row {
  sum?: Record<string, number>;
  max?: Record<string, number>;
  dimensions?: { actionType?: string };
}

export interface Usage {
  r2: { storage: number; classA: number; classB: number };
  today: Meter[];
}

/** R2 操作分类：Get/Head 读类为 B 类，删除类不计费，其余（写入、列举等）为 A 类 */
export function r2Class(action = ''): 'A' | 'B' | 'free' {
  if (/^(Get|Head)|^UsageSummary$/.test(action)) return 'B';
  if (/^(Delete|Abort)/.test(action)) return 'free';
  return 'A';
}

/** 没配令牌返回 null；取不到时抛错 */
export async function fetchUsage(): Promise<Usage | null> {
  const env = cloudflareEnv();
  const token = env?.CF_ANALYTICS_TOKEN ?? process.env.CF_ANALYTICS_TOKEN;
  const account = env?.CF_ACCOUNT_ID ?? process.env.CF_ACCOUNT_ID;
  if (!token || !account) return null;

  const now = new Date().toISOString();
  const day = now.slice(0, 10);
  const variables = { a: account, d: day, t: `${day}T00:00:00Z`, m: `${now.slice(0, 7)}-01T00:00:00Z` };
  const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: QUERY, variables }),
  });
  const json = (await res.json()) as { data?: { viewer?: { accounts?: Record<string, Row[]>[] } }; errors?: unknown };
  const acc = json.data?.viewer?.accounts?.[0];
  if (!res.ok || !acc) throw new Error(`analytics ${res.status} ${JSON.stringify(json.errors ?? '')}`.slice(0, 200));

  const total = (rows: Row[] = [], field: string, keep: (action?: string) => boolean = () => true) =>
    rows.filter(r => keep(r.dimensions?.actionType)).reduce((n, r) => n + (r.sum?.[field] ?? 0), 0);
  return {
    r2: {
      // 每个存储桶取本月最高值再相加：偏保守（账单按月平均算）
      storage: (acc.r2storage ?? []).reduce((n, r) => n + (r.max?.payloadSize ?? 0) + (r.max?.metadataSize ?? 0), 0),
      classA: total(acc.r2ops, 'requests', action => r2Class(action) === 'A'),
      classB: total(acc.r2ops, 'requests', action => r2Class(action) === 'B'),
    },
    today: [
      { name: 'Workers 请求', used: total(acc.workers, 'requests'), limit: 100_000 },
      { name: '队列操作', used: total(acc.queues, 'billableOperations'), limit: 10_000 },
    ],
  };
}

export function r2Meters(r2: Usage['r2']): Meter[] {
  return [
    { name: 'R2 存储', used: r2.storage, limit: R2_FREE.storage, unit: 'bytes' },
    { name: 'R2 写入（A 类）', used: r2.classA, limit: R2_FREE.classA },
    { name: 'R2 读取（B 类）', used: r2.classB, limit: R2_FREE.classB },
  ];
}

export function blockReason(r2: Usage['r2']): string | undefined {
  if (r2.storage >= R2_FREE.storage * BLOCK_AT) return 'R2 存储已用到免费额度的 90%';
  if (r2.classA >= R2_FREE.classA * BLOCK_AT) return '本月 R2 写入类操作已用到免费额度的 90%';
  if (r2.classB >= R2_FREE.classB * BLOCK_AT) return '本月 R2 读取类操作已用到免费额度的 90%';
}

let cached: { at: number; reason?: string } | undefined;

/**
 * 写入前调用：返回拒绝原因，没有就可以写。结果在同一个 Worker 实例里缓存 10 分钟（一篇文章几十个文件不用每次都查）。
 * shortcut: 没配令牌或分析接口取不到时放行（不因为统计故障停用）；R2 用量离额度很远时足够，接近额度时要配好令牌
 */
export async function writeBlockReason(): Promise<string | undefined> {
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.reason;
  try {
    const usage = await fetchUsage();
    cached = { at: Date.now(), reason: usage ? blockReason(usage.r2) : undefined };
  } catch (error) {
    console.error('usage check failed', error);
    return undefined;
  }
  return cached.reason;
}

export async function assertWritable(): Promise<void> {
  const reason = await writeBlockReason();
  if (reason) throw createError({ statusCode: 507, statusMessage: 'paused to stay in free tier', message: reason });
}
