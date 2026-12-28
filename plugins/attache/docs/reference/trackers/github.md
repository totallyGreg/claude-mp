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
