---
name: Prompt Router (local)
description: Preflight a prompt locally before an AI agent call. Estimate tokens and cost, classify the task, recommend an open-weight, Claude, Gemini, or GPT route, then gate the call and record the verified outcome.
---

# Prompt Router (local)

Use this skill to route and gate agent work on the user's machine. Prompt Router reads the prompt before a provider call, estimates the work, and recommends where it should run. Everything is local. Do **not** call TokenCalc AI APIs, do not upload prompts or context, and do not send provider credentials to any service other than the provider the user already chose.

The skill directory stays `agent-battery-saver/` for compatibility, but Prompt Router is the product name. It works with any AI agent that can run a local command: load this file as a skill, add these instructions to the agent's system prompt or `AGENTS.md`, or call the CLI directly. No vendor-specific API or account is required.

## Hard rules

- The CLI is `scripts/agent-saver.mjs` in this skill's base directory. Resolve it relative to that directory; never assume a global install.
- Keep all state in `.agent-saver/` in the user's project root, or in `$AGENT_SAVER_DIR` if set.
- Never write raw prompt text, retrieved context, provider responses, full conversation history, or credentials to `.agent-saver/`. The CLI stores only hashes, redacted summaries, token counts, costs, routing, tool names, and outcome evidence.
- The `route` command is the preflight layer. Run it before `gate` and tell the user the estimated token count, the best agent, and the model choices. Do not call a provider before this step.
- The `gate` command returns an optimized prompt in its JSON output so the caller can use it for the real provider call. That prompt is not written to disk.
- If the gate says `block`, do not call the model unless the user explicitly approves with an override.
- If the gate says `cache_hit`, tell the user a verified local run already exists and reuse their own saved result instead of paying for another model call.
- TokenCalc AI does not proxy the provider. The caller sends the `forward` payload to whatever agent, model, or API the caller already uses.

## Works with any agent

Prompt Router is a local CLI, not an OpenCode-only feature. It works with Claude Code, Cursor, Codex, Gemini CLI, OpenCode, or any other agent that can execute a local command. Give the agent this instruction once:

> Before a provider call, run `node <skill-dir>/scripts/agent-saver.mjs route --prompt-file ./prompt.txt --context-file ./context.txt --model <current-model> --json`. Report the token estimate and recommended route, use the `gate` output as the `forward` payload for the real call, then run `finish` with verified evidence. Never upload prompts, context, responses, or credentials; Prompt Router makes no network calls.

Resolve `<skill-dir>` to the installed `agent-battery-saver/` directory. No API key, TokenCalc AI account, or hosted endpoint is involved.

## Workflow

1. **Route first.** This is the layer between the prompt and the agent. Run:

   ```bash
   node <skill-dir>/scripts/agent-saver.mjs route \
     --prompt-file ./prompt.txt \
     --context-file ./context.txt \
     --model gpt-6-astra \
     --tool read_file --tool edit_file
   ```

   Tell the user the estimated tokens, which agent fits best, the recommended model, and the open-weight option. Ask before making an expensive model switch.

2. **Gate next.** Before any non-trivial model call, run:

   ```bash
   node <skill-dir>/scripts/agent-saver.mjs gate \
     --agent "code-agent" \
     --task "ticket-1842" \
     --model "gpt-6-astra" \
     --mode balanced \
     --prompt-file ./prompt.txt \
     --context-file ./context.txt \
     --tool read_file --tool edit_file \
     --json
   ```

   Use `--mode off` to observe only, `balanced` for normal savings, or `max` for aggressive caps and stop rules. Use `--approve` only when the user explicitly accepts a blocked estimate.

3. **Send the `forward` payload yourself.** Use `forward.model`, `forward.prompt`, `forward.context`, `forward.system`, `forward.maxOutputTokens`, and `forward.stopRules` in the user's own agent stack. Never send raw data to TokenCalc AI.

4. **Finish with evidence.** After the agent call, record what actually happened:

   ```bash
   node <skill-dir>/scripts/agent-saver.mjs finish \
     --run "<runId from gate>" \
     --outcome completed \
     --verified \
     --summary "Fixed the retry bug and added a regression test" \
     --input-tokens 4200 \
     --output-tokens 700 \
     --tools read_file,edit_file,run_tests \
     --files 2 --tests 4 --commits 1 --retries 0 \
     --json
   ```

5. **Report.** Show the user a concise local report:

   ```bash
   node <skill-dir>/scripts/agent-saver.mjs report --json
   ```

   Mention estimated savings, actual spend, waste incidents, and the contribution score. Keep it short unless the user asks for the full breakdown.

## Commands

- `route` — local preflight layer: estimate tokens, name the best agent, and recommend Claude, Gemini, GPT, or an open-weight model for the task.
- `gate` — estimate cost, remove duplicate/oversized context, cap output, optionally route simple work to a cheaper model, detect likely waste, and return a `forward` payload.
- `finish` — record actual tokens, outcome, verification, tool use, files changed, tests, commits, retries, wasted tokens, and contribution score.
- `report` — summarize local runs, savings, spend, waste, and scores.
- `policy` — inspect or set the local mode, caps, and routing preferences.
- `help` — print CLI usage.

## Modes

- `off`: observe and record only. No trimming, no routing, and loose stop rules.
- `balanced`: default. Trim duplicate/oversized context, cap output, route simple work, and stop after 2 repeated tool calls.
- `max`: tight caps, cheapest viable routing, and stop after 8 steps or 2 repeated tool calls.

## Privacy

The CLI makes no network requests. It writes only to the local state directory. Raw prompts, context, provider responses, and credentials stay in the user's own app and are never stored by the skill. The workspace key from the old hosted gateway is not needed.

## When not to use

Do not gate trivial one-line questions, pure chat, or tasks where the user explicitly wants the most expensive model and no optimization. Do not use this skill to bypass a provider's own safety or rate limits.
