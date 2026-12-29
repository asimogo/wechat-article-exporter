import { createTurndownService } from '#shared/utils/markdown';
import { USER_AGENT } from '~/config';

/**
 * 快捷指令保存的后台任务。拆成很多次小调用，每次只做一点事：
 * 每次下几张图片、停几秒再下一批（不对微信一下子并发几十个请求），最后一次生成网页、一次生成 Markdown（最耗 CPU）。
 * 每一步是队列里的一条消息（Cloudflare Queues 免费版每天 1 万次操作，每条消息算 3 次）。
 * 正文 HTML 太大放不进消息（上限 128 KB），先存在 wxjob:<文章 id>:<job>，做完删掉（状态页据此数出正在保存的篇数）。
 */
export interface SaveJob {
  id: string;
  job: string;
  title: string;
  author: string;
  date: string;
  source: string;
  key: string;
  /** 正文里的图片标签数，与 App 的 images 含义相同 */
  images: number;
  /** 去重后的图片地址 */
  urls: string[];
  /** 已存下的图片地址下标 */
  saved: number[];
  step: 'img' | 'html' | 'md';
  next: number;
  tries: number;
}

export const IMAGES_PER_STEP = 4;
export const STEP_DELAY = 3; // 秒
// shortcut: 队列消息上限 128 KB，图片地址最多带 300 个（约 45 KB），超出的图片保留原图地址
export const MAX_IMAGES = 300;
const SWIFT_EPOCH = 978307200; // App 的 meta.json 用 Swift 默认日期编码：距 2001-01-01 的秒数

const encode = (text: string) => new TextEncoder().encode(text);
const jobKey = (job: SaveJob) => `wxjob:${job.id}:${job.job}`;

export async function startSaveJob(job: SaveJob, content: string): Promise<void> {
  await putLibraryFile(undefined, jobKey(job), encode(content));
  await enqueue(job, 1);
}

async function enqueue(job: SaveJob, delaySeconds: number): Promise<void> {
  const queue = cloudflareEnv()?.SAVE_QUEUE;
  if (queue) return queue.send(job, { delaySeconds });
  // shortcut: 没配队列（本地 Node、Docker）时用定时器接着跑，进程重启会丢任务；Workers 上必须配 SAVE_QUEUE
  setTimeout(() => void runSaveStep(job), delaySeconds * 1000);
}

export async function runSaveStep(job: SaveJob): Promise<void> {
  try {
    if (job.step === 'img') {
      const batch = job.urls.slice(job.next, job.next + IMAGES_PER_STEP);
      const ok = await Promise.all(batch.map(url => saveImage(job.id, url)));
      ok.forEach((saved, i) => saved && job.saved.push(job.next + i));
      const next = job.next + batch.length;
      return enqueue({ ...job, next, step: next < job.urls.length ? 'img' : 'html', tries: 0 }, STEP_DELAY);
    }

    const content = await getLibraryFile(undefined, jobKey(job));
    if (!content) return; // 任务内容已经没了（重复投递的消息）
    const saved = new Set(job.saved.map(i => job.urls[i]));
    const html = new TextDecoder().decode(content);
    const local = html.replace(/<img\b[^>]*>/g, tag => {
      const url = imageTags(tag)[0]?.url;
      return url && saved.has(url) ? replacingImage(tag, `assets/${assetName(url)}`) : tag;
    });

    if (job.step === 'html') {
      const page = articlePage(job.title, job.author, job.date, job.source, local);
      await putLibraryFile(undefined, libraryKey(job.id, 'index.html'), encode(page));
      return enqueue({ ...job, step: 'md', tries: 0 }, 1);
    }

    const markdown = createTurndownService().turndown(local).trim();
    const head = `# ${job.title}\n\n${job.author} · ${job.date} · [原文](${job.source})\n\n`;
    await putLibraryFile(undefined, libraryKey(job.id, 'article.md'), encode(`${head}${markdown}\n`));
    const now = Date.now() / 1000 - SWIFT_EPOCH;
    const meta = {
      folder: `${job.date} ${safeName(job.title)}`,
      title: job.title,
      author: job.author,
      date: job.date,
      source: job.source,
      key: job.key,
      images: job.images,
      imagesSaved: imageTags(html).filter(t => saved.has(t.url)).length,
      savedAt: now,
      syncedAt: now,
    };
    // meta.json 最后写：有了它文章才出现在列表里，App 才会来拉
    await putLibraryFile(undefined, libraryKey(job.id, 'meta.json'), encode(JSON.stringify(meta)));
    await removeLibraryKeys([jobKey(job)]);
  } catch (error) {
    if (job.tries >= 3) return console.error('save job gave up', job.id, job.step, error);
    await enqueue({ ...job, tries: job.tries + 1 }, 10 * (job.tries + 1));
  }
}

async function saveImage(id: string, url: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // 图床校验来源
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Referer: 'https://mp.weixin.qq.com/' } });
      if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > LIBRARY_MAX_BYTES) return false;
      await putLibraryFile(undefined, libraryKey(id, `assets/${assetName(url)}`), bytes);
      return true;
    } catch {}
  }
  return false;
}
