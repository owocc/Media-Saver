import { NativeModule, requireNativeModule } from 'expo';

import type { MediaDownloaderModuleEvents, MediaDownloaderRequest } from './MediaDownloader.types';

declare class MediaDownloaderModule extends NativeModule<MediaDownloaderModuleEvents> {
  enqueueDownload(request: MediaDownloaderRequest): Promise<unknown>;
  cancelDownload(taskId: string): Promise<void>;
  retryDownload(taskId: string): Promise<void>;
  listTasks(): Promise<unknown[]>;
}

export default requireNativeModule<MediaDownloaderModule>('MediaDownloader');
