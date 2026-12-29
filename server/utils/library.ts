import type { H3Event } from 'h3';

/**
 * 「文章存档」iOS App 同步上来的文章，存在已绑定的 KV 里（免费额度：1 GB、每天 1000 次写入）。
 * 每个文件一条：wxlib:<id>:<路径>；meta.json 单独放 wxlibmeta:<id>，列表页只扫这一类键。
 * id 由 App 按文章 key（或链接）算出，同一篇重复同步会覆盖。
 */
export const LIBRARY_ID = /^[0-9a-f]{16}$/;
export const LIBRARY_PATH = /^(index\.html|article\.md|meta\.json|assets\/[0-9a-f]{16}\.[a-z0-9]{1,5})$/;
export const LIBRARY_MAX_BYTES = 25 * 1024 * 1024; // KV 单值上限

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

interface KVBinding {
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
  put(key: string, value: Uint8Array): Promise<void>;
}

export function libraryKey(id: string, path: string): string {
  return path === 'meta.json' ? `wxlibmeta:${id}` : `wxlib:${id}:${path.replace('/', ':')}`;
}

export function libraryMime(path: string): string {
  return MIME[path.split('.').pop() || ''] || 'application/octet-stream';
}

// 图片是二进制：Workers 上直接用 KV 绑定（unstorage 的 KV 驱动会转成 base64，多占三分之一空间）；本地开发走 unstorage。
// Nitro 在网页请求和队列消息两种入口都会把绑定放进 globalThis.__env__（队列消息没有 event）
export function cloudflareEnv(): { KV?: KVBinding; SAVE_QUEUE?: QueueBinding } | undefined {
  return (globalThis as { __env__?: { KV?: KVBinding; SAVE_QUEUE?: QueueBinding } }).__env__;
}

export interface QueueBinding {
  send(body: unknown, options?: { delaySeconds?: number }): Promise<void>;
}

function binding(): KVBinding | undefined {
  return cloudflareEnv()?.KV;
}

export async function putLibraryFile(_event: H3Event | undefined, key: string, body: Uint8Array): Promise<void> {
  const kv = binding();
  if (kv) await kv.put(key, body);
  else await useStorage('kv').setItemRaw(key, body);
}

export async function getLibraryFile(_event: H3Event | undefined, key: string): Promise<Uint8Array | null> {
  const kv = binding();
  if (kv) {
    const buf = await kv.get(key, 'arrayBuffer');
    return buf ? new Uint8Array(buf) : null;
  }
  return (await useStorage('kv').getItemRaw<Uint8Array>(key)) ?? null;
}

export async function deleteLibraryArticle(id: string): Promise<number> {
  const kv = useStorage('kv');
  const keys = [...(await kv.getKeys(`wxlib:${id}`)), `wxlibmeta:${id}`];
  await Promise.all(keys.map(key => kv.removeItem(key)));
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
  const ids = (await useStorage('kv').getKeys('wxlibmeta'))
    .map(key => key.split(':').pop()!)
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
 * 只存链接，文章仍由手机直接向微信下载。整份清单放一个键里，App 轮询只花读取额度（列举键每天只有 1000 次）。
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
 * 不能只凭「服务器上没有了」判断：KV 列表有延迟，刚同步上来的文章可能暂时不在列表里，会误删手机上唯一的一份。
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
