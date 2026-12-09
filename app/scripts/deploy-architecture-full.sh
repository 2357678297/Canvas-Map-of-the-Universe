#!/usr/bin/env bash
# Architecture full deployment wrapper.
# This checked wrapper delegates the actual replacement to the project wrapper,
# while handling absent source targets transactionally and preserving rollback.
set -euo pipefail

ROOT="/www/wwwroot/walangx.cn"
BASE_WRAPPER="/usr/local/sbin/walangx-deploy.sh"
RELEASE_ID="${1:?release id required}"
REPORT_ID="${2:?release report id required}"
PATCH="${3:?patch path required}"
ADD_LIST="${4:?absent-target list required}"

[ "$ROOT" = "/www/wwwroot/walangx.cn" ]
[ -x "$BASE_WRAPPER" ]
[ -f "$PATCH" ]
[ -f "$ADD_LIST" ]

validate_rel() {
  local rel="$1"
  case "$rel" in
    ""|/*|../*|*/../*|server/data|server/data/*|dist|dist/*|.git|.git/*)
      printf 'invalid architecture target: %s\n' "$rel" >&2
      return 1
      ;;
  esac
  [[ "$rel" != *$'\r'* ]] || return 1
  [[ "$rel" != *'..'* ]] || return 1
}

created=()
cleanup_failure() {
  local code=$?
  if [ "$code" -ne 0 ]; then
    set +e
    pm2 stop walangx-server >/dev/null 2>&1 || true
    for rel in "${created[@]}"; do
      rm -f -- "$ROOT/$rel"
    done
    pm2 start walangx-server >/dev/null 2>&1 || pm2 restart walangx-server --update-env >/dev/null 2>&1 || true
  fi
  exit "$code"
}
trap cleanup_failure EXIT

while IFS= read -r rel; do
  [ -n "$rel" ] || continue
  validate_rel "$rel"
  if [ -e "$ROOT/$rel" ]; then
    printf 'architecture target unexpectedly exists: %s\n' "$rel" >&2
    exit 1
  fi
  mkdir -p -- "$ROOT/$(dirname "$rel")"
  install -m 0644 /dev/null "$ROOT/$rel"
  created+=("$rel")
done < "$ADD_LIST"

printf 'architecture-wrapper: release=%s report=%s absent_placeholders=%s\n' "$RELEASE_ID" "$REPORT_ID" "${#created[@]}"
"$BASE_WRAPPER" "$RELEASE_ID" "$REPORT_ID" "$PATCH"

trap - EXIT
printf 'architecture-wrapper: success release=%s replacements=%s\n' "$RELEASE_ID" "${#created[@]}"
