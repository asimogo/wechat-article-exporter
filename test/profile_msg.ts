// 运行: node test/profile_msg.ts（Node >= 22.18 原生支持 TS 类型擦除）
import assert from 'node:assert';
// @ts-expect-error Node 类型擦除要求带 .ts 后缀，而 Nuxt 的 tsconfig 未开启 allowImportingTsExtensions
import { profileMsgToArticles } from '../utils/profile-msg.ts';

const item = (mid: number, idx: number, title: string) => ({
  title,
  digest: 'a &amp; b',
  content_url: `http://mp.weixin.qq.com/s?__biz=MzA5&amp;mid=${mid}&amp;idx=${idx}&amp;sn=abc&amp;chksm=x#rd`,
  cover: 'https://mmbiz.qpic.cn/cover.jpg',
  author: 'jock',
  copyright_stat: 11,
  item_show_type: 0,
});

const articles = profileMsgToArticles({
  comm_msg_info: { id: 1000, datetime: 1700000000, type: 49, content: '', fakeid: 'MzA5', status: 2 },
  app_msg_ext_info: {
    ...item(2247483660, 1, '&quot;头条&quot;'),
    multi_app_msg_item_list: [item(2247483660, 2, '次条'), { ...item(0, 3, '已删除'), content_url: '' }],
  },
} as any);

assert.strictEqual(articles.length, 2, '已删除（无链接）的文章应被跳过');
assert.strictEqual(articles[0].aid, '2247483660_1');
assert.strictEqual(articles[1].aid, '2247483660_2');
assert.strictEqual(articles[0].itemidx, 1);
assert.strictEqual(articles[0].link, 'https://mp.weixin.qq.com/s?__biz=MzA5&mid=2247483660&idx=1&sn=abc&chksm=x#rd');
assert.strictEqual(articles[0].title, '"头条"');
assert.strictEqual(articles[0].digest, 'a & b');
assert.strictEqual(articles[0].create_time, 1700000000);
assert.strictEqual(articles[0].copyright_stat, 1);

// 非图文消息（文本、图片等）不产生文章
assert.deepStrictEqual(
  profileMsgToArticles({
    comm_msg_info: { id: 1, datetime: 1, type: 1, content: 'hi', fakeid: 'MzA5', status: 2 },
  } as any),
  []
);

console.log('profile_msg: ok');
