import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5187'
export default defineConfig({
  workers: 1,
  use: {
    baseURL,
    channel: 'chrome',
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
  webServer: {
    command: 'dotnet run --project server --no-build --no-launch-profile',
    url: baseURL,
    env: { ASPNETCORE_URLS: baseURL, SPEECHMATICS_API_KEY: 'test-only', FAMILY_PASSWORD: 'test-only' },
    timeout: 60000,
  },
})
