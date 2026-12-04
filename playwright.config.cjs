const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './e2e',
  timeout: 30000,
  retries: 0,
  use: {
    headless: true,
    channel: 'msedge',
    viewport: { width: 1280, height: 800 },
  },
  reporter: [['list']],
  webServer: {
    command: 'node e2e/static-server.cjs',
    port: 4173,
    reuseExistingServer: true,
    timeout: 10000,
  },
});