// Workers 的队列消费入口：快捷指令保存的每一步（见 server/utils/save-job.ts）。wrangler 里配 max_concurrency = 1，同一时间只跑一步
export default defineNitroPlugin(nitroApp => {
  nitroApp.hooks.hook('cloudflare:queue', async ({ batch }) => {
    for (const message of batch.messages) await runSaveStep(message.body as SaveJob);
  });
});
