import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // the helper scripts run on the Linux systems and are tested with bash and Unix paths; the release build runs on Windows too
    exclude: process.platform === 'win32' ? ['tests/vm.test.ts'] : [],
  },
});
