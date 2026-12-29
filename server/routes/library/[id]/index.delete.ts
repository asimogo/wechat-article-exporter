// 删除一篇，并记入已删除清单（其他手机下拉刷新时跟着删）。
// App 重新同步时带 ?replace=1 先清掉旧文件（避免残留旧图片），这种不算删除
export default defineEventHandler(async event => {
  const id = getRouterParam(event, 'id') || '';
  if (!LIBRARY_ID.test(id)) throw createError({ statusCode: 400, statusMessage: 'bad id' });
  const replace = Boolean(getQuery(event).replace);
  // 重新同步时如果接下来的上传会被闸门拒绝，就别先删掉旧的那份
  if (replace) await assertWritable();
  const removed = await deleteLibraryArticle(id);
  if (!replace) await addDeleted(id);
  return { ok: true, removed };
});
