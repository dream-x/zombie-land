import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  // tests/server — на node:test, их запускает npm run server:test
  test: { include: ['tests/**/*.test.ts'], exclude: [...configDefaults.exclude, 'tests/server/**'] },
});
