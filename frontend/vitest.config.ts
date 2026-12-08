import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const local = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  // JSX like the app (React 17+ runtime, no `import React`).
  esbuild: { jsx: 'automatic' },
  resolve: {
    // shared/ has no node_modules: resolve its dependency from this app.
    alias: {
      // Same aliases as vite.config.ts, so components can be rendered in DOM tests.
      '@ds5': local('../shared/ds5/index.ts'),
      'lucide-react': local('./node_modules/lucide-react'),
      '@ds': local('../shared/design-system-next/ui/index.ts'),
      '@emdad/wms-task-execution': local('./src/vendor/wms-task-execution/index.ts'),
      react: local('./node_modules/react'),
      'react-dom': local('./node_modules/react-dom'),
      'react/jsx-runtime': local('./node_modules/react/jsx-runtime.js'),
      '@tanstack/react-query': local('./node_modules/@tanstack/react-query/build/modern/index.js'),
      'libphonenumber-js/max': local('./node_modules/libphonenumber-js/max/index.js'),
      'libphonenumber-js': local('./node_modules/libphonenumber-js/index.js'),
    },
    dedupe: ['react', 'react-dom', '@tanstack/react-query'],
  },
  test: {
    environment: 'node',
    // DOM tests (*.unit.spec.tsx) opt in with `// @vitest-environment jsdom`.
    include: ['src/**/*.unit.spec.{ts,tsx}'],
  },
});
