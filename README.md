# Agent Battery Saver — local OpenCode skill

Gate an agent task locally before a model call, cut token waste, and record verified contribution — without sending prompts, context, responses, or credentials to TokenCalc AI.

This repository publishes the OpenCode V2 skill and its zero-dependency CLI. The CLI makes **no network requests**. All state stays in `.agent-saver/` in your project, or in `$AGENT_SAVER_DIR`.

## Prompt Router

Prompt Router is a local preflight layer between the prompt and the AI agent. Before a provider call, it reads the prompt and reports approximate tokens, estimated cost, the best agent type, a recommended model, an alternate, and an open-weight option.

```bash
node agent-battery-saver/scripts/agent-saver.mjs route \
  --prompt-file ./prompt.txt \
  --context-file ./context.txt \
  --model gpt-6-astra \
  --tool edit_file --tool run_tests
```

Narrow tasks route to open-weight models such as Qwen or Llama. Code and long-form work can route to Claude. Research and large-context tasks can route to Gemini. General agent work can stay on GPT. `route` writes no state and makes no network requests.

Free bundles: [latest release](https://github.com/vishvaisadev123/agent-battery-saver-skill/releases/latest) · live download count: <https://tokencalcai.com/agent-saver>.

## Install

### macOS / Linux

```bash
curl -fsSL https://raw.githubusercontent.com/vishvaisadev123/agent-battery-saver-skill/main/install.sh | sh
```

### Windows (PowerShell)

```powershell
iwr -useb https://raw.githubusercontent.com/vishvaisadev123/agent-battery-saver-skill/main/install.ps1 | iex
```

### Manual download

Download a bundle from the [latest release](https://github.com/vishvaisadev123/agent-battery-saver-skill/releases/latest):

- `agent-battery-saver-skill.zip`
- `agent-battery-saver-skill.tar.gz`
- `prompt-router.zip` (same bundle, named for this preflight layer)
- `prompt-router.tar.gz`

Extract it, then copy the `agent-battery-saver/` directory into `~/.config/opencode/skills/`.

### OpenCode catalog

Instead of installing files, add this entry to the `skills` array in `opencode.json` / `opencode.jsonc`:

```json
"https://raw.githubusercontent.com/vishvaisadev123/agent-battery-saver-skill/main/catalog/"
```

## Use

Ask your agent:

> Use `agent-battery-saver` to route and gate this task before calling the model.

The skill will:

1. Run `route` and tell you the token estimate, best agent, and model choices.
2. Run `gate` and return a decision, cost estimate, and optimized `forward` payload.
3. Let your own agent stack call the provider you already use.
4. Run `finish` with the real tokens, tools, files, tests, commits, retries, and verification.
5. Run `report` and show savings, spend, waste, and contribution scores.

## CLI directly

```bash
node agent-battery-saver/scripts/agent-saver.mjs route \
  --mode balanced \
  --model gpt-6-astra \
  --prompt-file ./prompt.txt \
  --context-file ./context.txt \
  --json

node agent-battery-saver/scripts/agent-saver.mjs gate \
  --mode balanced \
  --model gpt-6-astra \
  --prompt-file ./prompt.txt \
  --context-file ./context.txt \
  --json

node agent-battery-saver/scripts/agent-saver.mjs finish \
  --run <runId> \
  --outcome completed --verified \
  --input-tokens 4200 --output-tokens 700 \
  --tools search,edit --files 2 --tests 4 --commits 1 \
  --json

node agent-battery-saver/scripts/agent-saver.mjs report --json
```

Run `node agent-battery-saver/scripts/agent-saver.mjs help` for all options.

## Modes

- `off` — observe and record only.
- `balanced` — default. Trim duplicate/oversized context, cap output, route simple work, stop after 2 repeated tool calls.
- `max` — tight caps, cheapest viable routing, stop after 8 steps.

## Privacy

| Stays in your app | Stored locally in `.agent-saver/` |
|---|---|
| Raw prompts | Hashes and redacted summaries |
| Retrieved context | Normalized token counts and costs |
| Provider responses | Model routing and tool names |
| Credentials | Retries, files, tests, commits, outcome and waste scores |

Raw prompts, context, provider responses, credentials, and full conversation history are never written to disk by the skill and never sent to TokenCalc AI. Add `.agent-saver/` to `.gitignore`; this repository's `.gitignore` already includes it.

## License

Apache-2.0. See [LICENSE](./LICENSE).
