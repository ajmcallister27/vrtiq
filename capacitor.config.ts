import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.vrtiq.app',
  appName: 'vrtIQ',
  webDir: 'dist',
  android: {
    // Keeps background location updates alive past Android's 5-minute WebView throttle.
    useLegacyBridge: true
  }
};

export default config;
