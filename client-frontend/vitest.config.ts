import { resolve as pathResolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Unit tests for pure logic (validation, formatting). Same file pattern as the admin portal.
export default defineConfig({
  resolve: {
    // shared/ has no node_modules: resolve its dependencies from this app.
    alias: {
      // M1-01b: the movement panel imports the design system; shared/ has no node_modules either, so React
      // and React Query are pinned to this app's copies (same as vite.config.ts).
      '@ds5': fileURLToPath(new URL('../shared/ds5/index.ts', import.meta.url)),
      'lucide-react': pathResolve('./node_modules/lucide-react'),
      '@ds': fileURLToPath(new URL('../shared/design-system-next/ui/index.ts', import.meta.url)),
      react: pathResolve('./node_modules/react'),
      'react-dom': pathResolve('./node_modules/react-dom'),
      '@tanstack/react-query': pathResolve('./node_modules/@tanstack/react-query'),
      'libphonenumber-js/max': pathResolve('./node_modules/libphonenumber-js/max/index.js'),
      'libphonenumber-js': pathResolve('./node_modules/libphonenumber-js/index.js'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.unit.spec.ts', 'src/**/*.unit.spec.tsx'],
  },
});
