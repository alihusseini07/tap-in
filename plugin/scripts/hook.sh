#!/bin/sh
# Runs scripts/hook.mjs for one hook event. $1 is the event name.
#
# If Node is missing, tell the host once (at SessionStart) and step aside:
# exit 0 so the session carries on normally without Tap In.
if ! command -v node >/dev/null 2>&1; then
  cat >/dev/null
  if [ "$1" = "SessionStart" ]; then
    printf '%s\n' '{"systemMessage":"Tap In needs Node.js to share this session. Install it from https://nodejs.org (or: brew install node), then restart Claude Code. Your session works normally without it."}'
  fi
  exit 0
fi
exec node "$(dirname "$0")/hook.mjs" "$@"
