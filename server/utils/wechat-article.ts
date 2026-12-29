import { createHash } from 'node:crypto';

/**
 * 公众号文章页解析，逐个函数对应「文章存档」iOS App 的 WeChatParser.swift（两边存出来的文章格式一致，
 * 服务器保存的文章 App 能直接拉取，同一篇也会落到同一个 id）。纯函数，不依赖 Nuxt，可用 node test/wechat_article.ts 测试。
 */
export type PageStatus = 'ok' | 'verify' | 'deleted' | 'blank';

export interface ArticleMeta {
  title: string;
  author: string;
  createTime: number;
  /** biz:mid:idx。同一次推送的多篇文章 mid 相同、idx 不同 */
  key: string;
}

export function pageStatus(html: string): PageStatus {
  if (/wappoc_appmsgcaptcha|环境异常|完成验证后即可继续访问/.test(html)) return 'verify';
  if (/该内容已被发布者删除|此内容因违规无法查看|内容已被删除|该公众号已迁移/.test(html)) return 'deleted';
  if (!html.includes('id="js_content"') && !html.includes('content_noencode:')) return 'blank';
  return 'ok';
}

export function articleMeta(html: string): ArticleMeta {
  const page = unescapeLinks(html);
  const title = decodeEntities(page.match(/<meta property="og:title" content="([^"]*)"/)?.[1] ?? '');
  const author = decodeEntities(
    page.match(/var nickname = htmlDecode\("([^"]*)"\)/)?.[1] ?? jsField(html, 'nick_name') ?? ''
  );
  const time = page.match(/var ct = "(\d+)"/)?.[1] ?? page.match(/ori_create_time: '(\d+)'/)?.[1];
  const parts = ['biz', 'mid', 'idx'].map(name => pageVar(name, page));
  return {
    title,
    author,
    createTime: Number(time) || 0,
    key: parts.every(Boolean) ? parts.join(':') : '',
  };
}

/** 正文：js_content 到底部标签区之前。页面默认把正文隐藏、由脚本显示，导出时去掉隐藏样式 */
export function extractContent(html: string): string {
  const marker = html.indexOf('id="js_content"');
  if (marker < 0) return textTemplateContent(html);
  const start = html.lastIndexOf('<div', marker);
  if (start < 0) return '';
  const ends = ['js_tags_preview_toast', 'js_article_bottom_bar', 'js_pc_qr_code']
    .map(name => html.indexOf(name, start))
    .filter(i => i >= 0);
  let end = html.length;
  if (ends.length) {
    const tagStart = html.lastIndexOf('<', Math.min(...ends));
    if (tagStart >= start) end = tagStart;
  }
  return html
    .slice(start, end)
    .replace(/visibility:\s*hidden;?/g, '')
    .replace(/opacity:\s*0(?![.\d])\s*;?/g, '');
}

/** 文字/图片消息模板没有服务端渲染的 js_content：正文在 JS 字符串 content_noencode 里，图片在 picture_page_info_list */
export function textTemplateContent(html: string): string {
  const text = jsField(html, 'content_noencode');
  if (text === null) return '';
  const paragraphs = text
    .split('\n')
    .filter(line => line.trim())
    .map(line => `<p>${line}</p>`);
  const images = pictureUrls(html).map(url => `<p><img data-src="${url}" /></p>`);
  return `<div id="js_content">${paragraphs.join('')}${images.join('')}</div>`;
}

export function pictureUrls(html: string): string[] {
  const start = html.indexOf('picture_page_info_list: [');
  if (start < 0) return [];
  let depth = 0;
  let end = html.length;
  for (let i = start + 'picture_page_info_list: '.length; i < html.length; i++) {
    if (html[i] === '[') depth++;
    else if (html[i] === ']' && --depth === 0) {
      end = i;
      break;
    }
  }
  // 只在列表范围内取，避免把封面图的 cdn_url 也算进去
  return [...html.slice(start, end).matchAll(/\bcdn_url: '([^']+)'/g)].map(m => decodeEntities(decodeJs(m[1])));
}

/** 正文里需要下载到本地的图片：原始 <img> 标签和规范化后的图片地址（按标签去重） */
export function imageTags(content: string): { tag: string; url: string }[] {
  const seen = new Set<string>();
  const result: { tag: string; url: string }[] = [];
  for (const [tag] of content.matchAll(/<img\b[^>]*>/g)) {
    if (seen.has(tag)) continue;
    seen.add(tag);
    const raw = tag.match(/\bdata-src="([^"]+)"/)?.[1] ?? tag.match(/\bsrc="(https?:[^"]+)"/)?.[1];
    if (!raw || !/mmbiz|qpic\.cn|qlogo\.cn/.test(raw)) continue;
    let url = decodeEntities(raw);
    if (url.startsWith('//')) url = `https:${url}`;
    if (url.startsWith('http:')) url = `https:${url.slice(5)}`;
    result.push({ tag, url });
  }
  return result;
}

