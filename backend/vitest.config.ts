import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres@%2Ftmp:5433/carelux_test',
      JWT_SECRET: 'test-secret-test-secret-test-secret-123456',
      UPLOAD_DIR: './.test-uploads',
    },
    fileParallelism: false,
    testTimeout: 20000,
  },
});
