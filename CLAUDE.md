# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Project Does

This is an evaluation harness for MCP orchestrator workflows. It uses `@sfdc-internal/adk-eval` to run multi-step orchestrator tools, capture execution traces, and score them against assertions. Results are reported to LangSmith.

## Dependencies

By default, this project uses the published `@sfdc-internal/adk-eval` package from Salesforce's internal Nexus registry.

**Current version**: 2.96.0 (includes OrchestratorRunner support, published April 2, 2026)

**Known issue**: Newer versions (2.103.x) have broken dependencies on Nexus — they require `@sfdc-internal/adk-skills@2.103.x` which hasn't been published yet (latest adk-skills is 2.96.0). Stick with 2.96.0 until the dependency mismatch is resolved.

For local development of adk-eval:

```bash
# Link to local adk-eval repo (for simultaneous development)
npm install --save file:../lgpt-core/packages/eval

# Switch back to published version
# 1. Edit package.json: "@sfdc-internal/adk-eval": "2.96.0"
# 2. Remove symlink and lockfile:
rm -rf node_modules/@sfdc-internal/adk-eval package-lock.json
# 3. Reinstall:
npm install
```

Note: Your npmrc must point to `https://nexus-proxy.repo.local.sfdc.net/nexus/content/groups/npm-all/` (check with `npmrc` command).

## Commands

```bash
# Run eval tests (requires TEST_MODEL and op for secrets)
TEST_MODEL=claude-4-5-sonnet op run --env-file='.env' -- npm test

# Run a specific test case by filename match
TEST_MODEL=claude-4-5-sonnet op run --env-file='.env' -- npm test -- sample-workflow

# With a specific client
TEST_MODEL=claude-4-5-sonnet CLIENT=CURSOR op run --env-file='.env' -- npm test -- sample-workflow
TEST_MODEL=claude-4-5-sonnet CLIENT=CLAUDE_CODE op run --env-file='.env' -- npm test -- -t cama-rental-app
TEST_MODEL=claude-4-5-sonnet CLIENT=CLAUDE_CODE op run --env-file='.env' -- npm test -- -t deploy-rental-app

# Run unit tests (no model/secrets needed)
npm run test:unit

# Type check
npx tsc --noEmit

# Build
npm run build
```

Note: `TEST_MODEL=claude-4-sonnet` (Bedrock `claude-sonnet-4-20250514`) currently fails with a 500 from the Salesforce Bedrock gateway — its extended-thinking contract rejects assistant messages whose first content block is `tool_use`, and Claude Code 2.1.110's stream-json replay doesn't prepend a `thinking` block. Use `claude-4-5-sonnet` (Bedrock `claude-sonnet-4-5-20250929`) instead. Other `TEST_MODEL` values with a `CLAUDE_CODE` binding: `opus-4.5`. See `utils/models.ts` in `@sfdc-internal/adk-eval` for the full registry.

## Architecture

### Two Vitest Configs
- `langsmith.vitest.config.ts` — eval tests (`src/**/*.eval.ts`), LangSmith reporter, model validation setup, 10-min timeout
- `vitest.config.ts` — unit tests (`src/**/*.test.ts`), default reporter

### Eval Flow
`src/orchestrator.eval.ts` is the orchestrator eval runner. It:
1. Discovers test cases from `dataset/` via `discoverTestCases()` — each subdirectory with `prompt.md` + `config.json` is a test case
2. Filters to orchestrator cases (those with `orchestratorToolName` in config)
3. For each case: creates `OrchestratorRunner`, calls `runner.run(prompt)`, scores with `scoreOrchestratorTrace()`
4. Reports to LangSmith via `logOutputs()` and `wrapEvaluator()`

`src/deploy.eval.ts` is the deploy eval runner. It:
1. Discovers test cases with `deployToolName` in config (e.g., `deploy_metadata`)
2. Uses `McpToolRunner` for single-shot MCP tool calls (not multi-step orchestration)
3. Calls the salesforce-dx MCP server to deploy metadata to a target org

### OrchestratorRunner Loop (from @sfdc-internal/adk-eval)
The runner implements a multi-step loop: call orchestrator MCP tool → parse guidance → check termination → match preconfigured user inputs → have LLM process guidance → feed output back. Terminates on: completion pattern, failure pattern, max invocations, or timeout.

### Dataset Convention
```
dataset/{TestCaseName}/
  prompt.md       — initial user prompt
  config.json     — OrchestratorTestCaseConfig (orchestratorToolName, termination, preconfiguredInputs, assertions)
```

`config.json` stores regex patterns as strings; `buildRunnerConfig()` in the eval file converts them to `RegExp` at runtime.

### Environment
- `.env` uses 1Password `op://` references for Einstein/xGen API keys
- `TEST_MODEL` is passed at the command line, not stored in `.env`
- `scripts/setup-test-model-validation.ts` runs before tests to fail fast on invalid model names
- `force-app/` is gitignored — generated Salesforce metadata output lives there but should not be committed

### Key Imports from @sfdc-internal/adk-eval
- `OrchestratorRunner`, `createOrchestratorRunner` — the execution engine
- `scoreOrchestratorTrace` — deterministic scoring (outcome, step count, thread continuity, LLM compliance, user interactions, output patterns)
- `discoverTestCases`, `EvalTestCase` — dataset discovery
- `getCurrentTestConfig`, `trace` — test utilities and LangSmith tracing

### langsmith/vitest Test Signature
Tests use `langsmith/vitest` which requires a 3-argument form:
```ts
test('name', { inputs: { ... } }, async ({ inputs }) => { ... }, timeout)
test.skip('name', { inputs: {} }, () => {})
```
This differs from standard vitest — do not use the 2-argument `test('name', async () => {})` form.