export function replacingImage(tag: string, local: string): string {
  return tag.replace(/\s(data-)?src="[^"]*"/g, '').replace(/^<img/, `<img src="${local}"`);
}

export function assetName(url: string): string {
  const digest = createHash('sha1').update(url).digest('hex');
  let format = '';
  try {
    format = (new URL(url).searchParams.get('wx_fmt') ?? 'jpg').toLowerCase().replace(/[^a-z]/g, '');
  } catch {}
  if (!format) format = 'jpg';
  if (format === 'jpeg') format = 'jpg';
  return `${digest.slice(0, 16)}.${format}`;
}

/** 与 App 的 RemoteSync.remoteID 一致：同一篇（同 key，没有 key 时同链接）落到同一个 id */
export function remoteId(key: string, source: string): string {
  return createHash('sha1')
    .update(key || source)
    .digest('hex')
    .slice(0, 16);
}

/** 东八区日期 yyyy-MM-dd；没有发布时间时用今天 */
export function dateString(time: number): string {
  return new Date((time > 0 ? time * 1000 : Date.now()) + 8 * 3600_000).toISOString().slice(0, 10);
}

export function safeName(title: string): string {
  const cleaned = title.replace(/[/\\:*?"<>|\n\r\t]/g, ' ').trim();
  return cleaned ? [...cleaned].slice(0, 40).join('') : '未命名文章';
}

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** 与 App 的 ArticleDownloader.page 相同的离线网页模板 */
export function articlePage(title: string, author: string, date: string, source: string, content: string): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>` +
    '<style>:root{color-scheme:light}body{max-width:720px;margin:16px auto;padding:0 16px;' +
    'font-family:-apple-system,sans-serif;line-height:1.7;overflow-wrap:break-word}' +
    'h1{font-size:22px;line-height:1.4}.meta{color:#888;font-size:14px}' +
    'img{max-width:100%!important;height:auto!important}#js_content *{max-width:100%!important}</style>' +
    `</head><body><h1>${escapeHtml(title)}</h1><p class="meta">${escapeHtml(author)} · ${date} · ` +
    `<a href="${escapeHtml(source)}">原文</a></p>${content}</body></html>`
  );
}

// ---- 文本工具 ----

/** 页面里的链接常见三种转义：JS 字符串里的 \x26amp;、\x22，HTML 里的 &amp; */
export function unescapeLinks(text: string): string {
  return text
    .replaceAll('\\x26amp;', '&')
    .replaceAll('\\x26', '&')
    .replaceAll('\\x22', '"')
    .replaceAll('&amp;', '&')
    .replaceAll('\\/', '/');
}

export function decodeEntities(text: string): string {
  return text
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&');
}

/** 解码 JS 单引号字符串字面量里的转义（\xHH、\uHHHH——JS 字符串本身是 UTF-16，代理对自然拼回、\n 等） */
export function decodeJs(text: string): string {
  return text.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|[\s\S])/g, (_, seq: string) => {
    if (seq.length > 1) return String.fromCharCode(Number.parseInt(seq.slice(1), 16));
    return seq === 'n' ? '\n' : seq === 't' ? '\t' : seq === 'r' ? '' : seq;
  });
}

export function jsField(html: string, field: string): string | null {
  const marker = `${field}: '`;
  const start = html.indexOf(marker);
  if (start < 0) return null;
  let escaped = false;
  for (let i = start + marker.length; i < html.length; i++) {
    const c = html[i];
    if (escaped) escaped = false;
    else if (c === '\\') escaped = true;
    else if (c === "'") return decodeJs(html.slice(start + marker.length, i));
  }
  return null;
}

/** 形如 var mid = "" || "2247…" || "" ，非空值可能在任一位置 */
export function pageVar(name: string, text: string): string {
  const expr = text.match(new RegExp(`var ${name} = ((?:"[^"]*"\\s*\\|\\|\\s*)*"[^"]*")`))?.[1];
  if (!expr) return '';
  return [...expr.matchAll(/"([^"]*)"/g)].map(m => m[1]).find(Boolean) ?? '';
}
