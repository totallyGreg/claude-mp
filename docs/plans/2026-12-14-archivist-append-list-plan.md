# Plan: archivist `vault-write append-list` for one-line agent captures

Source: archivist design (daily-props-apply), 2026-12-14; reconciled by the architect with the terminal-guru write-safety review and the chronicle view, same day. OmniFocus: omnifocus:///task/nVAyvHy3FY-. Status: design, not built. No vault or code was changed by this reconciliation.

Requirement (user): "There should be a known good path for vault edits. We want the links to automatically update, this only happens when edits are made using obsidian. If I am wrong we should follow the data."

Base for all work: `origin/main` (archivist 2.8.1). The local checkout `feature/apply-tiers` is archivist 2.7.1 and lacks `hooks/write_rules.py`, `move-batch` and `docs/reference/agent-contracts.md`. The terminal-guru report read the stale checkout, so its claim that `write_rules.py` and `WRITE_WORDS` do not exist is wrong for main (`origin/main:plugins/archivist/hooks/write_rules.py:61` defines WRITE_WORDS). Line numbers below for `bin/vault-write` are from terminal-guru's read of 2.7.1; on main the same code sits at `os.replace` :1214, `snapshot` :708, `move-batch` parser :1256. Re-locate before editing. Cut the build branch from `origin/main`.

Evidence legend: VERIFIED = observed in a tool run or in code read for this plan (source cited). TO TEST = a claim to prove in the Obsidian Sandbox Vault (`obsidian vaults` lists "Obsidian Sandbox"; never the Notes vault).

======================================================================
A. One path per kind of change
======================================================================

What the data says about "links only update through Obsidian":
- VERIFIED: the Notes vault has `alwaysUpdateLinks: true` (`.obsidian/app.json`), and `obsidian help` lists `move` and `rename` ("Move or rename a file"). The guard asks before either (`obsidian_guard.py:67-68`, and `links_auto_update` :245 asks louder when the setting is off).
- VERIFIED: the user is partly right. Obsidian's rename is the only path that also updates what the app tracks itself: embeds, markdown-style links, links in frontmatter, heading and block subpaths, Canvas and Base references. This is what the Sandbox test T1 will prove.
- VERIFIED (code): the user is not fully right. `vault-write move-batch` (2.8.x, `cmd_move_batch`) renames files with `os.rename` and rewrites wikilink text itself (`plan_links`; reports `links_skipped_outside_zone` and `links_skipped_ambiguous`), with no Obsidian involved. So a non-Obsidian path for links exists; what is unknown is whether it matches Obsidian's coverage. T2 compares them on the same fixture. Follow the result: if move-batch misses link forms Obsidian covers, restrict it or retire it.
- VERIFIED: the `obsidian` CLI has NO verb to rename a property across notes (`obsidian help` shows only `properties`, `property:read`, `property:set`, `property:remove`; `commands` lists no property-rename command). It also has no list-item append (`property:set type=list` replaces the whole list). The CLI does have `eval` (run JavaScript in the app) and `command id=`, so an Obsidian-performed rename via `app.fileManager.processFrontMatter` is possible but unproven (T5).

Metadata caveat for every non-Obsidian write: Obsidian's metadata cache, Bases and links pick up a changed file through its file watcher, not instantly. TO TEST (T8): `base:query` and `property:read` right after a vault-write change return the new value within N seconds. Until T8 passes, the "verify" step of each write must poll, not assume.

