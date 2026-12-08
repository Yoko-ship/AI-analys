import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

// Exercise Vite's development-only catalog access separately from built-app
// regressions, which must continue denying guests even on localhost.
export default defineConfig({
  ...base,
  testDir: './e2e-dev',
  use: {...base.use, baseURL:'http://127.0.0.1:5174'},
  webServer: {
    command:'npm run dev -- --host 127.0.0.1 --port 5174 --strictPort',
    port:5174,
    reuseExistingServer:false,
    timeout:60_000,
  },
});
