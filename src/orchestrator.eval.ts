/**
 * Orchestrator Eval Runner
 *
 * Discovers test cases from the dataset/ directory, runs each through
 * the OrchestratorRunner, and scores the execution trace against assertions.
 *
 * Dataset convention:
 *   dataset/{TestCaseName}/prompt.md      -- the initial user prompt
 *   dataset/{TestCaseName}/config.json    -- orchestrator config (required fields below)
 *
 * Required config.json fields:
 *   orchestratorToolName  -- MCP tool name (e.g., "sfmobile-native-project-manager")
 *
 * Optional config.json fields:
 *   termination           -- { maxToolInvocations, completionPattern, failurePatterns, timeoutMs }
 *   preconfiguredInputs   -- [{ triggerPattern, response, stepNumber?, label? }]
 *   assertions            -- { minSteps, maxSteps, expectedOutcome, expectedUserInteractions, finalOutputPatterns }
 *   description           -- human-readable label
 *   timeout               -- test timeout in ms
 *
 * Usage:
 *   TEST_MODEL=claude-4-sonnet op run --env-file='.env' -- npm test -- <testCaseName>
 */

import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, describe, logOutputs, wrapEvaluator } from 'langsmith/vitest';
import {
  getCurrentTestConfig,
  trace,
  discoverTestCases,
  OrchestratorRunner,
  scoreOrchestratorTrace,
  type EvalTestCase,
  type OrchestratorRunnerConfig,
  type OrchestratorAssertions,
} from '@sfdc-internal/adk-eval';

// ---------------------------------------------------------------------------
// Dataset discovery
// ---------------------------------------------------------------------------

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATASET_DIR = resolve(__dirname, '../dataset');

let allTestCases: EvalTestCase[];
try {
  allTestCases = discoverTestCases(DATASET_DIR);
} catch {
  console.warn('[orchestrator-eval] No test cases found in dataset/. Add test case directories with prompt.md + config.json.');
  allTestCases = [];
}

// Filter to only orchestrator test cases (those with orchestratorToolName in config)
const orchestratorTestCases = allTestCases.filter((tc) => tc.config.orchestratorToolName);

if (orchestratorTestCases.length === 0) {
  console.warn(
    '[orchestrator-eval] No orchestrator test cases found. ' +
    'Ensure config.json includes "orchestratorToolName". ' +
    `Available test cases: ${allTestCases.map((tc) => tc.name).join(', ') || '(none)'}`,
  );
}

console.log(`[orchestrator-eval] Found ${orchestratorTestCases.length} orchestrator test case(s)`);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build OrchestratorRunnerConfig from a test case's config.json.
 * Converts string patterns from JSON into RegExp objects at runtime.
 */
function buildRunnerConfig(tc: EvalTestCase): OrchestratorRunnerConfig {
  const cfg = tc.config;
  return {
    orchestratorToolName: cfg.orchestratorToolName!,
    additionalToolNames: cfg.additionalToolNames,
    termination: {
      maxToolInvocations: cfg.termination?.maxToolInvocations ?? 50,
      completionPattern: new RegExp(
        cfg.termination?.completionPattern ?? 'workflow has concluded',
        'i',
      ),
      failurePatterns: (cfg.termination?.failurePatterns ?? []).map(
        (p) => new RegExp(p, 'i'),
      ),
      timeoutMs: cfg.termination?.timeoutMs ?? 600_000,
    },
    preconfiguredInputs: cfg.preconfiguredInputs?.map((pi) => ({
      ...pi,
      triggerPattern: new RegExp(pi.triggerPattern, 'i'),
    })),
  };
}

/**
 * Build OrchestratorAssertions from a test case's config.json.
 */
function buildAssertions(tc: EvalTestCase): OrchestratorAssertions {
  const a = tc.config.assertions;
  return {
    expectedOutcome: (a?.expectedOutcome as OrchestratorAssertions['expectedOutcome']) ?? 'completion',
    minSteps: a?.minSteps,
    maxSteps: a?.maxSteps,
    expectedUserInteractions: a?.expectedUserInteractions,
    finalOutputPatterns: a?.finalOutputPatterns,
    toolCaptures: tc.config.toolCaptures,
  };
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe(
  'Orchestrator Eval',
  () => {
    if (orchestratorTestCases.length === 0) {
      test.skip('no orchestrator test cases found', { inputs: {} }, () => {});
      return;
    }

    for (const tc of orchestratorTestCases) {
      const timeout = tc.config.timeout ?? 600_000;

      test(
        `${tc.name}${tc.config.description ? ` - ${tc.config.description}` : ''}`,
        { inputs: { name: tc.name, prompt: tc.prompt, tool: tc.config.orchestratorToolName } },
        async ({ inputs }) => {
          console.log(`\n[orchestrator-eval] Running: ${inputs.name}`);
          console.log(`[orchestrator-eval] Tool: ${inputs.tool}`);
          console.log(`[orchestrator-eval] Prompt: "${inputs.prompt.slice(0, 100)}${inputs.prompt.length > 100 ? '...' : ''}"`);

          const runnerConfig = buildRunnerConfig(tc);
          const runner = new OrchestratorRunner(runnerConfig);

         
          const executionTrace = await trace(inputs.name, async () => runner.run(inputs.prompt))();

          console.log(`[orchestrator-eval] Outcome: ${executionTrace.outcome}`);
          console.log(`[orchestrator-eval] Steps: ${executionTrace.steps.length}`);
          console.log(`[orchestrator-eval] Duration: ${executionTrace.totalDurationMs}ms`);
          console.log(`[orchestrator-eval] User interactions: ${executionTrace.totalUserInteractions}`);

          if (executionTrace.errorMessage) {
            console.error(`[orchestrator-eval] Error: ${executionTrace.errorMessage}`);
          }

          const assertions = buildAssertions(tc);
          const scores = await scoreOrchestratorTrace(executionTrace, assertions);

          logOutputs({
            outcome: executionTrace.outcome,
            stepCount: executionTrace.steps.length,
            totalDurationMs: executionTrace.totalDurationMs,
            totalUserInteractions: executionTrace.totalUserInteractions,
          });

          console.log('[orchestrator-eval] Scores:');
          for (const s of scores) {
            console.log(`  ${s.key}: ${s.score} — ${s.comment}`);
          }

          await wrapEvaluator(() => Promise.resolve(scores))({});
        },
        timeout,
      );
    }
  },
  getCurrentTestConfig(),
);
