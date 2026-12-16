// 26.11.25.1 09:41PM
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['TESTS/**/*.test.ts'],
    environment: 'node',
  },
});
