/**
 * Vitest Configuration File for Unit Tests
 * This file configures the test environment for regular unit tests using Vitest.
 */

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    reporters: ['default'],
    setupFiles: ['dotenv/config'],
    poolOptions: {
      forks: {
        maxForks: 2,
        minForks: 1,
      },
    },
  },
});
