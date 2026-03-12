/**
 * Deploy Eval Runner
 *
 * Discovers deploy test cases from the dataset/ directory, runs each through
 * McpToolRunner (single-shot MCP tool call), and scores the result.
 *
 * Dataset convention:
 *   dataset/{TestCaseName}/prompt.md      -- the deploy prompt
 *   dataset/{TestCaseName}/config.json    -- deploy config (required fields below)
 *
 * Required config.json fields:
 *   deployToolName  -- MCP tool name (e.g., "deploy_metadata")
 *
 * Optional config.json fields:
 *   targetOrg       -- Salesforce org alias
 *   sourceDir       -- relative path to metadata source
 *   timeout         -- test timeout in ms
 *   assertions      -- { expectedOutcome, successPatterns, failurePatterns }
 *
 * Usage:
 *   TEST_MODEL=claude-4-sonnet CLIENT=CLAUDE_CODE op run --env-file='.env' -- npm test -- -t deploy-rental-app
 */

import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { test, describe, logOutputs, wrapEvaluator } from 'langsmith/vitest';
import {
  getCurrentTestConfig,
  trace,
  discoverTestCases,
  McpToolRunner,
  type EvalTestCase,
  type McpToolRunnerConfig,
} from '@sfdc-internal/adk-eval';

// ---------------------------------------------------------------------------
// Deploy-specific config shape (extends the generic TestCaseConfig at runtime)
// ---------------------------------------------------------------------------

interface DeployConfig {
  deployToolName: string;
  targetOrg?: string;
  sourceDir?: string;
  projectDir?: string;
  description?: string;
  timeout?: number;
  assertions?: {
    expectedOutcome?: string;
    successPatterns?: string[];
    failurePatterns?: string[];
  };
}

interface DeployAssertions {
  expectedOutcome: 'completion' | 'failure';
  successPatterns?: string[];
  failurePatterns?: string[];
}

interface DeployScore {
  key: string;
  score: number;
  comment: string;
}

/**
 * Safely extract deploy-specific config fields from a generic test case.
 * The dataset-loader parses config.json into an untyped object — these fields
 * exist at runtime but are not on the TestCaseConfig interface.
 */
function getDeployConfig(tc: EvalTestCase): DeployConfig {
  const raw = tc.config as unknown as Record<string, unknown>;
  return {
    deployToolName: raw.deployToolName as string,
    targetOrg: raw.targetOrg as string | undefined,
    sourceDir: raw.sourceDir as string | undefined,
    projectDir: raw.projectDir as string | undefined,
    description: raw.description as string | undefined,
    timeout: raw.timeout as number | undefined,
    assertions: raw.assertions as DeployAssertions | undefined,
  };
}

function isDeployTestCase(tc: EvalTestCase): boolean {
  return !!(tc.config as unknown as Record<string, unknown>).deployToolName;
}

// ---------------------------------------------------------------------------
// Dataset discovery
// ---------------------------------------------------------------------------

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATASET_DIR = resolve(__dirname, '../dataset');

let allTestCases: EvalTestCase[];
try {
  allTestCases = discoverTestCases(DATASET_DIR);
} catch {
  console.warn('[deploy-eval] No test cases found in dataset/.');
  allTestCases = [];
}

const deployTestCases = allTestCases.filter(isDeployTestCase);

if (deployTestCases.length === 0) {
  console.warn(
    '[deploy-eval] No deploy test cases found. ' +
    'Ensure config.json includes "deployToolName". ' +
    `Available test cases: ${allTestCases.map((tc) => tc.name).join(', ') || '(none)'}`,
  );
}

console.log(`[deploy-eval] Found ${deployTestCases.length} deploy test case(s)`);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Interpolate {{key}} placeholders in the prompt with values from config.
 * Unmatched placeholders are left as-is.
 */
function interpolatePrompt(template: string, cfg: DeployConfig): string {
  const vars: Record<string, string> = {
    deployToolName: cfg.deployToolName,
    targetOrg: cfg.targetOrg ?? '',
    sourceDir: cfg.sourceDir ?? '',
    projectDir: cfg.projectDir ?? '',
  };
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => vars[key] ?? match);
}

function buildAssertions(cfg: DeployConfig): DeployAssertions {
  return {
    expectedOutcome: (cfg.assertions?.expectedOutcome as DeployAssertions['expectedOutcome']) ?? 'completion',
    successPatterns: cfg.assertions?.successPatterns,
    failurePatterns: cfg.assertions?.failurePatterns,
  };
}

/**
 * Score the deploy result against assertions.
 * Checks: outcome correctness, tool invocation, success/failure pattern matching.
 */
