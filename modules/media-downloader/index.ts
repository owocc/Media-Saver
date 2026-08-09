// Re-export the native module. On web, it will be resolved to MediaDownloaderModule.web.ts
// and on native platforms to MediaDownloaderModule.ts
export { default } from './src/MediaDownloaderModule';
export * from './src/MediaDownloader.types';
