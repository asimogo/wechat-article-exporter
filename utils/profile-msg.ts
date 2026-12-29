import type { ParsedProfileGetMsg } from '~/types/profile_getmsg';
import type { AppMsgEx } from '~/types/types';

const HTML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

// 历史消息接口返回的标题、摘要等字段经过了 HTML 转义
function decodeHtmlEntities(text = ''): string {
  return text.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name) => HTML_ENTITIES[name]);
}

/**
 * 将一条历史消息转换为与 appmsgpublish 一致的文章结构，aid 同为 `${mid}_${idx}`，便于与已有缓存去重
 * @param msg
 */
export function profileMsgToArticles(msg: ParsedProfileGetMsg): AppMsgEx[] {
  const { comm_msg_info: info, app_msg_ext_info: ext } = msg;
  // 只有图文消息(type=49)带文章，文本/图片/语音等消息跳过
  if (info.type !== 49 || !ext) {
    return [];
  }

  return [ext, ...(ext.multi_app_msg_item_list || [])].flatMap((item, i) => {
    // 已删除的文章没有链接
    if (!item.content_url) {
      return [];
    }
    const link = item.content_url.replace(/&amp;/g, '&').replace(/^http:/, 'https:');
    const params = new URL(link).searchParams;
    const appmsgid = Number(params.get('mid')) || info.id;
    const itemidx = Number(params.get('idx')) || i + 1;
    // shortcut: 按 profile_ext 中 copyright_stat=11 表示原创来映射，微信若改取值需同步调整
    const original = item.copyright_stat === 11 ? 1 : 0;
    return [
      {
        aid: `${appmsgid}_${itemidx}`,
        album_id: '',
        appmsg_album_infos: [],
        appmsgid: appmsgid,
        author_name: decodeHtmlEntities(item.author),
        ban_flag: 0,
        checking: 0,
        copyright_stat: original,
        copyright_type: original,
        cover: item.cover,
        cover_img: item.cover,
        create_time: info.datetime,
        digest: decodeHtmlEntities(item.digest),
        has_red_packet_cover: 0,
        is_deleted: false,
        is_pay_subscribe: 0,
        wecoin_count: 0,
        item_show_type: item.item_show_type,
        itemidx: itemidx,
        link: link,
        media_duration: '',
        mediaapi_publish_status: 0,
        pic_cdn_url_1_1: item.cover,
        pic_cdn_url_3_4: item.cover,
        pic_cdn_url_16_9: item.cover,
        pic_cdn_url_235_1: item.cover,
        title: decodeHtmlEntities(item.title),
        update_time: info.datetime,
      },
    ];
  });
}
