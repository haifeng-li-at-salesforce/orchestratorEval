/**
 * Vitest Configuration File
 * This file configures the test environment for eval tests with LangSmith reporting.
 */

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.eval.ts'],
    reporters: ['langsmith/vitest/reporter'],
    setupFiles: ['dotenv/config', './scripts/setup-test-model-validation.ts'],
    testTimeout: 600_000,
    hookTimeout: 60_000,
    poolOptions: {
      forks: {
        maxForks: 2,
        minForks: 1,
      },
    },
  },
});
