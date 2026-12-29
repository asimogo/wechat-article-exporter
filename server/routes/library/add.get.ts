const escape = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  );

// 手机网页：把公众号文章链接发给装了「文章存档」App 的手机。?url= 带链接（快捷指令用）时直接加入待下载清单
export default defineEventHandler(async event => {
  const query = getQuery(event);
  const text = String(query.url ?? '');
  const link = text ? findWeChatLink(text) : undefined;
  if (link) {
    await addToInbox(event, link);
    // 跳到不带链接的地址：刷新页面不会重复发送
    return sendRedirect(event, '/library/add?sent=1');
  }
  const items = await readInbox(event);

  let notice = '';
  if (query.sent) notice = '<p class="ok">已发送。打开装有「文章存档」的手机，就会自动下载。</p>';
  else if (text) notice = '<p class="bad">没有找到公众号文章链接（mp.weixin.qq.com 开头）。</p>';

  setResponseHeader(event, 'Content-Type', 'text/html; charset=utf-8');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="发送文章">
<title>发送到文章存档</title><style>
body{font:17px/1.5 -apple-system,"PingFang SC",sans-serif;margin:0;padding:24px 18px;background:#f2f2f7;color:#111}
h1{font-size:24px;margin:0 0 16px}form{display:flex;flex-direction:column;gap:12px}
textarea{font:inherit;padding:12px;border:0;border-radius:12px;min-height:84px}
button{font:inherit;font-weight:600;padding:14px;border:0;border-radius:12px;background:#07c160;color:#fff}
button.secondary{background:#fff;color:#07c160}.ok{color:#07c160}.bad{color:#d33}
ul{padding:0;list-style:none;font-size:13px;color:#666;word-break:break-all}li{padding:6px 0;border-bottom:1px solid #e5e5ea}
</style></head><body><h1>发送到文章存档</h1>${notice}
<form action="/library/add" method="get">
<button type="button" id="paste">粘贴并发送</button>
<textarea name="url" placeholder="或者在这里粘贴公众号文章链接"></textarea>
<button type="submit" class="secondary">发送</button></form>
<p style="font-size:13px;color:#666">在微信里点「···」→「复制链接」，回到这里点「粘贴并发送」。</p>
<h2 style="font-size:15px">等待下载（${items.length}）</h2><ul>${items
    .map(item => `<li>${escape(item.url)}</li>`)
    .join('')}</ul>
<script>
document.getElementById('paste').onclick = async () => {
  try {
    const text = await navigator.clipboard.readText();
    location.href = '/library/add?url=' + encodeURIComponent(text);
  } catch (e) {
    alert('读取剪贴板失败，请把链接粘贴到下面的输入框里再点「发送」。');
  }
};
</script></body></html>`;
});
