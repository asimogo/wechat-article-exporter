import { request } from '#shared/utils/request';
import { ACCOUNT_LIST_PAGE_SIZE, ARTICLE_LIST_PAGE_SIZE, CREDENTIAL_LIVE_MINUTES } from '~/config';
import { addArticleCache, updateArticleCache } from '~/store/v2/article';
import { type MpAccount, updateLastUpdateTime } from '~/store/v2/info';
import type { CommentResponse } from '~/types/comment';
import type { ParsedCredential } from '~/types/credential';
import type { ParsedProfileGetMsg, ProfileGetMsgResponse } from '~/types/profile_getmsg';
import type {
  AccountInfo,
  AppMsgEx,
  AppMsgPublishResponse,
  PublishInfo,
  PublishPage,
  SearchBizResponse,
} from '~/types/types';
import { profileMsgToArticles } from '~/utils/profile-msg';

const loginAccount = useLoginAccount();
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
 * @description 公众号后台的 appmsgpublish 接口已被微信关闭，存在有效 Credential 时改用微信客户端的历史消息接口
 * @param account
 * @param begin
 * @param keyword
 * @return [文章列表, 是否加载完毕, 下一页的 begin]
 */
export async function getArticleList(
  account: MpAccount,
  begin = 0,
  keyword = ''
): Promise<[AppMsgEx[], boolean, number]> {
  const credential = keyword ? undefined : findValidCredential(account.fakeid);
  if (credential) {
    return getArticleListWithCredential(account, credential, begin);
  }

  const resp = await request<AppMsgPublishResponse>('/api/web/mp/appmsgpublish', {
    query: {
      id: account.fakeid,
      begin: begin,
      size: ARTICLE_LIST_PAGE_SIZE,
      keyword: keyword,
    },
  });

  if (resp.base_resp.ret === 0) {
    const publish_page: PublishPage = JSON.parse(resp.publish_page);
    const publish_list = publish_page.publish_list.filter(item => !!item.publish_info);

    // 返回的文章数量为0就表示已加载完毕
    const isCompleted = publish_list.length === 0;

    // 更新缓存，注意带有关键字搜索的结果不能写入缓存
    if (!keyword) {
      try {
        await updateArticleCache(account, publish_page);

        if (begin === 0) {
          await updateLastUpdateTime(account.fakeid);
        }
      } catch (e) {
        console.error('写入文章缓存失败:', e);
      }
    }

    const articles = publish_list.flatMap(item => {
      const publish_info: PublishInfo = JSON.parse(item.publish_info);
      return publish_info.appmsgex;
    });
    return [articles, isCompleted, begin + articles.filter(article => article.itemidx === 1).length];
  } else if (resp.base_resp.ret === 200003) {
    loginAccount.value = null;
    throw new Error('session expired');
  } else {
    throw new Error(
      `${resp.base_resp.ret}:${resp.base_resp.err_msg}（公众号后台文章列表接口已关闭，请先抓取该公众号的 Credential 再同步）`
    );
  }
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
 * 获取公众号列表
 * @param begin
 * @param keyword
 */
export async function getAccountList(begin = 0, keyword = ''): Promise<[AccountInfo[], boolean]> {
  const resp = await request<SearchBizResponse>('/api/web/mp/searchbiz', {
    query: {
      begin: begin,
      size: ACCOUNT_LIST_PAGE_SIZE,
      keyword: keyword,
    },
  });

  if (resp.base_resp.ret === 0) {
    // 公众号判断是否结束的逻辑与文章不太一样
    // 当第一页的结果就少于5个则结束，否则只有当搜索结果为空才表示结束
    const isCompleted = begin === 0 ? resp.total < ACCOUNT_LIST_PAGE_SIZE : resp.total === 0;

    return [resp.list, isCompleted];
  } else if (resp.base_resp.ret === 200003) {
    loginAccount.value = null;
    throw new Error('session expired');
  } else {
    throw new Error(`${resp.base_resp.ret}:${resp.base_resp.err_msg}`);
  }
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
