// App 下载完（或确认无法下载）后，把这条从待下载清单里移除
export default defineEventHandler(async event => {
  const id = getRouterParam(event, 'id') || '';
  if (!LIBRARY_ID.test(id)) throw createError({ statusCode: 400, statusMessage: 'bad id' });
  await removeFromInbox(event, id);
  return { ok: true };
});
