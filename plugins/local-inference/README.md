# local-inference

Delegate work from Claude Code to models running on your Mac, by task tier rather than by model or tool. The current stack is the [oMLX](https://github.com/jundot/omlx) server plus two agents that share its tiers:

- **Pi** (`pi`) — one-shot briefs (`pi -p`), or a teammate in its own tmux pane driven by `pi_team.sh`.
- **Claude Code on oMLX** — `omlx launch claude --cross-session`, a real teammate reachable with `ListAgents`/`SendMessage`, launched slim by `claude_team.sh`.

Claude Code on Anthropic's models stays the orchestrator: it writes the brief, runs the local agent, and verifies the result.

**openrig-setup** puts those agents into a long-lived [OpenRig](https://openrig.dev) rig — a Claude Code lead with a Pi coder (`claude-pi`) or Pi alone (`pi-solo`) — scaffolded by `openrig:new` and audited read-only by `openrig:check`.

<!-- BEGIN AUTOGEN:overview (managed by skillsmith --update-components; edits overwritten) -->
## What's inside

Delegate work to local models on Apple silicon (task tiers, Pi and Claude Code teammates on oMLX, Apple's on-device fm), and set up and audit Claude-Code-only OpenRig rigs.

**At a glance:** 2 skills

## Install

```
/plugin marketplace add totallyGreg/claude-mp
/plugin install local-inference@totally-tools
```
<!-- END AUTOGEN:overview -->

## Tiers

Tiers are defined by task; the model behind each changes as better ones arrive. Each except `see` is an oMLX profile exposed as a model (`<model>:<tier>`); `see` is a script that picks a backend.

| Tier | For | Pi | Claude Code on oMLX |
|------|-----|----|---------------------|
| `fast` | mechanical reading, extraction, exact-spec edits | `omlx/fast` | haiku |
| `code` | agentic loops, multi-file edits | `omlx/code` | sonnet |
| `deep` | one hard question | `omlx/deep` | opus |
| `decide` | one constrained answer: a label or yes/no from the d3-flash decision model (`/v1/decisions`), JSON from the chat model under a grammar | `scripts/decide.py` | — |
| `see` | image → text or JSON (receipt, screenshot, QR); oMLX `:fast` when the server is up, else Apple's on-device `fm`; QR/barcodes always `fm` | `scripts/see.sh` | — |

`skills/local-inference/references/tiers.md` records the current mapping, how it was measured, and the procedure for adopting a new model.

## Which to use

**Pi by default.** On the same multi-file edit both produced the identical diff in about the same time, but Pi needed far less setup, its answers can't be lost, and it sends no telemetry. **The Claude Code teammate** when another Claude session needs to message it natively. `skills/local-inference/references/pi-vs-claude.md` is the running comparison — evidence, friction log, and a parity table.

<!-- BEGIN AUTOGEN:components (managed by skillsmith --update-components; edits overwritten) -->
## Components

### Skills (2)

| Skill | Description |
|-------|-------|
| `local-inference` | Delegate work to models running on this Mac, picked by task tier, not by model or tool. |
| `openrig-setup` | Install OpenRig, give a project a rig that boots, and prove it with a read-only audit. |
<!-- END AUTOGEN:components -->

## Scripts and Pi extensions

| Path | What |
|------|------|
| `skills/local-inference/scripts/apply_tiers.py` | Makes this Mac's oMLX tier profiles, model settings, `omlx launch` defaults and Pi's `models.json` match `~/.config/local-inference/tiers.toml` (one spec for every Mac, `[host.<name>]` for differences); `--check` shows drift |
| `skills/local-inference/scripts/decide.py` | One constrained answer from the `decide` tier: `--choices` via d3-flash (exits 1 if it is missing or fails; `--chat` → the chat model), `--schema` via the chat model |
| `skills/local-inference/scripts/see.sh` | The `see` tier: image → JSON/text/payload. Text and pictures go to oMLX's `:fast` vision model when the server is up, else Apple's `fm`; QR/barcodes and `--with-text` (returns what OCR read) always use `fm`; `--fm`/`--omlx` force a backend |
| `skills/local-inference/scripts/pi_team.sh` | Pi teammate in a tmux pane: `spawn`, `ask`, `close` |
| `skills/local-inference/scripts/pi_env.sh` | Environment for every Pi the scripts start: `PI_AGENT=1`, and pi-verdict's judge on the fast tier (`PI_AUTO_MODE_MODEL`) |
| `skills/local-inference/scripts/pi_sandboxed.sh` | Pi with bash confined to one worktree branch (`sandbox-exec`): `run`, `spawn` (drive with `pi_team.sh`), `exec`, `profile`, `self-test` |
| `skills/local-inference/scripts/sandbox_build_broker.sh` | Builds a sandboxed agent asks for, run outside it (Xcode needs LaunchServices): named builds only, a snapshot only the broker writes, refused when the tree changes build files (per-ecosystem presets, auto-detected) or macro code |
| `skills/local-inference/scripts/agent_sandbox_selftest.sh` | Proves each sandbox and broker rule both ways; `--live` has the real Pi try every escape |
| `skills/local-inference/scripts/agent_sandbox.sh` | The harness-agnostic sandbox: any agent or command, one worktree branch, secrets dropped from its environment |
| `skills/local-inference/scripts/claude_team.sh` | Claude Code on oMLX as a teammate: slim prompt, scoped write tools, reply guard |
| `skills/local-inference/scripts/reply_guard.py` | Stop hook: the teammate can't end a turn without replying |
| `skills/local-inference/scripts/install_pi_extensions.sh` | Copies the Pi extensions into Pi's agent dir; `--check` shows what would change |
| `skills/local-inference/scripts/bench_decode.py`, `bench_parallel.py`, `kv_probe.py`, `eval_decide.py`, `eval_clef.py`, `eval_see.py`, `see_eval_images.py` | Speed (single request, and N concurrent at a given prompt size), one long request per KV-compression setting (TTFT, decode, peak memory, recall), `see` accuracy per backend on a generated synthetic image set, and decision-accuracy measurements for new models (`eval_decide.py … fm` measures Apple's on-device model); `eval_clef.py` for Clef/Jev-style decision models |
| `skills/local-inference/assets/pi-extensions/statusline.ts` | Claude-style status line for Pi |
| `skills/local-inference/assets/pi-extensions/write-boundary.ts` | Pi's edit/write only under its launch directory |
| `skills/local-inference/assets/pi-extensions/permission-gate.ts` | Asks before recursive deletes, sudo, or chmod 777 |
| `skills/local-inference/assets/pi-extensions/see.ts` | `see` tool: gives Pi's tiers eyes through `see.sh` (installed next to it) |
| `skills/openrig-setup/mise-tasks/openrig/{check.sh,new.py,convert.py}` | mise file tasks `openrig:check` (read-only audit), `openrig:new` (scaffold a `claude-pi` or `pi-solo` rig), `openrig:convert` (library starter → Claude-only spec) |
| `skills/openrig-setup/scripts/install_mise_tasks.sh` | Copies the openrig tasks into the global mise tasks dir; `--check` shows what would change |

## Setup

1. oMLX running on `127.0.0.1:8000` with the tier profiles (`references/tiers.md`).
2. `~/.pi/agent/models.json` with the `omlx` provider and the tier entries.
3. Install the Pi extensions into Pi's agent dir (`${PI_CODING_AGENT_DIR:-~/.pi/agent}/extensions`):
   ```bash
   skills/local-inference/scripts/install_pi_extensions.sh
   ```
   Re-run after plugin updates (`--check` first). Pi doesn't read XDG paths; set `PI_CODING_AGENT_DIR` to move its config.
4. For rigs: install the `openrig:*` mise tasks into the global mise tasks dir, then follow `skills/openrig-setup/SKILL.md`:
   ```bash
   skills/openrig-setup/scripts/install_mise_tasks.sh
   ```
   Re-run after plugin updates (`--check` first).

## Skill: local-inference

### Current Metrics

**Score: 94/100** (Good) — 2026-12-28

| Concs | Complx | Spec | Progr | Descr |
|-------|--------|------|-------|-------|
| 83 | 88 | 100 | 100 | 100 |

### Version History

| Version | Date | Issue | Summary | Concs | Complx | Spec | Progr | Descr | Score |
|---------|------|-------|---------|-------|--------|------|-------|-------|-------|
| 2.13.0 | 2026-12-28 | - | Hard-question set for the `deep` tier in `assets/hard-questions/`, run with `scripts/eval_hard.py`, scored by hand against its guide | 83 | 88 | 100 | 100 | 100 | 94 |
| 2.12.0 | 2026-12-28 | - | Unlicensed `fm` fails naming `sudo fm license` (`scripts/fm.sh`); `see.sh` no longer fails where Private Cloud Compute is unreachable; `decide.py --schema`/`--chat` work on Splash via `response_format`, with an `fm` fallback for `--schema`; engines re-measured on oMLX 0.8.9 + Splash 1.9.3 (tiers.md derivation 22), incl. the 16K context cap after a `decide` load | 83 | 88 | 100 | 100 | 100 | 94 |
| 2.11.0 | 2026-12-22 | - | `references/apple-fm.md`: Apple's on-device model has 8,192 tokens on macOS 27 (4,096 on 26) and Attache sizes AI prompts at 2.4 chars/token, measured with `fm count-tokens`. | 83 | 88 | 100 | 100 | 100 | 94 |
| 2.10.0 | 2026-12-12 | | fm-first rule: tiers.md "fm first" section and a SKILL.md tier row (docs only; not re-evaluated). | — | — | — | — | — | — |
| 2.9.0 | 2026-12-09 | [#284](https://github.com/totallyGreg/claude-mp/issues/284) | Qwen 4 runs through Splash 1.8.0 + Inco's DFlash2 draft on Mach5 (tiers.md derivation 20, oMLX 0.8.6rc1): decode 151 / 131 tok/s at 11K / 30K prompts vs 101 / 91 on MTP, 23 GB resident vs 35 GB; thinking budgets held (`code` stopped at 4,095 reasoning tokens); sandboxed refactor 8/8 in 11 s and 17 s. Set per host in the tier spec (`external_engine`). Splash has no structured output, so `decide.py --schema`/`--chat` exit 1 with that reason there; server errors now show the server's reason. `apply_tiers.py` also manages oMLX server settings (`[server]`, per-host), waits up to 10 min for a model-folder change, and tiers.md notes the Documents-folder privacy prompt on a new Mac. | 83 | 88 | 100 | 100 | 100 | 94 |
| 2.8.0 | 2026-12-07 | [#282](https://github.com/totallyGreg/claude-mp/issues/282) | New `scripts/apply_tiers.py`: one tier spec, `~/.config/local-inference/tiers.toml` (tracked with yadm), applied to each Mac's oMLX (tier profiles, managed model settings, `omlx launch` defaults, through the admin API) and Pi (`models.json` omlx models, default model); `[host.<name>]` tables hold per-Mac differences, `--check` reports drift. Tested on this Mac: no drift against the live setup, and a create/update/delete round trip restored it exactly; from an empty Pi dir it builds a `models.json` whose `omlx` provider matches this Mac's. tiers.md § Applying the mapping; model-storage.md no longer says per-Mac setup is manual. | 83 | 88 | 100 | 100 | 100 | 94 |
| 2.7.0 | 2026-12-06 | [#281](https://github.com/totallyGreg/claude-mp/issues/281) | Qwen 4 35B-A3B now backs `fast`, `code`, `deep` and `decide --schema` (tiers.md derivation 19): one resident model, so tiers switch without a reload. `deep` scored 17/17 vs Qwen3.8's 16/17 on a hard-question rubric, ~4× faster per answer, and led a Claude Code on oMLX refactor in 150–178 s vs 212–419 s. `fast`/`code` lose Splash (decode 93 vs 159 tok/s at 11K) but pass the same tests. `--choices` stays on d3-flash (52 / 60 of 67); Qwen 4's chat path classifies badly (41 / 24), so `decide.py` no longer falls back to it (exits 1 when d3-flash is missing or fails) and `--chat` isn't for classifying. `see` 40/41 on the image set. New `scripts/eval_refactor.sh` with its fixture and hidden tests; the MTP check finds top-level `mtp.*` heads; `claude_team.sh` launches on Qwen 4. | 83 | 88 | 100 | 100 | 100 | 94 |
| 2.6.0 | 2026-12-05 | - | `pi_team.sh` runs the Pi teammate in Rex as well as tmux: `spawn` splits a labelled block when `$REX_BLOCK` is set (`PI_TEAM_MUX` overrides), `ask`/`close` take the block ID or label, and the session dir is recorded in `$TMPDIR/pi-team.blocks/`. Answer reading from the session JSONL is shared. | 83 | 88 | 100 | 100 | 100 | 94 |
| 2.5.0 | 2026-11-15 | [#258](https://github.com/totallyGreg/claude-mp/issues/258) | Plugin agents as Pi subagents: new `scripts/pi_agents.py` turns a plugin's `agents/*.md` into pi-subagents agents (same prompt and skills, tools mapped, Agent → nested `subagent` limited to the plugin's agents, `<plugin>/pi/extensions/<agent>.ts` loaded when present). SKILL.md section added; it pushes SKILL.md past 2K tokens (Concs 98 → 83). Bash maps to Pi `bash` when the agent's extension adds a guarded one (the archivist's), else it is dropped; the archivist runs outside `pi_sandboxed.sh` with builtins disabled in the vault. `tests/test_pi_agents.py` added. Generated agents default to `omlx/code`, the benchmarked tier. `fast`/`code` now run on Splash as oMLX's external engine (tiers.md derivation 18: +17% prefill, +32% decode on the same weights; parity run 30 s vs 45 s). Models live in one pinned iCloud folder, `~/Documents/LLMs` (references/model-storage.md). | 83 | 88 | 100 | 100 | 100 | 94 |
| 2.4.0 | 2026-11-15 | [#230](https://github.com/totallyGreg/claude-mp/issues/230) | oMLX 0.7.1 re-baseline (tiers.md derivation 11): no single-request gain over 0.7.0 on this Mac; parallel requests add ~no throughput with MTP on (prefills queue, MTP batches ≤ 2), so SKILL.md now says one at a time instead of "at most 2". New `scripts/bench_parallel.py`. Affine4/Affine8 KV compression on `deep` tested and rejected (derivation 12, new `scripts/kv_probe.py`). `see` split across two backends (derivation 13): text and pictures on oMLX `:fast` when it is up (same accuracy as `fm` on a 12-image synthetic set, ~2.7× faster), QR/barcodes and `--with-text` on `fm`; `see.sh --fm`/`--omlx`; new `scripts/eval_see.py` + `see_eval_images.py`. Gemma 4 26B-A4B tested for fast/code and rejected (derivation 14): same correctness on a sandboxed multi-file Pi edit, ~2× slower. Decision models via oMLX `/v1/decisions` (derivation 15): d3-flash matched or beat `decide` (type 51 vs 46, area 54 vs 53) at ~4× the speed and is now `decide.py`'s `--choices` backend (48 / 54 at 0.60 s vs 46 / 53 at 1.79 s end to end; `--chat` keeps the old path); clef-flash and d3-mini lost. `eval_clef.py decisions` mode. Qwen3.8-27B FP16-scale build matched the installed one (derivation 16). Docs: a `review` row (checks first, `deep` as second opinion), 0.7.1 overflow / pause / Splash notes, `omlx launch claude_desktop`, sampling stays in oMLX profiles. Pi 1.x (derivation 17): codemode not adopted (unused when offered, half its scripts failed when pushed); pi-verdict's judge moved to the fast tier by new `scripts/pi_env.sh`, ~3× faster local runs. +v2.4.1 ([#261](https://github.com/totallyGreg/claude-mp/issues/261): `pi_team.sh ask` honours `PI_ASK_TIMEOUT` and exits 3 on an Auto Mode block loop; the gated-edit brief forbids baseline, ratchet, lint and contract edits; tiers.md adds a 10× tool-call parser test, prefill as the fast/code criterion and the macOS 26+ GPU memory limit). | 98 | 90 | 100 | 100 | 100 | 97 |
| 2.3.0 | 2026-10-15 | [#213](https://github.com/totallyGreg/claude-mp/issues/213) | Pi can be given bash for a gated edit: `pi_sandboxed.sh` rewritten (2.6.0's couldn't start Pi) to confine it to one worktree branch — no other writes, no network but the model port, no unix sockets, LaunchServices or AppleEvents — `sandbox_build_broker.sh` runs app builds outside on request (named builds, a broker-only snapshot, build files refused by ecosystem preset), `agent_sandbox.sh` is the harness-agnostic layer under Pi's launcher, and `agent_sandbox_selftest.sh` proves each rule both ways, `--live` with the real Pi. New `references/gated-edit.md` holds the recipe; SKILL.md back under 2K tokens (sections 12 → 9). Includes 2.2.0's guardrails (Refuse, input guard, `decide.py` caps). +v2.2.0 | 98 | 90 | 100 | 100 | 100 | 97 |
| 2.1.0 | 2026-10-13 | [#210](https://github.com/totallyGreg/claude-mp/issues/210) | Apple `fm` (macOS 27 on-device model) as the backend of a new `see` tier (image → text/JSON); new `references/apple-fm.md`: OCR + schema for text in images, plain `--image` for charts, Apple's schema dialect (enum works, JSON Schema rejected), 8K shared context, dash-leading input trap, `fm serve` streams by default. Receipt → JSON verified here. `scripts/see.sh` + Pi `see` tool ([#212](https://github.com/totallyGreg/claude-mp/issues/212)). | 98 | 90 | 100 | 100 | 100 | 97 |
| 2.0.0 | 2026-10-02 | [#198](https://github.com/totallyGreg/claude-mp/issues/198) | Renamed `local-omlx` → `local-inference`; product-neutral description and intro (tiers stay, the stack underneath changes); TurboQuant KV 8-bit on `deep` tested and rejected; 0.7.0 memory-guard ceiling recorded. Description 80 → 100. +v2.0.1 | 93 | 90 | 100 | 100 | 100 | 96 |
| 1.1.0 | 2026-10-01 | - | Pi extensions moved into `assets/pi-extensions/`; `install_pi_extensions.sh` copies them into Pi's agent dir (`${PI_CODING_AGENT_DIR:-~/.pi/agent}`) instead of Pi loading them from the marketplace clone. Score 94 (no change). +v1.1.1 | 93 | 90 | 100 | 100 | 80 | 94 |
| 1.0.0 | 2026-10-01 | [#196](https://github.com/totallyGreg/claude-mp/issues/196) | Initial release, moved from a personal skill: fast/code/deep/decide tiers on oMLX profiles; Pi one-shots and pane teammate (`pi_team.sh`); Claude Code on oMLX as a cross-session teammate (`claude_team.sh` + `reply_guard.py`, write tools scoped to its directory); `decide.py`, `bench_decode.py`, `eval_decide.py`; Pi vs Claude comparison and tier derivation references. | 93 | 90 | 100 | 100 | 80 | 94 |

**Metric Legend:** Concs=Conciseness, Complx=Complexity, Spec=Spec Compliance, Progr=Progressive Disclosure, Descr=Description Quality (0-100 scale)

## Skill: openrig-setup

### Current Metrics

**Score: 95/100** (Excellent) — 2026-10-02

| Concs | Complx | Spec | Progr | Descr |
|-------|--------|------|-------|-------|
| 93 | 86 | 100 | 100 | 100 |

### Version History

| Version | Date | Issue | Summary | Concs | Complx | Spec | Progr | Descr | Score |
|---------|------|-------|---------|-------|--------|------|-------|-------|-------|
| 1.3.0 | 2026-10-02 | - | `openrig:new --pi native` runs the coder on OpenRig's native `pi` runtime; terminal vs native tradeoffs. +v1.3.1 (`openrig:new` merges the lead's settings) +v1.3.2 (names a reused worktree's real branch; RTK allow rules) +v1.3.3 (lifecycle lessons; scaffold hygiene) | 93 | 86 | 100 | 100 | 100 | 95 |
| 1.2.0 | 2026-10-02 | - | The `claude-pi` lead runs in the rig folder, so OpenRig's per-boot rewrites stay out of the repo root; `openrig:check` warns on a Claude seat whose cwd is the repo. | 93 | 87 | 100 | 100 | 100 | 96 |
| 1.1.0 | 2026-10-01 | - | Scripts become mise file tasks (`openrig:check`, `openrig:convert`, new `openrig:new` scaffold) installed by `install_mise_tasks.sh`; rig shapes, naming, start/switch/retire. | 93 | 87 | 100 | 100 | 100 | 96 |
| 1.0.0 | 2026-10-01 | - | Initial release: install, configure and audit OpenRig with Claude Code only; read-only audit and a library-starter converter. | 98 | 90 | 100 | 100 | 100 | 97 |

Scores for 1.0.0–1.2.0 were measured on 2026-10-02 against each release's commit.

**Metric Legend:** Concs=Conciseness, Complx=Complexity, Spec=Spec Compliance, Progr=Progressive Disclosure, Descr=Description Quality (0-100 scale)

## Changelog

| Version | Date | Summary |
|---------|------|---------|
| 2.17.0 | 2026-12-28 | `local-inference` 2.13.0: the four hard questions behind the `deep` tier (17 points) now ship with the skill, with their scoring guide and a runner, `scripts/eval_hard.py`. |
| 2.16.0 | 2026-12-28 | `local-inference` 2.12.0: unlicensed `fm` now fails with the fix instead of its legal notice passing as the answer; `decide.py --schema` works on Splash and names the backend that answered; notes updated to oMLX 0.8.9 and Splash 1.9.3 (tiers.md derivation 22). After a `decide` request loads a Splash model, every tier is capped at 16K until it unloads |
| 2.15.0 | 2026-12-22 | `local-inference` 2.11.0: Apple `fm` context window (8,192 tokens on macOS 27) and measured characters per token in `references/apple-fm.md`; Attache sizes its AI prompts from it. |
| 2.14.0 | 2026-12-12 | `local-inference` 2.10.0: documented rule to consider Apple Foundation Models (`fm`) before an oMLX tier for small structured output that fits 8K (tiers.md "fm first"); Attache routing follows. Derivation 21 ([#287](https://github.com/totallyGreg/claude-mp/issues/287)): d3-flash 50/52 vs `fm` 38/44 of 62 on fixed labels, so `decide --choices` stays for classification; `fm` first for descriptive-name picks with `none` (4/4 vs 3/4, indicative). |
| 2.13.0 | 2026-12-09 | `local-inference` 2.9.0 ([#284](https://github.com/totallyGreg/claude-mp/issues/284)): Qwen 4 through Splash 1.8.0 on Mach5, ~1.5× decode and 12 GB less resident; `decide.py --schema`/`--chat` fail clearly where Splash has no structured output; `apply_tiers.py` manages oMLX server settings per host. |
| 2.12.0 | 2026-12-07 | `local-inference` 2.8.0 ([#282](https://github.com/totallyGreg/claude-mp/issues/282)): `scripts/apply_tiers.py` applies one yadm-tracked tier spec (`~/.config/local-inference/tiers.toml`, per-host overrides) to a Mac's oMLX and Pi, so a second Mac (ds5) gets the same tiers without manual setup; `--check` shows drift. |
| 2.11.0 | 2026-12-06 | `local-inference` 2.7.0 ([#281](https://github.com/totallyGreg/claude-mp/issues/281)): all chat tiers move to Qwen 4 35B-A3B (tiers.md derivation 19). `deep`: 17/17 vs 16/17 on a hard-question rubric at ~4× the speed. `fast`/`code`: equal on the tool-call and sandboxed refactor tests, slower decode without Splash; one model resident, so no reload between tiers. `decide --choices` stays on d3-flash; Qwen 4's `--chat` classification is weak (area 24/67), so `decide.py` no longer falls back to it. New `scripts/eval_refactor.sh` (sandboxed Pi refactor scored by 8 hidden tests). gemma-4-31B tested and dropped (17.9 tok/s, memory guard abort at 30K). |
| 2.10.0 | 2026-12-05 | `local-inference` 2.6.0: `pi_team.sh` runs the Pi teammate in Rex as well as tmux. `spawn` uses Rex when `$REX_BLOCK` is set (`PI_TEAM_MUX=rex\|tmux` overrides): it splits a block labelled with the teammate name and prints its ID; `ask`/`close` take the ID or the label. Rex has no pane options, so the session dir is recorded in `$TMPDIR/pi-team.blocks/<block id>`. Answers are still read from Pi's session JSONL, so that logic is shared. Tested in Rex (spawn, ask by label, close and cleanup) and re-tested in tmux; oMLX was down, so both runs read back Pi's error turn rather than a model answer. |
| 2.8.0 | 2026-10-21 | `local-inference` 2.4.0 ([#230](https://github.com/totallyGreg/claude-mp/issues/230)): oMLX 0.7.1 re-baseline (tiers.md derivation 11). Single requests are no faster than on 0.7.0 (cool, on battery: 35B 2,743 prefill / 104.7 decode tok/s, 27B 381 / 32.4; warm and charging, 9–30% lower). Parallel requests add almost no throughput with MTP on: four ~2K prompts give +12% in total, ~16K prompts give none, and time to first token grows with each request, because prefills queue and Lightning MTP batches at most two sequences. SKILL.md now says one at a time (was "at most 2", from a post measured on an M5 Ultra). New `scripts/bench_parallel.py` measures N concurrent requests. oMLX 0.7.1's Affine4/Affine8 KV compression tested on `deep` and rejected (derivation 12): on a 40.9K-token request it saved 2.4–3.4 GB of peak memory but slowed time to first token by 12–22% and decode by 16–22% (only 15 of 64 layers keep a KV cache in Qwen3.8), and it doesn't keep the 35B loaded during a long `deep` request. Recall of a fact at the start of the context held at every setting. New `scripts/kv_probe.py`. The `see` tier now has two backends (derivation 13). The installed Qwen builds read images, so `see.sh` sends text with a schema and plain vision to oMLX's `:fast` when the server is up and falls back to `fm` when it is down or fails. QR/barcodes and `--with-text` always use `fm`: the vision model made up a QR payload, and `read_text` has to come from a real OCR tool. On 12 synthetic images (`scripts/see_eval_images.py`, scored by `scripts/eval_see.py` through `see.sh`), `:fast` got 39/41 fields vs `fm`'s 40/41 (equal without the QR) at 0.9 s vs 2.5 s median, once the field descriptions were in its prompt (34/41 without them). `--fm`/`--omlx` force a backend. Pi's `see` tool keeps `fm` for text and codes (the OCR cross-check); its `picture` kind moves to oMLX. Re-run `install_pi_extensions.sh` after updating. Gemma 4 26B-A4B (15.8 GB resident vs the 35B's 20.3 GB) was tested for fast/code and rejected (derivation 14). It decoded at 58 vs 102 tok/s. On a sandboxed Pi refactor (rename across 3 modules, new parsing rules, tests to green, commit), both models passed hidden tests in both runs, and Gemma took 1.7–2.3× the wall time. oMLX now serves decision models and any chat model through `/v1/decisions` (a probability per option), retiring derivation 9's "oMLX can't serve Clef" (derivation 15). On the 62-item backlog set with identical wording, d3-flash (8.8 GB) got type 51 / area 54 vs `:decide`'s 46 / 53, at 0.41 s vs 1.73 s per item. clef-flash (44 / 47) and d3-mini (53 / 47) lost on area and were deleted. `decide.py --choices` now uses d3-flash: through `decide.py` it scored type 48 / area 54 at 0.60 s per item vs the chat model's 46 / 53 at 1.79 s. `--schema` and the new `--chat` flag stay on the chat model, and a failed decision call falls back to it with a note on stderr. New `eval_clef.py decisions` mode runs any oMLX model through the Decisions API. The Qwen3.8-27B FP16-scale build benchmarked the same as the installed build and was deleted (derivation 16). SKILL.md's tier table gains a `review` row: build, lint and tests first, `deep` only for a second opinion. tiers.md notes oMLX 0.7.1's `context_length_exceeded` error (Pi's overflow detector matches it), pause/resume under memory pressure and Splash as an external engine, and says to keep sampling in the oMLX profiles rather than in Pi's `models.json`. pi-vs-claude.md notes `omlx launch claude_desktop`. Pi 1.x features tested (derivation 17). Codemode wasn't adopted: offered, the model never used it, and when told to, half its scripts failed (Node idioms in QuickJS). The installed pi-verdict auto-mode gate judged every tool call with the thinking `:code` model, and its 512-token verdicts overran and retried, taking over half of every local run. New `scripts/pi_env.sh`, sourced by `pi_sandboxed.sh` and `pi_team.sh`, sets `PI_AUTO_MODE_MODEL` to the fast tier's full id, so the sandboxed refactor ran in 49 / 38 s vs 144 / 136 s with the same verdicts on 8 risky commands. A d3-flash classifier extension works but denied benign calls as a judge, so it wasn't adopted. |
| 2.7.0 | 2026-10-15 | `local-inference` 2.3.0 ([#213](https://github.com/totallyGreg/claude-mp/issues/213)): Pi can be given bash for a gated edit. `scripts/pi_sandboxed.sh` (rewritten; 2.6.0's version couldn't start Pi) confines it with `sandbox-exec` to one worktree branch: it writes only the worktree, `--write` paths, `$TMPDIR` and caches; commits unsigned on its own branch only (never main, other branches, `.git/config` or hooks); reaches only localhost:8000; can't read `~/.ssh`/keychains; can't use unix sockets (tmux) or LaunchServices/AppleEvents, so nothing it runs can start a process outside. `scripts/sandbox_build_broker.sh` runs the builds Pi can't (xcodebuild needs LaunchServices, which also launches apps outside) on request, from a snapshot, refusing build-file and macro edits by ecosystem preset; `scripts/agent_sandbox.sh` is the harness-agnostic sandbox (secrets dropped from its environment) under `pi_sandboxed.sh`; `scripts/agent_sandbox_selftest.sh` proves each rule both ways (48 checks, 53 with `--live`; `--live` has the real Pi try every escape with its own guards off). Found by testing: an NSWorkspace launch escaped a profile that blocked only `open`; SwiftPM needs `--disable-sandbox` inside. The recipe is SKILL.md § Gated edit plus new `references/gated-edit.md`; SKILL.md restructured back under 2K tokens (skillsmith 93 → 97). `pi_team.sh` sets `PI_AGENT=1` in the pane's command (2.6.0 typed it to the model). 2.6.0 (2026-10-15): epistemic guardrails, Refuse section, `decide.py` choice cap and required `--system`, `see.sh` refusal routing. |
| 2.5.0 | 2026-10-13 | `local-inference` 2.1.0 ([#210](https://github.com/totallyGreg/claude-mp/issues/210)): new `see` tier (image → text or JSON) backed by Apple's `fm` CLI (macOS 27) — new `references/apple-fm.md` from tests on this Mac and Nikhil Vemu's macOS 27 `fm` write-up: which "eye" to use (OCR + schema for text, plain `--image` for charts), the schema dialect, 8K context, input traps, `fm serve` gotchas. Finder droplet / Folder Action wrappers live in terminal-guru. `eval_decide.py` takes `fm` as a model: on 62 backlog items it was 3× faster than `decide` but less accurate (type 38 vs 45, area 44 vs 54), so it does not replace `decide` (tiers.md derivation 10). New `scripts/see.sh` and Pi `see` tool ([#212](https://github.com/totallyGreg/claude-mp/issues/212)): an `omlx/code` agent read receipts and a QR code exactly through it, but its own sum checks were wrong in 2 of 3 runs — verify sums with code (references/apple-fm.md, pi-vs-claude.md). |
| 2.4.4 | 2026-10-02 | `local-inference` 2.0.1: Cloudflare's Clef (open Jev/SystemOne decision model) evaluated for `decide` and not adopted — no accuracy gain on 45 BACKLOG items, oMLX can't serve it; evidence and when to revisit in tiers.md derivation 9, re-run with the new `scripts/eval_clef.py`. `decide` guidance: wording moved area accuracy 42 → 37 on the same model, so compare models only on identical wording. |
| 2.4.3 | 2026-10-02 | `openrig-setup` 1.3.3: lifecycle lessons from a full stop/`rig start --last` (never `rig down kernel` — once stopped by hand only `rig up kernel --existing` restores it; the `phase=connections` shutdown timeout is harmless; seats resume but auto mode doesn't) in new `references/lifecycle.md`, plus committing the setup to a branch for worktrees. `openrig:new` writes `openrig-specs/.gitignore` and marks a tracked `AGENTS.md` skip-worktree for native Pi seats. `openrig:check` prints the daemon-restart hint only when the reload check warns. |
| 2.4.2 | 2026-10-02 | `openrig-setup` 1.3.2: `openrig:new` names a reused worktree's actual branch in the briefs (it used today's date, so a regenerated rig's lead saw a branch that didn't exist). Skill: RTK rewrites read-only commands to `rtk …` and so multiplies the lead's permission prompts — allow both spellings; `cd && git` compounds still need a human or auto mode. |
| 2.4.1 | 2026-10-02 | `openrig-setup` 1.3.1: `openrig:new` merges the lead's `.claude/settings.local.json` instead of overwriting it, so regenerating a rig in place (e.g. switching its coder to `--pi native`) keeps the user's allow rules. |
| 2.4.0 | 2026-10-02 | `openrig-setup` 1.3.0: `openrig:new --pi native` runs the coder on OpenRig's native `pi` runtime (state, session, restore and handover tracked) — a slim `agents/pi-coder` AgentSpec carries the brief, and the scaffold links your `models.json` into the seat's per-seat Pi agent dir, which OpenRig can't provision. `openrig:check` fails a native seat without it. Skill: terminal vs native tradeoffs; start the daemon from a stable directory (a deleted cwd makes preflight reject every pi seat); `uses.hooks`/`resources.hooks` were removed from AgentSpec — use `plugins`. |
| 2.3.0 | 2026-10-02 | `openrig-setup` 1.2.0: the `claude-pi` lead now runs in the rig folder (`cwd: "."`) with the repo in `permissions.additionalDirectories` — OpenRig rewrites its cwd's status line (to one that prints nothing), hooks, settings and CLAUDE.md on every boot, which blanked the status bar of the user's own sessions in the repo root. `openrig:check` warns on a Claude seat whose cwd is the repo root; the installer skips iCloud sync-conflict copies. |
| 2.2.0 | 2026-10-01 | `openrig-setup` 1.1.0: scripts become mise file tasks (`openrig:check`, `openrig:convert`, new `openrig:new` scaffold for `claude-pi` / `pi-solo` rigs with worktree + briefs), installed globally by `install_mise_tasks.sh`. Skill adds rig shapes, naming, start/switch/retire, what a Claude seat writes into its cwd, permission allow rules, and keeping one AGENTS.md (CLAUDE.md symlinked to it). The check now fails a terminal seat whose `send_text` is prose instead of a command. |
| 2.1.0 | 2026-10-01 | New `openrig-setup` skill: install, configure and audit OpenRig for a project with Claude Code only (no Codex). `openrig_check.sh` read-only audit; `claude_only_spec.py` converts a library starter (Codex → claude-code, `local:` → `path:` refs, `cwd` → repo root). Distilled from openrig.dev docs by Pi (`omlx/fast`) and checked against the 0.5.17 CLI and validator. |
| 2.0.0 | 2026-10-01 | Renamed from `local-omlx` to `local-inference`: the job stays, the tools under it change ([#198](https://github.com/totallyGreg/claude-mp/issues/198)). Reinstall as `local-inference@totally-tools`. Also records the TurboQuant KV 8-bit test on `deep` (rejected: decode halved, TTFT +23%, memory higher) and the 0.7.0 memory-guard ceiling. |
| 1.1.1 | 2026-10-01 | oMLX 0.7.0 measured on this machine (35B: prefill +93%, decode +29%; Qwen3.8-27B: +51%, +78%); from the r/oMLX 0.7.0 benchmark: at most 2 parallel briefs, TurboQuant KV 8-bit and Splash noted as candidates, decide determinism checked. |
| 1.1.0 | 2026-10-01 | Pi extensions moved from a top-level `pi/` dir (not a plugin component Claude Code recognizes, and it tied Pi to the marketplace clone's path) into the skill's `assets/pi-extensions/`, with `install_pi_extensions.sh` copying them into Pi's own agent dir. |
| 1.0.0 | 2026-10-01 | Initial release: the personal `local-omlx` skill moved into the marketplace, with the Pi extensions that pair with it ([#196](https://github.com/totallyGreg/claude-mp/issues/196)). |

## License

MIT
