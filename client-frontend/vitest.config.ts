import { resolve as pathResolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Unit tests for pure logic (validation, formatting). Same file pattern as the admin portal.
export default defineConfig({
  resolve: {
    // shared/ has no node_modules: resolve its dependencies from this app.
    alias: {
      'libphonenumber-js/max': pathResolve('./node_modules/libphonenumber-js/max/index.js'),
      'libphonenumber-js': pathResolve('./node_modules/libphonenumber-js/index.js'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.unit.spec.ts', 'src/**/*.unit.spec.tsx'],
  },
});
