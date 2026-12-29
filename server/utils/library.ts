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

// 图片是二进制：Workers 上直接用 KV 绑定（unstorage 的 KV 驱动会转成 base64，多占三分之一空间）；本地开发走 unstorage
function binding(event: H3Event): KVBinding | undefined {
  return (event.context as { cloudflare?: { env?: { KV?: KVBinding } } }).cloudflare?.env?.KV;
}

export async function putLibraryFile(event: H3Event, key: string, body: Uint8Array): Promise<void> {
  const kv = binding(event);
  if (kv) await kv.put(key, body);
  else await useStorage('kv').setItemRaw(key, body);
}

export async function getLibraryFile(event: H3Event, key: string): Promise<Uint8Array | null> {
  const kv = binding(event);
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
