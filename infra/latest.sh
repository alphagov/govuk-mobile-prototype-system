#!/usr/bin/env bash
# Says whether a commit is still the latest on main, as `latest=true` or
# `latest=false`, so the Deploy workflow never puts an older one live over a
# newer one. Fails, saying neither, if it can't find out.
#
#   infra/latest.sh <remote> <commit>
set -euo pipefail

main="$(git ls-remote --exit-code "$1" refs/heads/main | cut -f1)"
if [[ "$main" == "$2" ]]; then
  echo "latest=true"
else
  echo "latest=false"
fi
