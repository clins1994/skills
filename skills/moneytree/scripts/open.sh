#!/bin/sh
# Only the operation and a non-sensitive local alias may cross this boundary.
set -eu
case "${1-}" in
  balances|worth|spending|search|edit|budgets|create|update|delete) ;;
  *) exit 2 ;;
esac
profile=${2-default}
case "$profile" in ''|*[!a-z0-9_-]*) exit 2 ;; esac
[ "$#" -le 2 ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || exit 2
cd "$(dirname "$0")"
exec x-terminal-emulator -e sh -c '
  ulimit -c 0
  node "$1" "$2" "$3"
  printf "\nPress Enter to close."
  read -r answer
' moneytree "$PWD/moneytree.ts" "$1" "$profile"
