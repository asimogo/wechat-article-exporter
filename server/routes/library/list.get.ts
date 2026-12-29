// 给 App 用：云端文章列表（id + meta），App 据此把手机上没有的文章下载下来
export default defineEventHandler(event => listLibrary(event));
