import { defineConfig } from 'vitest/config';

// Every run gets its own new, empty PostgreSQL schema, so no existing data is ever reset or touched.
const base = process.env.TEST_DATABASE_URL ?? 'postgresql://nexora:nexora@localhost:5433/nexora_test';
const url = new URL(base);
url.searchParams.set('schema', `test_run_${Date.now()}`);
process.env.TEST_RUN_URL = url.toString();

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    globalSetup: ['test/global-setup.ts'],
    env: { NODE_ENV: 'test', DATABASE_URL: process.env.TEST_RUN_URL, UPLOAD_DIR: 'test/.uploads' },
  },
});
