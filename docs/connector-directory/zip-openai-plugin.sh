#!/bin/sh
# Packs openai-plugin/ the way the OpenAI portal wants it: one overload/ folder
# with the manifest and the MCP file in both the plain and the Codex place.
# Usage: sh docs/connector-directory/zip-openai-plugin.sh <output folder>
set -eu
[ $# -eq 1 ] && [ -d "$1" ] || { echo "Give an output folder that exists." >&2; exit 1; }
out=$(cd "$1" && pwd)
src=$(cd "$(dirname "$0")/openai-plugin" && pwd)
version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$src/plugin.json")
[ -n "$version" ] || { echo "No version in plugin.json." >&2; exit 1; }
zip="$out/overload-plugin-$version.zip"
[ ! -e "$zip" ] || { echo "$zip is already there." >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/overload/.codex-plugin"
cp -R "$src/plugin.json" "$src/mcp.json" "$src/skills" "$src/assets" "$tmp/overload/"
cp "$src/plugin.json" "$tmp/overload/.codex-plugin/plugin.json"
cp "$src/mcp.json" "$tmp/overload/.mcp.json"
(cd "$tmp" && zip -qrX "$zip" overload -x '*.DS_Store')
echo "$zip"
