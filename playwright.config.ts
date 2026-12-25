import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  use: {
    baseURL: 'http://127.0.0.1:3100',
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
  },
  webServer: [
    {
      command: 'npm run dev -w @prudent/api',
      port: 3101,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run dev -w @prudent/web',
      url: 'http://127.0.0.1:3100',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
