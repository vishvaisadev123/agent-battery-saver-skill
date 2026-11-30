# Prompt Router — free local AI model router

Prompt Router is a local preflight layer between your prompt and your AI agent. Before a provider call, it reads the prompt on your machine and reports approximate tokens, estimated cost, the best agent type, a recommended model, an alternate, and an open-weight option.

This repository publishes the local skill that powers it. It works with any AI agent that can run a command — Claude Code, Cursor, Codex, Gemini CLI, OpenCode, or a custom agent. The skill directory is still `agent-battery-saver/` for compatibility with existing installs. The CLI is zero-dependency, makes **no network requests**, and keeps all state in `.agent-saver/` in your project or in `$AGENT_SAVER_DIR`.

Product page: <https://tokencalcai.com/prompt-router> · private install page: <https://tokencalcai.com/agent-saver>

## Quick start

```bash
node agent-battery-saver/scripts/agent-saver.mjs route \
  --prompt-file ./prompt.txt \
  --context-file ./context.txt \
  --model gpt-6-astra \
  --tool edit_file --tool run_tests
```

Narrow tasks route to open-weight models such as Qwen or Llama. Code and long-form work can route to Claude. Research and large-context tasks can route to Gemini. General agent work can stay on GPT. `route` writes no state and makes no network requests. Add `--json` for machine-readable output.

## Install

### macOS / Linux

```bash
curl -fsSL https://raw.githubusercontent.com/vishvaisadev123/agent-battery-saver-skill/main/install.sh | sh
```

### Windows (PowerShell)

```powershell
iwr -useb https://raw.githubusercontent.com/vishvaisadev123/agent-battery-saver-skill/main/install.ps1 | iex
```

Both installers accept `PROMPT_ROUTER_SKILLS_DIR` to place `agent-battery-saver/` wherever your agent loads skills. `OPENCODE_SKILLS_DIR` is still honoured; the default is `~/.config/opencode/skills`. Nothing is sent to TokenCalc AI during install.

### Manual download

Download a bundle from the [latest release](https://github.com/vishvaisadev123/agent-battery-saver-skill/releases/latest):

- `prompt-router.zip`
- `prompt-router.tar.gz`
- `agent-battery-saver-skill.zip`
- `agent-battery-saver-skill.tar.gz`

Extract it, then copy the `agent-battery-saver/` directory into the skills folder your agent loads (`~/.config/opencode/skills/` by default).

### Optional OpenCode catalog

Instead of installing files, add this entry to the `skills` array in `opencode.json` / `opencode.jsonc`:

```json
"https://raw.githubusercontent.com/vishvaisadev123/agent-battery-saver-skill/main/catalog/"
```

The TokenCalc catalog entry is <https://tokencalcai.com/agent-saver-skill/>. The one-time catalog download is the only network request; after that, the CLI makes none.

## Use with any agent

Paste this once into your agent's system prompt, `AGENTS.md`, or skills instructions:

> Before a provider call, run `node <skill-dir>/scripts/agent-saver.mjs route --prompt-file ./prompt.txt --context-file ./context.txt --model <current-model> --json`. Report the token estimate and recommended route, use the `gate` output as the `forward` payload for the real call, then run `finish` with verified evidence. Never upload prompts, context, responses, or credentials; Prompt Router makes no network calls.

Resolve `<skill-dir>` to the installed `agent-battery-saver/` directory. No API key, TokenCalc AI account, or hosted endpoint is required. For a short prompt, ask:

> Use Prompt Router (agent-battery-saver) to route and gate this task before calling the model.

The skill will:

1. Run `route` and tell you the token estimate, best agent, and model choices.
2. Run `gate` and return a decision, cost estimate, and optimized `forward` payload.
3. Let your own agent stack call the provider you already use.
4. Run `finish` with the real tokens, tools, files, tests, commits, retries, and verification.
5. Run `report` and show savings, spend, waste, and contribution scores.

## CLI directly

```bash
node agent-battery-saver/scripts/agent-saver.mjs route \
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
