export type SupportedPlatform = 'douyin' | 'bilibili' | 'x' | 'youtube';

export type DownloadTaskStatus =
  | 'queued'
  | 'resolving'
  | 'downloading'
  | 'merging'
  | 'publishing'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'canceled';

export type DownloadTrigger = 'share' | 'paste';

export interface ExtractedLink {
  url: string;
  platform: SupportedPlatform;
  host: string;
}

export interface DownloadRequest {
  url: string;
  platform: SupportedPlatform;
  trigger: DownloadTrigger;
  maxHeight: 1080 | 720 | 480;
  includeThumbnail: boolean;
  playlistMode: 'single';
}

export interface DownloadTask {
  id: string;
  url: string;
  platform: SupportedPlatform;
  title?: string;
  status: DownloadTaskStatus;
  progress: number;
  mediaCompleted: number;
  mediaTotal?: number;
  outputUri?: string;
  outputUris?: string[];
  errorCode?: string;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
}

export interface MediaSaverSettings {
  includeThumbnail: boolean;
  deleteFilesByDefault: boolean;
  deleteTasksByDefault: boolean;
  useSystemVpn: boolean;
  proxyEnabled: boolean;
  proxyUrl: string;
  xCookiesConfigured: boolean;
}

export interface TaskChangedEvent {
  task: DownloadTask;
}