| # | Kind of change | The one path | Obsidian must perform it? | Why this path | Undo | Status | Test |
|---|---|---|---|---|---|---|---|
| 1 | Rename or move one note | `obsidian move` / `obsidian rename` (hook asks; contract row "Move or rename one note") | Yes for links: Obsidian rewrites inbound links as it renames. VERIFIED that the setting is on and the verbs exist. TO TEST that coverage is complete. | The only path where the app itself keeps links, embeds and subpaths consistent. | Move it back with `obsidian move` (not a byte restore; chronicle view, point 3). Links follow the move back. TO TEST that a round trip restores all link text. | Path VERIFIED; link coverage and round trip TO TEST | T1 |
| 2 | Move or rename many notes | Per-note `obsidian move` loop is the baseline. `vault-write move-batch` stays only if T2 shows it rewrites the same links as Obsidian. | Baseline yes. move-batch no (it rewrites text itself; VERIFIED in code). | One confirmation per batch is useful, but the link result must equal Obsidian's. | move-batch prints a `git checkout` restore (VERIFIED in code); per-note loop: move each back. | TO TEST | T2 |
| 3 | Rename a property across notes | No CLI verb exists (VERIFIED). Recommended: a `vault-write` per-note key rename built on the byte-splice machinery of section C (not built; blocked until then). Candidate to compare: `obsidian eval` with `processFrontMatter` (T5). | Not for links (a key rename changes no links). Obsidian is needed only to refresh its property registry (`.obsidian/types.json`) and the Bases/fileClass that name the key; those are separate structural edits (row 6). | A key rename must change one line per note and nothing else; library round trips re-indent untouched lists (VERIFIED by terminal-guru for yq and ruamel). | Batch undo point (section C, `vault-write restore <id>`). | TO TEST | T5, T6 |
| 4 | Set one property on one note | `obsidian property:set` (contract: operational fields `status`, `target`, `change`, one note) | Yes; Obsidian writes the file, so its cache is current at once (expected; TO TEST). | Fits the contract and needs no new verb. | `property:set` the old value; no byte-level restore from `vault-write` because Obsidian wrote it. | Path VERIFIED (contract); byte fidelity of other keys TO TEST | T3 |
| 5 | Append one line to a list property (today's note) | `vault-write append-list --note today --field frictions\|wins` (section C) | No. Obsidian picks the change up from disk (T8). | CLI has no list-item verb and `property:set` replaces the list (VERIFIED). | `vault-write restore <id>` (hidden ref plus ledger), compare-and-swap. | TO TEST (not built) | T7, T8, T9 |
| 6 | Edit a template, Base or fileClass in `900 📐Templates` | `vault-write apply --role architect --base <hash>` (never Edit) | No for the write. Then verify through Obsidian (`template:read ... resolve`, `base:query`, `dev:errors`). | Hash check, Linter, snapshot and ledger. Edit has none (VERIFIED: `vault_file_guard.py` allows architect Edit in zones with no decision on 2.7.1 and on main; this is how four templates were edited with no recorded restore point). | `vault-write restore <id>` once built; today the printed `git checkout` line. | Path VERIFIED (code); Linter/lint behavior on `.base` and templates TO TEST | T10 |
| 7 | Edit the body of one note | `vault-write apply --base <hash>` (`--section` for one heading) | No. Links typed into the body need no Obsidian pass (Obsidian indexes them on change). | Same safety stack; the agent supplies whole text, so the "invisible change" check (section C) is needed. | `vault-write restore`. | Path VERIFIED (code); invisible-change refusal TO TEST | T4, T10 |
| 8 | Batch edit across notes | Sequential `vault-write apply` calls sharing one `--batch <id>` label; restore by batch. A manifest verb only if the loop proves too slow. Blocked if the label is not built. | No. | One undo point per batch (chronicle view); no new write primitive. | `vault-write restore <batch-id>` (compare-and-swap per file). | TO TEST (not built) | T11 |
| 9 | Create a note from a template | `obsidian create name= path= template=` or `templater:create-from-template` (Obsidian runs Templater) | Yes. Templater and core templates execute only inside the app. | Template syntax resolves correctly only in Obsidian. Never `overwrite` (guard denies it). | A new file has no pre-image; undo is `obsidian delete` (asks, goes to trash). | TO TEST | T12 |

Dual sync (user, 2026-12-14): the Notes vault syncs both ways between the two Macs, through iCloud (folder) AND Obsidian Git (auto-pull on both). Two channels means two conflict sources: iCloud " 2" copies, and git pulls/merges that rewrite files or leave conflict markers under an in-flight write. Neither channel can be locked from vault-write. Effect on every row that writes from vault-write or Obsidian:

| Rows | Extra refusal (stop and report) | Extra undo caveat |
|---|---|---|
| 1, 2 (moves) | Refuse while a git merge/rebase/pull is in progress or `.git/index.lock` exists; a move during a pull can collide with the incoming rename on the other Mac | A move-back restores the path locally, but if the other Mac already pulled the old move, both channels must settle first; check `git status` clean and no " 2" copies before moving back |
| 3, 8 (batch) | Same git-state refusal; also refuse if any target has conflict markers or a " 2" sibling; one batch must not span a pull | A restore compares current hash to the recorded post-image; a pull or iCloud sync in between makes it refuse (correct), and the user decides |
| 4, 5, 6, 7 (single-note writes) | Same git-state check, conflict-marker check on the target, " 2" sibling, dataless file, recent mtime | Hidden-ref undo points are local and not pushed (chronicle); the other Mac's copy is restored only by its own sync of the restored file, which then races Obsidian Git: report that the restore is local until both channels settle |
| 9 (create from template) | Refuse if the target name already exists or a " 2" sibling of the name exists; a pull may add the same note from the other Mac | Delete goes to Obsidian trash; the deletion then syncs through both channels |

TO TEST in T15 (added to section D): behavior with a real second writer, simulated in the Sandbox with a second clone pulling and pushing while vault-write runs, and with a staged " 2" copy.

Row count: 9 (the 8 asked for, plus move-many split from move-one). Status: 0 rows verified end to end; in 6 of 9 the choice of path rests on VERIFIED evidence (rows 1, 4, 6, 7 on contract/code, row 3 on the CLI help for the missing verb, row 2 on code); all 9 have at least one TO TEST claim, listed in section D.

======================================================================
B. Rule for agents, and the architect's Edit
======================================================================

Rule (to be added to `agent-contracts.md` and to the architect, curator and Attache agent prompts):
1. Each kind of change has one path (table A). Use only that path.
2. If the path is blocked (refusal, guard denial, missing verb, drift, iCloud copy, dataless file, Obsidian not running), STOP and report to the requester: the path, the error, the proposed fix. Never fall back to Edit, Write, a shell redirect, `sed -i`, an interpreter script, or another vault verb for the same change.
3. A missing verb is a build request, not a license to improvise. Row 3 and row 8 are blocked until their verbs exist.
4. Guard denials already say "stop on the first denial"; this makes the same rule cover vault-write refusals.

Architect Edit/Write in `vault_file_guard.py` (lines 36-38 on 2.7.1, the `ARCHITECT` branch on main):
- Options: (a) take a snapshot in the hook, then allow; (b) deny with "use `vault-write apply --role architect`".
- Recommendation: (b), deny. Reasons: a snapshot alone gives a restore point but not the base-hash check, Linter, invisible-change refusal, ledger entry or the CAS/lock path, so two write paths would remain and "one known-good path" would not hold; terminal-guru's own diagnosis is that the agent reads through a tool that normalises whitespace (the NBSP incident), and Edit's replace on that text repeats the error; a snapshot taken inside a hook adds another snapshot writer racing Obsidian Git. Cost of (b): the architect cannot make quick edits; accepted, because `apply --from -` handles new files and edits.
- The denial text names the replacement: "Archivist policy: architect writes go through `vault-write apply --role architect --base <hash>` (zones, drift, lint, undo point)." Keep the existing outside-zone denial.
- Keep Read and Grep unchanged. Write of a NEW template file also goes through `apply` (it supports `created: true`). Update `tests/test_vault_file_guard.py`.
- Also fix the contract row "Structural" so it says architect writes use `vault-write apply --role architect` and that Edit/Write are denied.

======================================================================
C. Revised append-list design
======================================================================

Goal unchanged: let agents append one line to a list property (frictions, wins) on today's daily note without a curator or architect spawn per entry.

1. Verb. `vault-write append-list --note today --field frictions|wins --text "<tool>: <what happened>" [--base <full-hash>] [--dry-run]` in `plugins/archivist/bin/vault-write`.
   - `--note` accepts only `today`; vault-write resolves the path through the same `daily_notes.today` logic as `vault-write config` (journals source). Anything else is a refusal. Result: the permission rule can be a plain prefix `Bash(vault-write append-list --note today:*)` and the guard needs no new logic (terminal-guru, section 5).
   - The field allowlist is `frictions`, `wins`; anything else is refused with layer and unblock hint. Text is one line (a newline is a refusal).
   - Exit codes follow apply: 0 written, 2 refused (drift, zone, field, preflight), 3 lint.
   - `--dry-run` prints a unified diff and the full hash and takes no undo point.

2. Edit mechanics (no YAML round trip).
   - Insert one line into the original bytes. Never load and re-dump frontmatter: yq and ruamel both re-indent untouched lists (VERIFIED by terminal-guru).
   - Frontmatter is line 0 `---` to the next `---`; refuse if absent or if it contains `<%` (Templater). Split on `\n` bytes, never `splitlines()`.
   - Find `^frictions:(\s|$)` at column 0; refuse on more than one. Block list: insert after the last item with that item's leading whitespace. Empty value: add one item line after the key. `frictions: []`: replace that line with `frictions:` plus the item. Non-empty flow list or scalar: refuse ("convert by hand"). Key missing: insert key plus item before the closing `---`. No sibling list to copy indent from: use `  - `.
   - Item text is `json.dumps(text, ensure_ascii=False)` (valid YAML double-quoted scalar; keeps NBSP and emoji literal; passes vault-write's own frontmatter lint).
   - Byte guarantee by construction, asserted in code: `new == before[:i] + inserted + before[i:]` (or one replaced line).
   - Idempotence: compare the trimmed text with the PARSED existing items (not raw lines). Skip the append when equal.
   - Verify after: when `yq` is on PATH, parsed frontmatter (minus `date modified`) must equal before plus `[item]`; otherwise the byte assertion alone.
   - Do not use `obsidian property:set type=list` for this (replaces the whole list; no list-item verb in the CLI help; VERIFIED).

3. Concurrency and write safety.
   - Per-note `fcntl.flock` on a lock file OUTSIDE the vault (`~/.local/state/archivist/locks/<sha256(rel)>.lock`), retry up to about 5 s, then exit 2 "busy". No lock file in the vault (iCloud would sync it).
   - Preflight refusals: dataless file (`st_flags & 0x40000000`), a sibling `"<stem> <digit>+.md"` iCloud copy (report it, never write it, never merge), mtime under 3 s ago (note being edited or Linter about to save), no frontmatter, Templater syntax.
   - CAS on the FULL hash (not the stable hash, which treats NBSP at line ends as unchanged): read, hash h0, build, re-read and re-hash immediately before the rename; mismatch is a drift refusal and the caller retries once. A caller `--base`, if given, must equal h0.
   - Write: `tempfile.mkstemp` in the same folder (dot prefix), write, `fsync`, restore birthtime with `os.utime(tmp, (old.st_atime, old.st_birthtime))` before `os.replace`, then `os.utime(path, None)`, copy wanted xattrs, `fsync` the directory. Terminal-guru VERIFIED that the current rename resets birthtime and drops xattrs, which changes `file.ctime` in Obsidian, Dataview and Bases.
   - If the post-write read-back differs, raise a distinct error that still prints the restore command and writes a ledger entry; do not report "refused" for a file that was replaced.
   - Retry `snapshot`/undo-point git work on `.git/index.lock` 3 x 500 ms (Obsidian Git races).
   - Git channel preflight (Obsidian Git auto-pulls on both Macs). Refuse with exit 2 and a "retry later" hint when: `.git/MERGE_HEAD`, `.git/rebase-merge`, `.git/rebase-apply`, `.git/CHERRY_PICK_HEAD` exists, or `.git/index.lock` exists (a pull or commit is running); the target has an unmerged status (`git status --porcelain` shows `UU`, `AA`, `DU` and similar); or the target contains conflict markers (`<<<<<<<`, `=======`, `>>>>>>>` at line start). Re-check the same state immediately before the rename, next to the CAS re-hash, because a pull can start during the build. A pull that replaces the file between the re-hash and the rename cannot be excluded; the read-back check plus the ledger post-image hash make it detectable, and `restore` refuses safely afterwards.
   - Cross-Mac collisions cannot be locked on either channel (iCloud has no primitive; git only reconciles after the fact). Detect with the " 2" check and the git-state checks above, or pick one primary sync channel and one named host for agent appends (open question 2).

4. Undo model (chronicle). Obsidian Git's periodic commits are HISTORY and agents never commit to the branch. vault-write owns UNDO POINTS:
   - Before a write, store the pre-image without touching HEAD or the index: `git hash-object -w` (one file) or `git commit-tree` on a built tree for a batch, then `git update-ref refs/vault-write/undo/<id>`. Prune after N days.
   - Ledger entry: id, paths, pre-image and post-image hashes, the brief or task that asked for it (provenance).
   - `vault-write restore <id>`: refuse unless each file's current hash still equals the recorded post-image (show the diff); write the pre-image back through the same safe write path.
   - This replaces the `snapshot ... before write` branch commits for append-list, and later for apply, force and move-batch (those rows keep their printed `git checkout` line until the migration). Renames are the exception: undo by moving back through Obsidian.

5. Contract change in `plugins/archivist/docs/reference/agent-contracts.md` (exists on `origin/main`; add it there, not in the plugin cache copy): keep "Operational fields" (`status`, `target`, `change` via `property:set`) and add "Append-only operational lists: `frictions`, `wins`. Attache may append one item to one list on the daily note for today via `vault-write append-list`. It may not replace, remove or reorder items." Add the section-B rule and the table A to the contract as the canonical path list.

6. Guard changes. `hooks/write_rules.py` and `WRITE_WORDS` exist on main, so the original item stands, with a smaller scope: confirm `vault-write append-list` is not matched by the WRITE_WORDS "mention" rule (:282, :296) and add tests. Add the README permission rule. In `vault_file_guard.py` apply section B (deny architect Edit/Write with a pointer to `apply`). Two guard false positives found by terminal-guru stay separate tickets (path substring match in interpreter heredocs, cwd-in-vault denial); do not bundle them here.

7. Files that would change (on a branch cut from `origin/main`):
   - `bin/vault-write`: `append-list`, preflight and flock, safe-write helper (fixes below), `restore`, ledger fields
   - `hooks/vault_file_guard.py`, `tests/test_vault_file_guard.py`: architect Edit/Write deny
   - `hooks/write_rules.py`, `tests/test_obsidian_guard.py`: append-list allowed/denied cases
   - `docs/reference/agent-contracts.md`: table A, rule B, append-only lists
   - `skills/vault-curator/references/cli-patterns.md`: document the verb
   - `tests/test_vault_write.py`: append, idempotence, drift, conflict copy, untouched keys, byte-prefix/suffix, birthtime kept
   - `README.md`: permission rule (Suggested permission rules block)
   - `plugin.json` and affected `SKILL.md` versions bumped in the first commit (repo rule); run skillsmith eval for any skill touched and record only a score from a real run.

======================================================================
D. Sandbox Vault test plan, then build order
======================================================================

All tests run in "Obsidian Sandbox" with a scratch `ARCHIVIST_LOCAL_MD` (zones limited to sandbox folders; never the user's `~/.config/archivist/local.md`), against a fixture vault that has a git repo, Linter on, `alwaysUpdateLinks` on, and notes containing every link form (wikilink, aliased, heading and block subpath, embed `![[x]]`, markdown `[x](x.md)`, frontmatter link, a `.base` and a canvas that reference the note) plus NBSP, comments, flow lists, mixed list indents, a Templater template. The sandbox run needs the user's approval before it is scheduled (outside Notes, so no Notes write). Order:

| Test | Proves | Pass condition |
|---|---|---|
| T1 | Row 1 | `obsidian move`/`rename` of a fixture note updates every link form; move back restores link text byte for byte |
| T2 | Row 2 | Same fixture through `vault-write move-batch --dry-run`, then real, then compare to T1 file by file; record which forms move-batch misses. Decide keep, restrict or retire |
| T3 | Row 4 | `obsidian property:set` on one key: diff shows only that key changed, or record what else Obsidian rewrites (indent, order, `date modified`) |
| T4 | Row 7 | `apply --base` with a body that changes NBSP to space is refused by the invisible-change check (after it is built); a faithful edit passes |
| T5 | Row 3 | `obsidian eval` with `app.fileManager.processFrontMatter` renaming one key: diff of untouched keys and indent, plus whether the guard even permits `eval`. Compare with the byte-splice rename |
| T6 | Row 3 | Key rename via the vault-write verb on 20 fixture notes: one line changes per note, rest byte-identical; Base and Properties view see the new key |
| T7 | Row 5 | append-list: list grows by one, order kept, other keys byte-identical; idempotent on repeat; refused field, `--note` other than `today`, newline text, flow list, duplicate key, Templater frontmatter |
| T8 | Row 5, all vault-write rows | Obsidian sees the change: `property:read` and `base:query` return the new value after a vault-write change, with measured delay; also while the note is open in the editor (no clobber on next autosave) |
| T9 | Row 5 | Concurrency: stat, change via obsidian, apply with old base (drift); two parallel appends (one wins, one retries and both end present); " 2" sibling (refused, names the copy); dataless file (refused); mtime under 3 s (refused); birthtime and xattrs unchanged after write; `index.lock` retry |
| T10 | Rows 6, 7 | `apply --role architect` on a template, a `.base` and a fileClass note: Linter ran, `template:read ... resolve` and `dev:errors` clean, `base:query` returns expected paths; architect Edit is denied with the pointer text |
| T11 | Row 8 | Ten `apply` calls under one `--batch` id, then `restore <id>`: all restored; modify one file in between, restore refuses and shows the diff |
| T12 | Row 9 | `obsidian create ... template=` and `templater:create-from-template` produce the expected note; `overwrite` is denied; undo through `obsidian delete` goes to the trash and the note is recoverable |
| T13 | Guard | `vault-write append-list --note today` runs with no prompt; `obsidian property:set` on the same field still behaves as in row 4; Edit/Write by non-architect still ask |
| T15 | Dual sync | Second clone of the Sandbox repo pulls and pushes during a vault-write run: append-list and apply refuse on merge-in-progress, `index.lock`, unmerged status and conflict markers; a staged " 2" copy is refused and named; a pull landing between re-hash and rename is detected by the read-back and ledger hash; `restore` refuses after a pull changed the file |
| T14 | Cleanup | Sandbox git status clean after the printed restore commands |

Build order (each step ships with its tests; later steps do not start until the earlier ones pass):
1. Branch from `origin/main`; first commit bumps versions.
2. FIRST fix, before anything else, as its own commit with a test: preserve the creation time. Today `os.replace` gives every written note a new birthtime, so Bases and Dataview (`file.ctime`) treat each written note as new (terminal-guru: tested). Fix: `os.utime(tmp, (old.st_atime, old.st_birthtime))` before `os.replace`, then `os.utime(path, None)`. Test: birthtime unchanged after `apply`.
3. Then the rest of the safe-write helper used by `apply`, `force` and `move-batch`: git-state and conflict-marker preflight, unique temp name, `fsync`, birthtime and xattr preservation, directory `fsync`, flock outside the vault, re-hash CAS immediately before rename, full-hash CAS where the caller wants proof, distinct post-write-verify error that includes the restore line, bounded `index.lock` retry, preflight refusals (dataless, " 2" sibling, recent mtime), invisible-change refusal for `apply`/`force` (NBSP, NFC/NFD, CRLF, trailing whitespace, curly quotes).
4. Hidden-ref undo points, ledger fields and `vault-write restore <id>`; migrate `apply` off branch snapshot commits (this also closes task cL5cGwfdHQV and unblocks jq1I9mCYfYu).
5. Run T3, T4, T8, T9 (existing verbs plus helper) T14 and T15 in the Sandbox.
6. `vault_file_guard.py`: deny architect Edit/Write; contract rule B and table A. Run T10, T13.
7. `append-list`; run T7, T9, T13; then docs, README permission rule.
8. Decide row 2 from T1/T2 (keep, restrict or retire `move-batch`); decide row 3 from T5/T6 and build the key-rename verb only if wanted; row 8 batch label and T11; row 9 T12 needs no code.
9. Curator follow-ups after merge: run collection health on the daily notes, schema drift on Daily, backfill nothing automatically.

======================================================================
E. Open questions for the user (max 3)
======================================================================
1. Approve a Sandbox run of T1 to T15? It touches only the Obsidian Sandbox vault and a scratch config; no Notes write.
2. The Notes vault syncs through both iCloud and Obsidian Git auto-pull on both Macs. Should one channel be primary? Trade-off: git primary (iCloud excluded or read-only for `.git`-tracked content) gives merge-based, reviewable, undoable reconciliation but needs the folder out of iCloud or a bare-clone layout, and loses iCloud's mobile access; iCloud primary (Obsidian Git commits only, no pull) removes the git-rewrites-under-write race and keeps mobile, but leaves " 2" copies as the only conflict form and loses git-based merges; both (today) gives the most reach and the most conflict sources. Also: pin agent appends to one named host, or detect and report?
3. For architect Edit/Write in its zones: approve deny-with-pointer to `vault-write apply` (recommended) instead of allow-with-snapshot?

======================================================================
Appendix: items carried over from the earlier architect and curator reports
======================================================================
- The four architect template edits (900 📐Templates, made with Edit on 2026-12-14) have no recorded restore path: no hash, no snapshot, no Linter run. Obsidian Git history is the only recovery. Flag to the user.
- The open-frictions "→" filter is untested on real data (no frictions line exists yet): covered by T7/T8 in the Sandbox or by a user-approved real entry.
- Capitalised frontmatter keys: the curator's case-sensitive search finds none in frontmatter (one body line in `600 Projects/Solo.io/Meetings/2022-07-07 SAP - Solo Customer Success Alignment.md:62`). Week and quarter notes have none.
- Still containing inline Wins::/Challenges::: New Week, New Month, New Quarter, New Objective templates. Decide whether to migrate (a structural edit via `apply --role architect`).
