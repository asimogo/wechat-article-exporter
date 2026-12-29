export default defineEventHandler(async event => {
  const { id, path } = readLibraryParams(event);
  const body = await getLibraryFile(event, libraryKey(id, path));
  if (!body) throw createError({ statusCode: 404, statusMessage: 'not found' });
  setResponseHeaders(event, {
    'Content-Type': libraryMime(path),
    // 文章网页来自微信：放进沙盒（不执行脚本、不同源），避免读到本站的登录信息和数据
    'Content-Security-Policy': 'sandbox',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=300',
  });
  return body;
});
