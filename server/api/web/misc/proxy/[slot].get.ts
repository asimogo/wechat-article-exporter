/**
 * 资源下载代理：公共代理节点已全部停用，未配置私有代理时由本站服务端转发文章 HTML、图片、留言等请求
 * @description 调用约定与私有代理节点一致：`?url=目标地址&headers=JSON 格式的请求头`；路径中的 slot 无意义，见 config/public-proxy.ts
 */

import { USER_AGENT } from '~/config';

// 只转发微信/腾讯的域名，避免被当作开放代理
const ALLOWED_HOSTS = ['qq.com', 'qpic.cn', 'qlogo.cn'];
const FORWARD_HEADERS = ['cookie', 'user-agent', 'referer'];

function isAllowedTarget(url: URL): boolean {
  return (
    ['http:', 'https:'].includes(url.protocol) &&
    ALLOWED_HOSTS.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))
  );
}

export default defineEventHandler(async event => {
  const query = getQuery<{ url?: string; headers?: string }>(event);

  let target: URL;
  try {
    target = new URL(query.url || '');
  } catch {
    throw createError({ statusCode: 400, message: 'url不合法' });
  }

  const headers = new Headers({ 'User-Agent': USER_AGENT, Referer: 'https://mp.weixin.qq.com/' });
  try {
    for (const [name, value] of Object.entries(JSON.parse(query.headers || '{}'))) {
      if (FORWARD_HEADERS.includes(name.toLowerCase()) && typeof value === 'string') {
        headers.set(name, value);
      }
    }
  } catch {
    throw createError({ statusCode: 400, message: 'headers不合法' });
  }

  // 手动跟随重定向并逐跳校验域名，防止借跳转访问内网
  for (let hop = 0; hop < 5; hop++) {
    if (!isAllowedTarget(target)) {
      throw createError({ statusCode: 403, message: `不支持代理该域名: ${target.hostname}` });
    }
    const resp = await fetch(target, { headers, redirect: 'manual' });
    const location = resp.headers.get('location');
    if (resp.status >= 300 && resp.status < 400 && location) {
      target = new URL(location, target);
      continue;
    }
    // fetch 已解压响应体，因此只透传 Content-Type，不带 Content-Encoding/Content-Length
    return new Response(resp.body, {
      status: resp.status,
      headers: { 'Content-Type': resp.headers.get('content-type') || 'application/octet-stream' },
    });
  }
  throw createError({ statusCode: 502, message: '重定向次数过多' });
});
