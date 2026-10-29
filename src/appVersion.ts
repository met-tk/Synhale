// Single source of truth for the app version shown in the UI.
// `__APP_VERSION__` is injected at build/test time from package.json
// (see vite.config.ts / vitest.config.ts), so the version can never drift
// from the packaged release.
export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';
