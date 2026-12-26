#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")/.."
revision=e6ed1de32ee0c0bdb767a278e9b5c5999b84716e
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)'
if test -e .runtime; then
  test "$(cat .runtime/revision)" = "$revision" || exit 1
  exit 0
fi
stage=$(mktemp -d .runtime.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
(
  cd "$stage"
  git init -q
  git fetch -q --depth=1 https://github.com/clins1994/jobcan-agent.git "$revision"
  git checkout -q "$revision" -- LICENSE package.json package-lock.json packages/mcp
  rm -rf .git
  npm ci --ignore-scripts --no-fund --no-audit
  node node_modules/typescript/bin/tsc -p packages/mcp
  echo "$revision" > revision
)
mv "$stage" .runtime
