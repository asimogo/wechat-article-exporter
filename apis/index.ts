import { request } from '#shared/utils/request';
import { CREDENTIAL_LIVE_MINUTES } from '~/config';
import { addArticleCache } from '~/store/v2/article';
import { type MpAccount, updateLastUpdateTime } from '~/store/v2/info';
import type { CommentResponse } from '~/types/comment';
import type { ParsedCredential } from '~/types/credential';
import type { ParsedProfileGetMsg, ProfileGetMsgResponse } from '~/types/profile_getmsg';
import type { AppMsgEx } from '~/types/types';
import { profileMsgToArticles } from '~/utils/profile-msg';

const credentials = useLocalStorage<ParsedCredential[]>('auto-detect-credentials:credentials', []);

/**
 * 查找指定公众号未过期的 Credential
 * @param fakeid
 */
export function findValidCredential(fakeid: string): ParsedCredential | undefined {
  return credentials.value.find(
    item => item.biz === fakeid && Date.now() < item.timestamp + 1000 * 60 * CREDENTIAL_LIVE_MINUTES
  );
}

/**
 * 获取文章列表
 * @description 公众号后台的接口已被微信关闭，只能用该公众号的 Credential 走微信客户端的历史消息接口
 * @param account
 * @param begin
 * @return [文章列表, 是否加载完毕, 下一页的 begin]
 */
export async function getArticleList(account: MpAccount, begin = 0): Promise<[AppMsgEx[], boolean, number]> {
  const credential = findValidCredential(account.fakeid);
  if (!credential) {
    throw new Error('没有该公众号有效的 Credential，请先抓取再同步');
  }
  return getArticleListWithCredential(account, credential, begin);
}

/**
 * 使用 Credential 获取文章列表（微信客户端历史消息接口），并写入缓存
 * @param account
 * @param credential
 * @param begin 消息偏移量
 */
async function getArticleListWithCredential(
  account: MpAccount,
  credential: ParsedCredential,
  begin: number
): Promise<[AppMsgEx[], boolean, number]> {
  const resp = await request<ProfileGetMsgResponse>('/api/web/mp/profile_ext_getmsg', {
    query: {
      id: account.fakeid,
      begin: begin,
      size: 10,
      uin: credential.uin,
      key: credential.key,
      pass_ticket: credential.pass_ticket,
      appmsg_token: credential.appmsg_token,
      cookie: credential.cookie || `pass_ticket=${credential.pass_ticket};wap_sid2=${credential.wap_sid2}`,
    },
  });
  if (resp.ret !== 0) {
    throw new Error(`${resp.ret}:${resp.errmsg}（Credential 可能已失效，请重新抓取）`);
  }

  const msgList: ParsedProfileGetMsg[] = JSON.parse(resp.general_msg_list).list || [];
  const articles = msgList.flatMap(profileMsgToArticles);
  // next_offset 不前进时也视为结束，防止死循环
  const isCompleted = resp.can_msg_continue !== 1 || resp.next_offset <= begin;

  try {
    await addArticleCache(account, articles, isCompleted);
    if (begin === 0) {
      await updateLastUpdateTime(account.fakeid);
    }
  } catch (e) {
    console.error('写入文章缓存失败:', e);
  }

  return [articles, isCompleted, resp.next_offset];
}

/**
 * 获取评论
 * @param commentId
 */
export async function getComment(commentId: string) {
  try {
    // 本地设置的 credentials
    const credentials = JSON.parse(window.localStorage.getItem('credentials')!);
    if (!credentials || !credentials.__biz || !credentials.pass_ticket || !credentials.key || !credentials.uin) {
      console.warn('credentials not set');
      return null;
    }
    const response = await request<CommentResponse>('/api/web/misc/comment', {
      query: {
        comment_id: commentId,
        ...credentials,
      },
    });
    if (response.base_resp.ret === 0) {
      return response;
    } else {
      return null;
    }
  } catch (e) {
    console.warn('credentials parse error', e);
    return null;
  }
}
