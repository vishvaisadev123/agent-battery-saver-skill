#!/usr/bin/env sh
set -eu

REPO="vishvaisadev123/agent-battery-saver-skill"
ASSET="agent-battery-saver-skill.tar.gz"
URL="https://github.com/${REPO}/releases/latest/download/${ASSET}"
DEST="${PROMPT_ROUTER_SKILLS_DIR:-${OPENCODE_SKILLS_DIR:-$HOME/.config/opencode/skills}}"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

printf 'Downloading Prompt Router skill...\n'
curl -fsSL "$URL" -o "$TMP/skill.tar.gz"
tar -xzf "$TMP/skill.tar.gz" -C "$TMP"

if [ ! -d "$TMP/agent-battery-saver" ]; then
  echo "Download did not contain agent-battery-saver/" >&2
  exit 1
fi

mkdir -p "$DEST"
rm -rf "$DEST/agent-battery-saver"
mv "$TMP/agent-battery-saver" "$DEST/agent-battery-saver"

printf 'Installed to %s/agent-battery-saver\n' "$DEST"
printf 'Works with any AI agent. Paste this into your agent prompt: Use Prompt Router (agent-battery-saver) before any model call: run route, report the estimate, use the gate forward payload, then finish with verified evidence. Never upload prompts, context, responses, or credentials.\n'
