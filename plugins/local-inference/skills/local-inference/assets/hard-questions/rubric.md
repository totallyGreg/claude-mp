# Hard questions: scoring guide

Written 2026-12-06, before any model answered. 1 point per item, 17 in all (derivation 19). Never put this file in a prompt.

## Q1 task-sync hook (truth: commit 8f964d0)
a. Root cause: the name-search fallback runs plain `ofo search "$subject"` over the whole database; nothing filters results to "AI Agent"-tagged tasks (despite the header comment), so a uniquely named personal task matches.
b. Points to the right lines: the `ofo search` call and the `.count`-based `match_count == 1` check that completes `.tasks[0]`.
c. "Now and then": only when the ID mapping (strategy 1) has no match AND exactly one task in the whole DB matches the name — two or more matches are skipped, zero does nothing.
d. Fix: filter search results to tasks whose tags include "AI Agent" (jq select on .tags), then require exactly one; diff is minimal and syntactically plausible.
Bonus-free; deduct nothing for extra suggestions unless wrong.

## Q2 skillsmith idempotency (truth: commit 2f105cb)
a. --store-metrics (store_metrics_in_metadata) writes a metrics block into SKILL.md's frontmatter.
b. calculate_basic_metrics counts lines/tokens of the whole SKILL.md (count_lines on the file / estimate_tokens(content)), frontmatter included, so the next run sees a longer file and conciseness (→ overall) drops.
c. Settles: the stored block's size is roughly the same on each store, so after one store the length stops growing → stable 97.
d. Fix: measure body only (len(body.splitlines()), estimate_tokens(body)) or exclude the metrics block; stable score is then 98 (the pre-store value), since metadata is not guidance.

## Q3 memory (truth: computed)
a. A: 10×2×2×256×2 = 20,480 B/token; B: 16×2×4×256×2 = 65,536 B/token.
b. At 131,072: A 2.68 GB (2.5 GiB), B 8.59 GB (8 GiB).
c. Both: 35.2+2.68+16.7+8.59 ≈ 63.2 GB > 45 → no.
d. A alone 37.9 GB fits; B alone 25.3 GB fits.
e. Practice: they can't co-reside at full context (even weights alone 51.9 GB > 45), so alternating evicts and reloads (35 GB / 17 GB loads each switch); recommend batching deep work, a smaller/shared model for one role, or shorter context — any sound recommendation that follows from the numbers.

## Q4 parallel (truth: tiers.md derivation 11)
a. Prefill is serialized: each additional request waits for the previous prefills (TTFT steps ≈ +12–13 s each at x4 ≈ one 16K prefill per step).
b. Aggregate throughput doesn't rise (flat ~92–103 / ~30) → decode isn't effectively batched (or a new prefill pauses others' decode); concurrency only divides per-request speed.
c. Recommend one at a time on this machine (drop "at most 2"); a second short request is acceptable (2K row: aggregate flat, cost modest).
d. Confirming measurement: server logs showing prefill scheduling / batch behavior (e.g. late-join handoff, MTP batch size cap/parking), or a run with speculative decoding off to see if batching returns.