function scoreDeployResult(
  rawResult: string,
  toolCalls: Array<{ toolName: string; input: unknown; output?: unknown }>,
  error: string | undefined,
  assertions: DeployAssertions,
  deployToolName: string,
): DeployScore[] {
  const scores: DeployScore[] = [];
  const resultLower = rawResult.toLowerCase();
  const hasError = !!error;

  const actualOutcome = hasError ? 'failure' : 'completion';
  const outcomeCorrect = actualOutcome === assertions.expectedOutcome;
  scores.push({
    key: 'outcome_correctness',
    score: outcomeCorrect ? 1 : 0,
    comment: `Expected: ${assertions.expectedOutcome}, Actual: ${actualOutcome}`,
  });

  const deployToolInvoked = toolCalls.some(
    (tc) => tc.toolName === deployToolName || tc.toolName.endsWith(`__${deployToolName}`),
  );
  scores.push({
    key: 'deploy_tool_invoked',
    score: deployToolInvoked ? 1 : 0,
    comment: deployToolInvoked
      ? `Tool ${deployToolName} was called`
      : `Tool ${deployToolName} was NOT called. Tools used: ${toolCalls.map((tc) => tc.toolName).join(', ') || '(none)'}`,
  });

  if (assertions.successPatterns && assertions.successPatterns.length > 0) {
    const matches = assertions.successPatterns.filter((p) => new RegExp(p, 'i').test(resultLower));
    const ratio = matches.length / assertions.successPatterns.length;
    scores.push({
      key: 'success_pattern_match',
      score: ratio,
      comment: `${matches.length}/${assertions.successPatterns.length} success patterns matched`,
    });
  }

  if (assertions.expectedOutcome === 'completion' && assertions.failurePatterns && assertions.failurePatterns.length > 0) {
    const failureHits = assertions.failurePatterns.filter((p) => new RegExp(p, 'i').test(resultLower));
    const clean = failureHits.length === 0;
    scores.push({
      key: 'no_failure_patterns',
      score: clean ? 1 : 0,
      comment: clean
        ? 'No failure patterns detected in output'
        : `Failure patterns detected: ${failureHits.join(', ')}`,
    });
  }

  return scores;
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe(
  'Deploy Eval',
  () => {
    if (deployTestCases.length === 0) {
      test.skip('no deploy test cases found', { inputs: {} }, () => {});
      return;
    }

    for (const tc of deployTestCases) {
      const cfg = getDeployConfig(tc);
      const timeout = cfg.timeout ?? 300_000;

      test(
        `${tc.name}${cfg.description ? ` - ${cfg.description}` : ''}`,
        { inputs: { name: tc.name, prompt: interpolatePrompt(tc.prompt, cfg), tool: cfg.deployToolName } },
        async ({ inputs }) => {
          console.log(`\n[deploy-eval] Running: ${inputs.name}`);
          console.log(`[deploy-eval] Tool: ${inputs.tool}`);
          console.log(`[deploy-eval] Target org: ${cfg.targetOrg ?? '(default)'}`);
          console.log(`[deploy-eval] Prompt: "${inputs.prompt.slice(0, 150)}${inputs.prompt.length > 150 ? '...' : ''}"`);

          const schema = z.string();
          const systemPrompt = [
            'You are executing an automated deploy test.',
            'Call the specified MCP tool to deploy the metadata.',
            'After the tool completes, you MUST respond with ONLY a JSON object inside a markdown code block.',
            'Use this exact format:',
            '',
            '```json',
            '{"status": "success or failure", "message": "description of what happened", "details": "any additional info from the tool output"}',
            '```',
            '',
            'Do NOT include any text outside the code block.',
          ].join('\n');
          const runnerConfig: McpToolRunnerConfig<typeof schema> = {
            schema,
            targetTools: [inputs.tool],
            resultResolver: (raw: string) => raw,
            systemPrompt,
          };
          const runner = new McpToolRunner(runnerConfig);

          let rawResult = '';
          let errorMessage: string | undefined;
          let toolCalls: Array<{ toolName: string; input: unknown; output?: unknown }> = [];

          try {
            await trace(inputs.name, async () => {
              const mcpResult = await runner.runAndTrace(inputs.prompt);
              rawResult = typeof mcpResult.result === 'string' ? mcpResult.result : JSON.stringify(mcpResult.result);
              toolCalls = mcpResult.trace.toolCalls ?? [];
              return mcpResult;
            })();
          } catch (err) {
            errorMessage = err instanceof Error ? err.message : String(err);
            console.error(`[deploy-eval] Error: ${errorMessage}`);
          }

          console.log(`[deploy-eval] Result length: ${rawResult.length} chars`);
          console.log(`[deploy-eval] Tool calls: ${toolCalls.length}`);
          for (let i = 0; i < toolCalls.length; i++) {
            console.log(`[deploy-eval]   #${i + 1}: ${toolCalls[i].toolName}`);
          }
          if (rawResult) {
            console.log(`[deploy-eval] Result preview: ${rawResult.substring(0, 500)}`);
          }

          const assertions = buildAssertions(cfg);
          const scores = scoreDeployResult(rawResult, toolCalls, errorMessage, assertions, cfg.deployToolName);

          logOutputs({
            outcome: errorMessage ? 'failure' : 'completion',
            toolCallCount: toolCalls.length,
            resultLength: rawResult.length,
          });

          console.log('[deploy-eval] Scores:');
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
