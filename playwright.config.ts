import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  timeout: 15_000,
  expect: { timeout: 6000 },
  use: {
    // The engine Tauri uses on macOS.
    ...devices['Desktop Safari'],
    locale: 'it-IT',
    baseURL: 'http://localhost:4173',
    viewport: { width: 800, height: 820 },
  },
  webServer: {
    command: 'npx vite --port 4173 --strictPort',
    url: 'http://localhost:4173',
  },
});
