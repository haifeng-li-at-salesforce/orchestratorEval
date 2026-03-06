# Orchestrator Eval

Test project for evaluating MCP orchestrator workflows using `@sfdc-internal/adk-eval`.

## Setup

```bash
npm install
```

## Configuration

Edit `.env` to configure your API keys (uses 1Password `op://` references).

Key environment variables:
- `TEST_MODEL` — passed at runtime (e.g., `claude-4-sonnet`)
- `CLIENT` — optional client override (e.g., `CURSOR`)
- LangSmith keys for eval tracing
- Einstein/xGen keys for model access

## Adding Test Cases

Create a directory under `dataset/` with:

```
dataset/
  YourTestCase/
    prompt.md       # Initial user prompt sent to the orchestrator
    config.json     # Orchestrator configuration (see below)
```

### config.json structure

```json
{
  "orchestratorToolName": "your-mcp-tool-name",
  "description": "What this test case validates",
  "termination": {
    "maxToolInvocations": 50,
    "completionPattern": "workflow has concluded",
    "failurePatterns": ["fatal error"],
    "timeoutMs": 600000
  },
  "preconfiguredInputs": [
    {
      "triggerPattern": "regex pattern to match guidance",
      "response": "automated user response",
      "label": "Human-readable label"
    }
  ],
  "assertions": {
    "minSteps": 3,
    "maxSteps": 30,
    "expectedOutcome": "completion",
    "expectedUserInteractions": 2,
    "finalOutputPatterns": ["pattern in final output"]
  }
}
```

## Running Tests

```bash
# Run all orchestrator eval test cases
TEST_MODEL=claude-4-sonnet op run --env-file='.env' -- npm test

# Run a specific test case by name
TEST_MODEL=claude-4-sonnet op run --env-file='.env' -- npm test -- sample-workflow

# With a specific client
TEST_MODEL=claude-4-sonnet CLIENT=CURSOR op run --env-file='.env' -- npm test -- sample-workflow

# Run unit tests (no model/secrets needed)
npm run test:unit
```

## Scoring Dimensions

Each test case is scored across these dimensions:

| Score | Description |
|-------|-------------|
| `outcome_correctness` | Did the workflow terminate as expected? |
| `step_count_accuracy` | Was the step count within expected bounds? |
| `workflow_continuity` | Was thread_id preserved across all steps? |
| `llm_compliance_rate` | Did the LLM generate results for each guidance? |
| `user_interaction_accuracy` | Correct number of user interaction steps? |
| `final_output_patterns` | Do expected patterns appear in the final output? |
