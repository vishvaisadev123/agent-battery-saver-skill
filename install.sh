#!/usr/bin/env sh
set -eu

REPO="vishvaisadev123/agent-battery-saver-skill"
ASSET="agent-battery-saver-skill.tar.gz"
URL="https://github.com/${REPO}/releases/latest/download/${ASSET}"
DEST="${OPENCODE_SKILLS_DIR:-$HOME/.config/opencode/skills}"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

printf 'Downloading Agent Battery Saver skill...\n'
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
printf 'Ask OpenCode: Use agent-battery-saver to route and gate this task before calling the model.\n'
