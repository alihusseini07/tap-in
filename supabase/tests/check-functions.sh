#!/bin/sh
# Type-checks every Edge Function with that function's deno.json (#42): the
# edge runtime strips types without checking them. Needs Deno 2.1.4, the
# runtime's own (see the edge-functions job in .github/workflows/ci.yml).
# --no-lock: writes no deno.lock, so the imports resolve as on deploy.
# Run by `npm run typecheck:functions` (CI) and CLAUDE.md's Docker form.
set -e
cd "$(dirname "$0")/../.."
for f in supabase/functions/*/index.ts; do
  deno check --no-lock --config "$(dirname "$f")/deno.json" "$f"
done
