import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // Intentionally distinct from Electron's package.json build.appId ('com.synhale.app')
  // to preserve Android Play Store / release keystore applicationId compatibility.
  appId: 'com.synhale.breathscape',
  appName: 'Synhale',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
  },
};

export default config;
