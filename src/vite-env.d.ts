/// <reference types="vite/client" />

import 'react';

declare global {
  // Injected by vite.config.ts / vitest.config.ts from package.json "version".
  const __APP_VERSION__: string;
}

declare module 'react' {
  interface SVGAttributes<T> {
    title?: string;
  }
}
