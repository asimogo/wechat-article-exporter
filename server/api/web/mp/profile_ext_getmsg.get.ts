/**
 * 使用 Credential 获取公众号历史消息列表（微信客户端接口，非公众号后台接口）
 */

import { proxyMpRequest } from '~/server/utils/proxy-request';

interface ProfileExtGetMsgQuery {
  begin?: number;
  size?: number;
  id: string;
  uin: string;
  key: string;
  pass_ticket: string;
  appmsg_token?: string;
  cookie: string;
}

// 该接口校验客户端 UA，需伪装成微信内置浏览器
const WECHAT_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/107.0.0.0 Safari/537.36 MicroMessenger/6.8.0(0x16080000) NetType/WIFI MiniProgramEnv/Mac MacWechat/WECHAT/WeChatBrowser XWEB/1191';

export default defineEventHandler(async event => {
  const query = getQuery<ProfileExtGetMsgQuery>(event);
  if (!query.id || !query.uin || !query.key || !query.pass_ticket || !query.cookie) {
    return { ret: -1, errmsg: '缺少 Credential 参数' };
  }

  const params: Record<string, string | number> = {
    action: 'getmsg',
    __biz: query.id,
    offset: query.begin || 0,
    count: query.size || 10,
    uin: query.uin,
    key: query.key,
    pass_ticket: query.pass_ticket,
    appmsg_token: query.appmsg_token || '',
    wxtoken: '',
    x5: 0,
    f: 'json',
    is_ok: '1',
    scene: '124',
  };

  return proxyMpRequest({
    event: event,
    method: 'GET',
    endpoint: 'https://mp.weixin.qq.com/mp/profile_ext',
    query: params,
    // 必须显式传入，否则会回落到公众号后台登录 cookie
    cookie: query.cookie,
    userAgent: WECHAT_USER_AGENT,
    parseJson: true,
  }).catch(e => {
    console.error(e);
    return { ret: -1, errmsg: '获取历史消息接口失败，请重试' };
  });
});
