import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const local = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    // shared/ has no node_modules: resolve its dependency from this app.
    alias: {
      'libphonenumber-js/max': local('./node_modules/libphonenumber-js/max/index.js'),
      'libphonenumber-js': local('./node_modules/libphonenumber-js/index.js'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.unit.spec.ts'],
  },
});
