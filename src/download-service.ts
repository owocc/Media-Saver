import { requireOptionalNativeModule } from 'expo-modules-core';

import type { DownloadRequest, DownloadTask, TaskChangedEvent } from './types';

interface NativeMediaDownloader {
  enqueueDownload(request: DownloadRequest): Promise<DownloadTask>;
  cancelDownload(taskId: string): Promise<void>;
  retryDownload(taskId: string): Promise<void>;
  listTasks(): Promise<DownloadTask[]>;
  addListener?: (
    eventName: 'onTaskChanged',
    listener: (event: TaskChangedEvent) => void,
  ) => { remove: () => void };
}

const nativeModule = requireOptionalNativeModule<NativeMediaDownloader>('MediaDownloader');

export function isNativeDownloaderAvailable(): boolean {
  return Boolean(nativeModule);
}

export async function enqueueDownload(request: DownloadRequest): Promise<DownloadTask> {
  if (!nativeModule) {
    throw new Error('DOWNLOADER_NATIVE_MODULE_UNAVAILABLE');
  }

  return nativeModule.enqueueDownload(request);
}

export async function cancelDownload(taskId: string): Promise<void> {
  if (!nativeModule) {
    throw new Error('DOWNLOADER_NATIVE_MODULE_UNAVAILABLE');
  }

  return nativeModule.cancelDownload(taskId);
}

export async function retryDownload(taskId: string): Promise<void> {
  if (!nativeModule) {
    throw new Error('DOWNLOADER_NATIVE_MODULE_UNAVAILABLE');
  }

  return nativeModule.retryDownload(taskId);
}

export async function listTasks(): Promise<DownloadTask[]> {
  if (!nativeModule) {
    return [];
  }

  return nativeModule.listTasks();
}

export function subscribeToTasks(listener: (event: TaskChangedEvent) => void): () => void {
  if (!nativeModule?.addListener) {
    return () => undefined;
  }

  const subscription = nativeModule.addListener('onTaskChanged', listener);
  return () => subscription.remove();
}
