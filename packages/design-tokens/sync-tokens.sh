#!/usr/bin/env bash
# Copies the canonical tokens into each app. Edit apps/patient/src/theme/tokens.ts first, then
# this script keeps the canonical copy in sync (the app file is the superset: it adds Theme type,
# soft tone colours and status icons). Phase 2 (doctor app) copies the same file.
set -euo pipefail
cd "$(dirname "$0")/../.."
cp apps/patient/src/theme/tokens.ts packages/design-tokens/index.ts
for app in apps/*/; do
  [ -f "$app/src/theme/tokens.ts" ] && cp packages/design-tokens/index.ts "$app/src/theme/tokens.ts"
done
echo "tokens synced"
