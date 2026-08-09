import { registerWebModule, NativeModule } from 'expo';

import { MediaDownloaderModuleEvents } from './MediaDownloader.types';

// MediaDownloaderModule is not available on the web platform.
class MediaDownloaderModule extends NativeModule<MediaDownloaderModuleEvents> {}

export default registerWebModule(MediaDownloaderModule, 'MediaDownloaderModule');
