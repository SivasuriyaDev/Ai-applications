import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.mxstudio.player',
  appName: 'MX Studio',
  webDir: 'dist',
  backgroundColor: '#050608',
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#050608',
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
