#!/usr/bin/env bash
# check-bundle.sh — fail when the committed Attache.omnifocusjs is stale against its sources.
# Rebuilds the bundle into a temp dir (build-attache.sh with ATTACHE_BUILD_DIR) and diffs it with
# the committed one. Exit 0: identical. Exit 1: stale (rebuild with `npm run build:plugin` in
# omnifocus-core/scripts and commit the bundle). Needs the same tooling as the build (node, tsc).
set -euo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMMITTED="${SCRIPTS_DIR}/build/Attache.omnifocusjs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [ ! -d "$COMMITTED" ]; then
  echo "check-bundle: no bundle at ${COMMITTED} — run: (cd plugins/attache/skills/omnifocus-core/scripts && npm run build:plugin)" >&2
  exit 1
fi

ATTACHE_BUILD_DIR="$TMP" bash "${SCRIPTS_DIR}/build-attache.sh" >"${TMP}/build.log" 2>&1 || {
  cat "${TMP}/build.log" >&2
  echo "check-bundle: the build itself failed" >&2
  exit 1
}

if diff -r "${TMP}/Attache.omnifocusjs" "$COMMITTED" >"${TMP}/diff.txt"; then
  echo "check-bundle: Attache.omnifocusjs is fresh"
else
  head -20 "${TMP}/diff.txt" >&2
  echo "check-bundle: STALE — the committed Attache.omnifocusjs does not match its sources." >&2
  echo "  Rebuild: (cd plugins/attache/skills/omnifocus-core/scripts && npm run build:plugin), then commit the bundle." >&2
  echo "  If only code changed, also bump the plug-in manifest version (OmniFocus reloads a plug-in only when it changes)." >&2
  exit 1
fi
