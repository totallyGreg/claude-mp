#!/usr/bin/env bash
# check-bundle.sh — fail when the committed Attache.omnifocusjs is stale against its sources.
# Rebuilds the bundle into a temp dir (build-attache.sh with ATTACHE_BUILD_DIR) and diffs it with
# the committed one. Exit 0: identical. Exit 1: stale (rebuild with `npm run build:plugin` in
# omnifocus-core/scripts and commit the bundle). Needs the same tooling as the build (node, tsc).
# Then, when the bundle's code differs from the base ref's copy, manifest.json's version must differ
# too (OmniFocus reloads a plug-in only when the version changes). Base: $CHECK_BUNDLE_BASE, default
# origin/main (a missing ref skips this check with a warning; set HEAD for a strict per-commit check).
# CHECK_BUNDLE_STAGED=1 compares the staged (index) bundle instead of the working tree (pre-commit hook).
# Test hooks: CHECK_BUNDLE_DIR (bundle path), CHECK_BUNDLE_VERSION_ONLY=1 (skip the rebuild check).
set -euo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMMITTED="${CHECK_BUNDLE_DIR:-${SCRIPTS_DIR}/build/Attache.omnifocusjs}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [ ! -d "$COMMITTED" ]; then
  echo "check-bundle: no bundle at ${COMMITTED} — run: (cd plugins/attache/skills/omnifocus-core/scripts && npm run build:plugin)" >&2
  exit 1
fi

if [ "${CHECK_BUNDLE_VERSION_ONLY:-}" != 1 ]; then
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
fi

# --- version bump: code changed vs the base ref => manifest version must change ---
BASE="${CHECK_BUNDLE_BASE:-origin/main}"
# Resolve paths physically, not via `rev-parse --show-prefix`: inside a git hook GIT_DIR is set and
# the prefix comes back empty, which would silently skip the check.
COMMITTED="$(cd "$COMMITTED" && pwd -P)"
REPO="$(cd "$COMMITTED" && env -u GIT_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE git rev-parse --show-toplevel)"
REPO="$(cd "$REPO" && pwd -P)"
REL="${COMMITTED#"$REPO"/}"
if ! git -C "$REPO" cat-file -e "${BASE}:${REL}/manifest.json" 2>/dev/null; then
  echo "check-bundle: skipping the version-bump check — no ${REL}/manifest.json at ${BASE} (set CHECK_BUNDLE_BASE)." >&2
  exit 0
fi
if [ "${CHECK_BUNDLE_STAGED:-}" = 1 ]; then
  mkdir -p "${TMP}/staged"
  git -C "$REPO" archive "$(git -C "$REPO" write-tree)" "$REL" | tar -x -C "${TMP}/staged"
  COMMITTED="${TMP}/staged/${REL}"
fi
mkdir -p "${TMP}/base"
git -C "$REPO" archive "${BASE}" "$REL" | tar -x -C "${TMP}/base"
BASE_BUNDLE="${TMP}/base/${REL}"
strip_version() { grep -v '^[[:space:]]*"version":' "$1/manifest.json"; }
version_of() { sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$1/manifest.json" | head -1; }
if diff -r -x manifest.json "$BASE_BUNDLE" "$COMMITTED" >/dev/null \
   && diff <(strip_version "$BASE_BUNDLE") <(strip_version "$COMMITTED") >/dev/null; then
  echo "check-bundle: bundle code unchanged since ${BASE}"
elif [ "$(version_of "$BASE_BUNDLE")" = "$(version_of "$COMMITTED")" ]; then
  echo "check-bundle: the bundle's code changed since ${BASE} but the manifest version did not." >&2
  echo "  Raise the version in ${REL}/manifest.json (and assets/Attache.omnifocusjs/manifest.json) above $(version_of "$COMMITTED"), then rebuild." >&2
  exit 1
else
  echo "check-bundle: bundle code changed and manifest version moved $(version_of "$BASE_BUNDLE") -> $(version_of "$COMMITTED")"
fi
