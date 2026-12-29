// 删除一篇（App 重新同步时先清掉旧文件，避免残留旧图片）
export default defineEventHandler(async event => {
  const id = getRouterParam(event, 'id') || '';
  if (!LIBRARY_ID.test(id)) throw createError({ statusCode: 400, statusMessage: 'bad id' });
  return { ok: true, removed: await deleteLibraryArticle(id) };
});
