# MediaSaver

Android-first Expo SDK 57 media saver. The interface uses the new `@expo/ui` controls for the text field, buttons, switch, and Jetpack Compose progress indicator. Complex scrolling/layout remains React Native so task lists stay predictable.

## Run on Android

This project contains a local native module (`media-downloader`) and Android share-intent configuration, so the download build must be a Development Build. Expo Go can preview the UI, but it cannot load those native pieces.

```bash
npm install
npx expo run:android
npx expo start --dev-client
```

For an APK without a connected device:

```bash
cd android
./gradlew :app:assembleDebug
```

The APK is generated at `android/app/build/outputs/apk/debug/app-debug.apk`. The current configuration targets Android 10+ and `arm64-v8a`.

## Current behavior

- Paste a share message or share text directly from another app.
- Extracts supported `http(s)` links from surrounding prose for Douyin, Bilibili, X/Twitter, and YouTube.
- Douyin uses a structured resolver inspired by [`parse-video`](https://github.com/wujunwei928/parse-video) and [`Mori`](https://github.com/coflyn/Mori): short-link redirects are resolved first, then `window._ROUTER_DATA` is used to distinguish video streams from image posts.
- Video path uses the open-source [`youtubedl-android`](https://github.com/yausername/youtubedl-android) library with bundled FFmpeg, no playlist mode, and a maximum height of 1080p.
- Direct image links are saved directly; Douyin image posts use their structured `download_url_list`/`url_list`, while other public image pages use `og:image` / platform CDN fallback parsing.
- X/Twitter public posts use yt-dlp's syndication API path. For X posts marked as sensitive/NSFW, sign in through the in-app X WebView from Settings > Network access; the authenticated WebView cookies are stored only in the app's private directory and passed to yt-dlp with `--cookies`.
- Files are written to `Download/MediaSaver` and task state is persisted locally.

Only download content you have permission to save. X login is optional and its cookies are used only for requests initiated by the user; sign in only with an account you control. The first native download checks for a newer stable yt-dlp binary and keeps the bundled version when the device is offline, so platform extractor fixes can arrive without rebuilding the app.
