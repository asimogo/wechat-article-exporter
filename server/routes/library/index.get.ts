const escape = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  );

// 云端文章列表（由「文章存档」App 同步上来）
export default defineEventHandler(async event => {
  const items = await listLibrary(event);

  const rows = items
    .map(({ id, meta }) => {
      const missing = (meta.images ?? 0) - (meta.imagesSaved ?? 0);
      return `<li><a href="/library/${id}/index.html">${escape(meta.title)}</a>
<div>${escape(meta.author)} · ${escape(meta.date)}${missing > 0 ? ` · <b>缺 ${missing} 张图</b>` : ''}
 · <a href="/library/${id}/article.md">Markdown</a>${meta.source?.startsWith('https://mp.weixin.qq.com/') ? ` · <a href="${escape(meta.source)}" rel="noreferrer">原文</a>` : ''}</div></li>`;
    })
    .join('\n');

  setResponseHeader(event, 'Content-Type', 'text/html; charset=utf-8');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>云端文章存档</title><style>
body{font:16px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;max-width:760px;margin:0 auto;padding:24px 16px;color:#222}
h1{font-size:22px}ul{list-style:none;padding:0}li{padding:12px 0;border-bottom:1px solid #eee}
li>a{font-size:17px;color:#111;text-decoration:none}li div{font-size:13px;color:#888}li div a{color:#576b95}b{color:#c60}
</style></head><body><h1>云端文章存档 · ${items.length} 篇</h1>
${items.length ? `<ul>${rows}</ul>` : '<p>还没有文章。在 iPhone 上的「文章存档」里点「同步到服务器」。</p>'}
</body></html>`;
});
