// 服务器状态，给 App 的「服务器状态」页。每次查看列举一遍存储桶（每 1000 个对象 1 次 A 类操作）、查一次分析接口
export default defineEventHandler(async event => {
  const keys = await listLibraryKeys();
  const metas = new Set<string>();
  const files = new Set<string>();
  const saving = new Set<string>();
  let bytes = 0;
  for (const { name, size } of keys) {
    bytes += size;
    const [prefix, id] = name.split(':');
    if (prefix === 'wxlibmeta') metas.add(id);
    else if (prefix === 'wxlib') files.add(id);
    else if (prefix === 'wxjob') saving.add(id);
  }

  let meters: Meter[] = [];
  let today: Meter[] = [];
  let paused: string | undefined;
  let usageNote: string | undefined;
  try {
    const usage = await fetchUsage();
    if (usage) {
      meters = r2Meters(usage.r2);
      today = usage.today;
      paused = blockReason(usage.r2);
    } else usageNote = '没有配置用量查询令牌（CF_ANALYTICS_TOKEN、CF_ACCOUNT_ID），防止收费的闸门也没有生效';
  } catch (error) {
    console.error('library/status usage', error);
    usageNote = '暂时取不到用量，稍后再试';
  }

  return {
    articles: metas.size,
    // 服务器正在替快捷指令保存的
    saving: saving.size,
    // 有文件没有 meta.json、又不是服务器在保存的：手机正在上传，或上传中断留下的
    unfinished: [...files].filter(id => !metas.has(id) && !saving.has(id)).length,
    inbox: (await readInbox(event)).length,
    // 本项目存储桶的精确占用（R2 存储额度里的一部分）
    libraryBytes: bytes,
    paused,
    month: meters,
    today,
    usageNote,
  };
});
