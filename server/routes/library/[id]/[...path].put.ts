// App 上传一篇文章的一个文件；meta.json 最后上传，有了它文章才出现在列表里
export default defineEventHandler(async event => {
  const { id, path } = readLibraryParams(event);
  const body = await readRawBody(event, false);
  if (!body?.length) throw createError({ statusCode: 400, statusMessage: 'empty body' });
  if (body.length > LIBRARY_MAX_BYTES) throw createError({ statusCode: 413, statusMessage: 'file too large' });
  if (path === 'meta.json') {
    let meta: unknown;
    try {
      meta = JSON.parse(new TextDecoder().decode(body));
    } catch {}
    if (typeof (meta as { title?: unknown })?.title !== 'string') {
      throw createError({ statusCode: 400, statusMessage: 'bad meta.json' });
    }
  }
  await assertWritable(); // R2 用量接近免费额度时拒绝，免得产生费用
  await putLibraryFile(event, libraryKey(id, path), new Uint8Array(body));
  return { ok: true };
});
