/**
 * 默认代理节点（未配置私有代理时使用）
 * @description 原公共代理域名已过期或停用（均返回 403），改由本站服务端转发（server/api/web/misc/proxy/[slot].get.ts）。
 * 同一接口生成多个等价地址，只是因为代理池按地址数量决定并发数。
 */
export const PUBLIC_PROXY_LIST: string[] = Array.from({ length: 5 }, (_, i) => `/api/web/misc/proxy/${i}`);
