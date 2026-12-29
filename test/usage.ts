// 运行: node test/usage.ts —— 防止 R2 产生费用的闸门判断
import assert from 'node:assert';
// @ts-expect-error Node 类型擦除要求带 .ts 后缀，而 Nuxt 的 tsconfig 未开启 allowImportingTsExtensions
import { blockReason, R2_FREE, r2Class } from '../server/utils/usage.ts';

for (const a of ['PutObject', 'ListObjects', 'ListBuckets', 'CopyObject', 'CompleteMultipartUpload', 'PutBucketCors'])
  assert.strictEqual(r2Class(a), 'A', a);
for (const a of ['GetObject', 'HeadObject', 'HeadBucket', 'GetBucketCors', 'UsageSummary'])
  assert.strictEqual(r2Class(a), 'B', a);
for (const a of ['DeleteObject', 'DeleteObjects', 'AbortMultipartUpload']) assert.strictEqual(r2Class(a), 'free', a);
assert.strictEqual(r2Class(''), 'A', '不认识的按 A 类算（偏保守）');

const ok = { storage: 427_000_000, classA: 200, classB: 9_000 };
assert.strictEqual(blockReason(ok), undefined);
assert.match(blockReason({ ...ok, storage: R2_FREE.storage * 0.9 }) ?? '', /存储/);
assert.strictEqual(blockReason({ ...ok, storage: R2_FREE.storage * 0.9 - 1 }), undefined);
assert.match(blockReason({ ...ok, classA: 900_000 }) ?? '', /写入类/);
assert.match(blockReason({ ...ok, classB: 9_000_000 }) ?? '', /读取类/);
console.log('usage: all passed');
