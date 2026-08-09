import { requireOptionalNativeModule } from 'expo-modules-core';

import type {
  DownloadRequest,
  DownloadTask,
  MediaSaverSettings,
  TaskChangedEvent,
} from './types';

interface NativeMediaDownloader {
  enqueueDownload(request: DownloadRequest): Promise<DownloadTask>;
  cancelDownload(taskId: string): Promise<void>;
  retryDownload(taskId: string): Promise<void>;
  cleanupTasks(taskIds: string[], deleteFiles: boolean, deleteRecords: boolean): Promise<number>;
  captureXWebViewCookies(): Promise<void>;
  clearXCookies(): Promise<void>;
  getSettings(): Promise<MediaSaverSettings>;
  setSettings(settings: Partial<MediaSaverSettings>): Promise<void>;
  listTasks(): Promise<DownloadTask[]>;
  addListener?: (
    eventName: 'onTaskChanged',
    listener: (event: TaskChangedEvent) => void,
  ) => { remove: () => void };
}

const nativeModule = requireOptionalNativeModule<NativeMediaDownloader>('MediaDownloader');

const DEFAULT_SETTINGS: MediaSaverSettings = {
  includeThumbnail: false,
  deleteFilesByDefault: false,
  deleteTasksByDefault: false,
  useSystemVpn: true,
  proxyEnabled: false,
  proxyUrl: '',
  xCookiesConfigured: false,
};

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

export async function cleanupTasks(
  taskIds: string[],
  deleteFiles: boolean,
  deleteRecords: boolean,
): Promise<number> {
  if (!nativeModule) {
    return 0;
  }

  return nativeModule.cleanupTasks(taskIds, deleteFiles, deleteRecords);
}

export async function captureXWebViewCookies(): Promise<void> {
  if (!nativeModule) {
    throw new Error('DOWNLOADER_NATIVE_MODULE_UNAVAILABLE');
  }

  return nativeModule.captureXWebViewCookies();
}

export async function clearXCookies(): Promise<void> {
  if (!nativeModule) {
    return;
  }

  return nativeModule.clearXCookies();
}

export async function getSettings(): Promise<MediaSaverSettings> {
  if (!nativeModule) {
    return DEFAULT_SETTINGS;
  }

  return nativeModule.getSettings();
}

export async function saveSettings(settings: Partial<MediaSaverSettings>): Promise<void> {
  if (!nativeModule) {
    return;
  }

  return nativeModule.setSettings(settings);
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
