declare module "*.css";

declare module "*.zip" {
  const url: string;
  export default url;
}

// 音频包分片与 manifest：只取 URL 字符串，文件按需下载，不进 JS bundle。
declare module "*.bin" {
  const url: string;
  export default url;
}
