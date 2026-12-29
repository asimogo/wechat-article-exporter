import { USER_AGENT } from '~/config';

/**
 * 快捷指令直接保存：服务器自己去微信取文章，存成与「文章存档」App 相同的格式（App 下拉刷新即可拉到手机上）。
 * 这次请求只取正文页、给出回复；图片和网页、Markdown 交给后台分步做（server/utils/save-job.ts）。
 * 这个路径在 Cloudflare Access 里单独建了应用，只认快捷指令的服务令牌（和本人邮箱），不开放网站其他部分。
 * 请求体：JSON {"url": "..."}、表单 url=...，或直接是含链接的文字。返回一句纯文本，方便快捷指令直接显示。
 */
export default defineEventHandler(async event => {
  const reply = (status: number, text: string) => {
    setResponseStatus(event, status);
    setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8');
    return text;
  };

  const body = await readBody(event).catch(() => null);
  // 字段名不一定叫 url（快捷指令可能改名），在所有字段里找
  const text =
    typeof body === 'string'
      ? body
      : Object.values(body ?? {})
          .map(String)
          .join(' ');
  const paused = await writeBlockReason();
  if (paused) return reply(507, `服务器已暂停保存：${paused}，避免产生费用。`);
  const source = findWeChatLink(text);
  if (!source) {
    // 回显收到的开头部分（去掉表单分隔行），方便在快捷指令的通知里看出发来的是什么
    const got = text
      .replace(/^(--|Content-).*$/gim, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);
    console.log('library/save: no link', getRequestHeader(event, 'content-type'), JSON.stringify(got));
    return reply(
      400,
      got
        ? `没有找到公众号文章链接，收到的是：${got}`
        : '快捷指令没有发来内容：没拿到分享的文章，剪贴板也是空的。请在微信文章右上角「…」→「复制链接」后再运行。'
    );
  }

  const res = await fetch(source, { headers: { 'User-Agent': USER_AGENT } });
  if (res.url.includes('wappoc_appmsgcaptcha')) return reply(503, '微信要求人机验证，请过一会儿再试。');
  if (!res.ok) return reply(502, `打开文章失败（HTTP ${res.status}）。`);
  const html = await res.text();
  const status = pageStatus(html);
  if (status === 'verify') return reply(503, '微信要求人机验证，请过一会儿再试。');
  if (status === 'deleted') return reply(410, '这篇文章已被删除或无法查看。');
  if (status === 'blank') return reply(422, '页面里没有正文，可能链接不完整。');

  const meta = articleMeta(html);
  const title = meta.title || '未命名文章';
  const id = remoteId(meta.key, source);
  // 已经有了就不再下图片：少打扰微信，也省 KV 写入额度
  if (await getLibraryFile(event, libraryKey(id, 'meta.json'))) return reply(200, `「${title}」已经在云端文章里了。`);

  const content = extractContent(html);
  const tags = imageTags(content);
  const urls = [...new Set(tags.map(t => t.url))].slice(0, MAX_IMAGES);
  await startSaveJob(
    {
      id,
      job: crypto.randomUUID().replaceAll('-', '').slice(0, 16),
      title,
      author: meta.author,
      date: dateString(meta.createTime),
      source,
      key: meta.key,
      images: tags.length,
      urls,
      saved: [],
      step: urls.length ? 'img' : 'html',
      next: 0,
      tries: 0,
    },
    content
  );
  const seconds = Math.ceil(urls.length / IMAGES_PER_STEP) * (STEP_DELAY + 1) + 5;
  return reply(
    202,
    `收到「${title}」，正在后台保存（${urls.length} 张图片，约 ${seconds} 秒）。之后在 App 下拉刷新即可。`
  );
});
