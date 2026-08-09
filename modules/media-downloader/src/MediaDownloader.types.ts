import type { DownloadRequest, DownloadTask } from '../../../src/types';

export type MediaDownloaderModuleEvents = {
  onTaskChanged: (params: TaskChangedEvent) => void;
};

export type TaskChangedEvent = {
  task: DownloadTask;
};

export type MediaDownloaderRequest = DownloadRequest;
