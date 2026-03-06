/**
 * Global Test Setup: Model Validation
 *
 * This setup file validates the TEST_MODEL environment variable before any tests run.
 * It ensures that invalid models are caught early, before Eval execution begins.
 */

import { getSupportedCLIModels } from '@sfdc-internal/adk-eval';

function validateTestModel() {
  const modelName = process.env.TEST_MODEL;
  const availableModels = getSupportedCLIModels();
  const exampleModel = availableModels[0];

  if (!modelName || !availableModels.includes(modelName)) {
    console.error('\n🚨 TEST SETUP FAILED: Invalid TEST_MODEL');
    console.error('┌─────────────────────────────────────────────────────────────┐');
    console.error(`│ Unknown model: "${modelName}"${' '.repeat(Math.max(0, 36 - (modelName || '').length))}│`);
    console.error('│                                                             │');
    console.error('│ Available models:                                           │');
    console.error(`│ ${availableModels.join(', ')}${' '.repeat(Math.max(0, 58 - availableModels.join(', ').length))}│`);
    console.error('│                                                             │');
    console.error('│ Example usage:                                              │');
    console.error(`│ TEST_MODEL=${exampleModel} npm run test -- yourTest         │`);
    console.error('└─────────────────────────────────────────────────────────────┘');
    process.exit(1);
  }

  console.log(`✅ Test setup complete: Using model "${modelName}"`);
}

validateTestModel();
