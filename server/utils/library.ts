import type { H3Event } from 'h3';

/**
 * 云端文章：「文章存档」App 同步上来的，和快捷指令让服务器保存的。存在 R2 存储桶（绑定名 LIBRARY）里；
 * 没绑存储桶时（本地开发、Docker）存在 unstorage 的 kv 里。
 * 每个文件一个对象：wxlib:<id>:<路径>；meta.json 单独放 wxlibmeta:<id>，列表页只扫这一类。
 * id 由文章 key（或链接）算出，同一篇重复同步会覆盖。
 * R2 超出免费额度会计费（额度按整个账户算），写入入口先过 writeBlockReason()（见 usage.ts）。
 */
export const LIBRARY_ID = /^[0-9a-f]{16}$/;
export const LIBRARY_PATH = /^(index\.html|article\.md|meta\.json|assets\/[0-9a-f]{16}\.[a-z0-9]{1,5})$/;
export const LIBRARY_MAX_BYTES = 25 * 1024 * 1024; // 单个文件上限

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  json: 'application/json; charset=utf-8',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

interface R2Binding {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: Uint8Array): Promise<unknown>;
  delete(keys: string | string[]): Promise<void>;
  list(options: { prefix?: string; cursor?: string }): Promise<{
    objects: { key: string; size: number }[];
    truncated: boolean;
    cursor?: string;
  }>;
}

export function libraryKey(id: string, path: string): string {
  return path === 'meta.json' ? `wxlibmeta:${id}` : `wxlib:${id}:${path.replace('/', ':')}`;
}

export function libraryMime(path: string): string {
  return MIME[path.split('.').pop() || ''] || 'application/octet-stream';
}

// Nitro 在网页请求和队列消息两种入口都会把绑定放进 globalThis.__env__（队列消息没有 event）
interface CloudflareEnv {
  LIBRARY?: R2Binding;
  SAVE_QUEUE?: QueueBinding;
  /** 服务器状态页和用量闸门：只读的 Account Analytics 令牌和账户 id（wrangler secret） */
  CF_ANALYTICS_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
}

export function cloudflareEnv(): CloudflareEnv | undefined {
  return (globalThis as { __env__?: CloudflareEnv }).__env__;
}

export interface QueueBinding {
  send(body: unknown, options?: { delaySeconds?: number }): Promise<void>;
}

function bucket(): R2Binding | undefined {
  return cloudflareEnv()?.LIBRARY;
}

export async function putLibraryFile(_event: H3Event | undefined, key: string, body: Uint8Array): Promise<void> {
  const r2 = bucket();
  if (r2) await r2.put(key, body);
  else await useStorage('kv').setItemRaw(key, body);
}

export async function getLibraryFile(_event: H3Event | undefined, key: string): Promise<Uint8Array | null> {
  const r2 = bucket();
  if (r2) {
    const object = await r2.get(key);
    return object ? new Uint8Array(await object.arrayBuffer()) : null;
  }
  return (await useStorage('kv').getItemRaw<Uint8Array>(key)) ?? null;
}

export async function removeLibraryKeys(keys: string[]): Promise<void> {
  const r2 = bucket();
  if (!r2) {
    await Promise.all(keys.map(key => useStorage('kv').removeItem(key)));
    return;
  }
  for (let i = 0; i < keys.length; i += 1000) await r2.delete(keys.slice(i, i + 1000)); // 删除不计费
}

