const { withAndroidManifest, withAppBuildGradle, withGradleProperties } = require('@expo/config-plugins');

function withMediaDownloaderAndroid(config) {
  config = withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application?.[0];
    if (application) {
      application.$ = {
        ...application.$,
        'android:extractNativeLibs': 'true',
        'android:requestLegacyExternalStorage': 'true',
      };
    }
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = mod.modResults.contents.replace(
      'minSdkVersion rootProject.ext.minSdkVersion',
      'minSdkVersion 29',
    );

    const marker = '// MediaSaver ARM64 configuration';
    if (!mod.modResults.contents.includes(marker)) {
      mod.modResults.contents = mod.modResults.contents.replace(
        /defaultConfig\s*\{/,
        `defaultConfig {\n        ${marker}\n        ndk { abiFilters "arm64-v8a" }`,
      );
    }
    return mod;
  });

  config = withGradleProperties(config, (mod) => {
    const setProperty = (key, value) => {
      const existing = mod.modResults.find((item) => item.type === 'property' && item.key === key);
      if (existing) {
        existing.value = value;
      } else {
        mod.modResults.push({ type: 'property', key, value });
      }
    };

    setProperty('reactNativeArchitectures', 'arm64-v8a');
    setProperty('expo.useLegacyPackaging', 'true');
    return mod;
  });

  return config;
}

module.exports = withMediaDownloaderAndroid;
