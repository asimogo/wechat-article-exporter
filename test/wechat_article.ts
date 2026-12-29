// 运行: node test/wechat_article.ts（Node >= 22.18 原生支持 TS 类型擦除）
// 用例与「文章存档」iOS App 的 WxSaverTests 相同：服务器和 App 存出来的文章必须一致
import assert from 'node:assert';
import {
  articleMeta,
  assetName,
  extractContent,
  imageTags,
  pageStatus,
  remoteId,
  replacingImage,
  safeName,
  // @ts-expect-error Node 类型擦除要求带 .ts 后缀，而 Nuxt 的 tsconfig 未开启 allowImportingTsExtensions
} from '../server/utils/wechat-article.ts';

const standard = String.raw`
<meta property="og:title" content="2026年7月开源趋势月榜 &amp; 精选" />
<script>var nickname = htmlDecode("开源推荐官"); var ct = "1785542400";
var biz = "" || "MzUwOTU1MTQ3MQ=="; var mid = "2247487725" || "" || ""; var idx = "" || "1";</script>
<div class="rich_media_content" id="js_content" style="visibility: hidden; opacity: 0; ">
<p>第一段</p><img class="rich_pages" data-src="https://mmbiz.qpic.cn/a/640?wx_fmt=png&amp;from=appmsg" src="data:image/svg+xml,x">
<img data-src="https://mmbiz.qpic.cn/a/640?wx_fmt=png&amp;from=appmsg"><p style="opacity: 0.5;">尾段</p>
</div><div id="js_tags_preview_toast">标签</div>
`;

const textTemplate = String.raw`
<script>var item = { nick_name: '某号', ori_create_time: '1785542400',
content_noencode: '第一行\x0a\x0a第二行 \u4e2d\ud83d\ude00',
cdn_url: 'https://mmbiz.qpic.cn/cover/0?wx_fmt=jpeg',
picture_page_info_list: [ { cdn_url: 'https://mmbiz.qpic.cn/b/640?wx_fmt=jpeg\x26amp;from=appmsg', width: '1' },
  { cdn_url: 'https://mmbiz.qpic.cn/c/640?wx_fmt=gif', width: '2' } ] };</script>
`;

// 状态
assert.strictEqual(pageStatus(standard), 'ok');
assert.strictEqual(pageStatus(textTemplate), 'ok');
assert.strictEqual(pageStatus('<p>环境异常，完成验证后即可继续访问</p>'), 'verify');
assert.strictEqual(pageStatus('该内容已被发布者删除'), 'deleted');
assert.strictEqual(pageStatus('<html></html>'), 'blank');

// 普通图文
const meta = articleMeta(standard);
assert.strictEqual(meta.title, '2026年7月开源趋势月榜 & 精选');
assert.strictEqual(meta.author, '开源推荐官');
assert.strictEqual(meta.createTime, 1_785_542_400);
assert.strictEqual(meta.key, 'MzUwOTU1MTQ3MQ==:2247487725:1', '空值可能在 || 的任一侧');
const content = extractContent(standard);
assert.ok(content.startsWith('<div class="rich_media_content"'));
assert.ok(content.includes('尾段'));
assert.ok(!content.includes('标签'), '正文在底部标签区之前截断');
assert.ok(!content.includes('visibility'), '去掉隐藏样式');
assert.ok(content.includes('opacity: 0.5'), '不误删非零透明度');

// 图片去重与替换
const images = imageTags(content);
assert.strictEqual(images.length, 2, '两个标签写法不同，各自替换');
assert.deepStrictEqual(
  new Set(images.map(i => i.url)),
  new Set(['https://mmbiz.qpic.cn/a/640?wx_fmt=png&from=appmsg'])
);
const name = assetName(images[0].url);
assert.ok(name.endsWith('.png'));
assert.strictEqual(name.length, 20);
assert.strictEqual(replacingImage(images[0].tag, `assets/${name}`), `<img src="assets/${name}" class="rich_pages">`);

// 文字/图片消息模板
const textMeta = articleMeta(textTemplate);
assert.strictEqual(textMeta.author, '某号');
assert.strictEqual(textMeta.createTime, 1_785_542_400);
const textContent = extractContent(textTemplate);
assert.ok(textContent.includes('<p>第一行</p><p>第二行 中😀</p>'), textContent);
assert.deepStrictEqual(
  imageTags(textContent).map(i => i.url),
  ['https://mmbiz.qpic.cn/b/640?wx_fmt=jpeg&from=appmsg', 'https://mmbiz.qpic.cn/c/640?wx_fmt=gif'],
  '只取 picture_page_info_list 里的图，不取封面，并解开 JS 转义'
);

// 文件夹名、id
assert.strictEqual(safeName('a/b:c'), 'a b c');
assert.strictEqual(safeName('  '), '未命名文章');
assert.strictEqual(remoteId('', 'https://mp.weixin.qq.com/s/x'), remoteId('', 'https://mp.weixin.qq.com/s/x'));
assert.notStrictEqual(remoteId('a:1:1', 'x'), remoteId('a:1:2', 'x'));

console.log('wechat_article: all passed');
