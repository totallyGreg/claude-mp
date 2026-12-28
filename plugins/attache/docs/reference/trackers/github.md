---
last_verified: 2026-12-28
sources:
  - type: plugin
    name: scripts/trk (GitHub adapter) and tests/test_trk.py
    scope: house
---

# GitHub backend (`github:owner/repo`)

Read this only when the repo's tracker is `github` (`trk detect`). The shared contract is in
[`../trackers.md`](../trackers.md).

## Adapter

| Status | Needs |
|---|---|
| working | `gh` authenticated (`gh auth status`) |

- `trk` calls `gh issue list|view|create|close` with `-R owner/repo`.
- `trk status` on a PR number still returns an item, with `"type":"pr"` (it falls back to `gh pr view`).
- A GitHub issue or PR URL is accepted as a ref and normalized to `github:owner/repo#N`.
- State: `OPEN` is `open`; `CLOSED` and `MERGED` are `closed`.

## Where templates live

- Issues: `.github/ISSUE_TEMPLATE/` holds Markdown templates or YAML issue forms (`*.yml`, whose `body`
  entries are the sections, `validations.required` marks the required ones) and an optional `config.yml`.
  Pull requests: `.github/PULL_REQUEST_TEMPLATE.md` (also at the root or in `docs/`, or several files in a
  `PULL_REQUEST_TEMPLATE/` directory).
- A repo without its own can inherit defaults from the owner's `.github` repository.
- Local checkout: `ls .github/ISSUE_TEMPLATE .github/PULL_REQUEST_TEMPLATE* 2>/dev/null`.
- No checkout: `gh api repos/<owner>/<repo>/contents/.github/ISSUE_TEMPLATE` lists them; read one with
  `gh api repos/<owner>/<repo>/contents/<path> -H "Accept: application/vnd.github.raw"`. Reads only.
- Creating: `gh issue create --template <name>` applies a Markdown template by name; with a filled body,
  pass it as `--body`. A YAML form has no CLI path: fill the same fields into a Markdown body. Check
  `gh issue create --help` and `gh pr create --help` for the installed flags.