/** 列出对象和字节数。R2 每次最多列 1000 个，算 1 次 A 类操作 */
export async function listLibraryKeys(prefix = ''): Promise<{ name: string; size: number }[]> {
  const r2 = bucket();
  if (!r2) {
    const storage = useStorage('kv');
    const names = await storage.getKeys(prefix);
    return Promise.all(
      names.map(async name => ({ name, size: (await storage.getItemRaw<Uint8Array>(name))?.length ?? 0 }))
    );
  }
  const keys: { name: string; size: number }[] = [];
  let cursor: string | undefined;
  do {
    const page = await r2.list({ prefix, cursor });
    keys.push(...page.objects.map(object => ({ name: object.key, size: object.size })));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

export async function deleteLibraryArticle(id: string): Promise<number> {
  const keys = [...(await listLibraryKeys(`wxlib:${id}:`)).map(key => key.name), `wxlibmeta:${id}`];
  await removeLibraryKeys(keys);
  return keys.length;
}

export function readLibraryParams(event: H3Event): { id: string; path: string } {
  const id = getRouterParam(event, 'id') || '';
  const path = getRouterParam(event, 'path') || '';
  if (!LIBRARY_ID.test(id) || !LIBRARY_PATH.test(path)) {
    throw createError({ statusCode: 400, statusMessage: 'bad library path' });
  }
  return { id, path };
}

export interface LibraryEntry {
  id: string;
  meta: {
    title: string;
    author?: string;
    date?: string;
    source?: string;
    images?: number;
    imagesSaved?: number;
    savedAt?: number;
  };
}

// 全部云端文章，新的在前（meta 是 App 上传的 meta.json 原样内容）
export async function listLibrary(event: H3Event): Promise<LibraryEntry[]> {
  const ids = (await listLibraryKeys('wxlibmeta:'))
    .map(key => key.name.split(':').pop()!)
    .filter(id => LIBRARY_ID.test(id));
  const entries = await Promise.all(
    ids.map(async id => {
      const raw = await getLibraryFile(event, `wxlibmeta:${id}`);
      try {
        return { id, meta: JSON.parse(new TextDecoder().decode(raw!)) } as LibraryEntry;
      } catch {
        return null;
      }
    })
  );
  return entries.filter(entry => entry !== null).sort((a, b) => (b.meta.savedAt ?? 0) - (a.meta.savedAt ?? 0));
}

/**
 * 待下载清单：没装 App 的设备（比如不开开发者模式的 iPhone）在 /library/add 发来链接，装了 App 的手机打开时取走并下载。
 * 只存链接，文章仍由手机直接向微信下载。整份清单放一个对象里，App 轮询只花读取额度（列举算写入一类的 A 类操作）。
 * shortcut: 读-改-写没有加锁，同一瞬间「发来」和「取走」可能丢一条；个人使用够用，多人共用时改成每条一个键。
 */
export interface InboxItem {
  id: string;
  url: string;
  at: number;
}

const INBOX_KEY = 'wxinbox';
const WECHAT_LINK = /https?:\/\/mp\.weixin\.qq\.com\/[^\s<>"'，。）)]+/;

export function findWeChatLink(text: string): string | undefined {
  return text.match(WECHAT_LINK)?.[0]?.slice(0, 2000);
}

// 待下载清单和已删除清单都是整份 JSON 数组放一个键里
async function readList<T>(key: string): Promise<T[]> {
  const raw = await getLibraryFile(undefined, key);
  try {
    return raw ? JSON.parse(new TextDecoder().decode(raw)) : [];
  } catch {
    return [];
  }
}

async function writeList(key: string, items: unknown[]): Promise<void> {
  await putLibraryFile(undefined, key, new TextEncoder().encode(JSON.stringify(items)));
}

export async function readInbox(_event: H3Event): Promise<InboxItem[]> {
  return readList<InboxItem>(INBOX_KEY);
}

async function writeInbox(_event: H3Event, items: InboxItem[]): Promise<void> {
  await writeList(INBOX_KEY, items);
}

export async function addToInbox(event: H3Event, url: string): Promise<InboxItem> {
  const items = await readInbox(event);
  const existing = items.find(item => item.url === url);
  if (existing) return existing;
  const item = { id: crypto.randomUUID().replaceAll('-', '').slice(0, 16), url, at: Date.now() };
  await writeInbox(event, [...items, item].slice(-200));
  return item;
}

export async function removeFromInbox(event: H3Event, id: string): Promise<void> {
  const items = await readInbox(event);
  if (items.some(item => item.id === id))
    await writeInbox(
      event,
      items.filter(item => item.id !== id)
    );
}

/**
 * 已删除清单：在网页或某台手机上删掉的云端文章 id，其他手机下拉刷新时据此删掉自己那份。
 * 不能只凭「服务器上没有了」判断：列表偶尔读取失败漏掉一篇，就会误删手机上唯一的一份。
 */
export interface DeletedItem {
  id: string;
  at: number;
}

const DELETED_KEY = 'wxdeleted';

export function readDeleted(): Promise<DeletedItem[]> {
  return readList<DeletedItem>(DELETED_KEY);
}

export async function addDeleted(id: string): Promise<void> {
  const items = (await readDeleted()).filter(item => item.id !== id);
  // shortcut: 只留最近 500 条，一台手机很久不刷新、期间删了更多篇时，早删的那些会留在它上面
  await writeList(DELETED_KEY, [...items, { id, at: Date.now() }].slice(-500));
}
