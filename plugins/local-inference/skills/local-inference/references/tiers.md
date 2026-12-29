# Local model tiers — current mapping, derivation, and how to update

The tiers are defined by **task**; models are interchangeable parts behind
them. Three layers, each owning one thing:

| Layer | Where | Owns |
|-------|-------|------|
| oMLX **template** `fast` / `code` / `deep` | `~/.omlx/global_templates.json` (admin API `/admin/api/profile-templates`) | The task: thinking on/off and budget, context, max output, tool-result cap. Model-agnostic |
| oMLX **profile** on a model, `expose_as_model: true` | `~/.omlx/model_profiles.json` (admin API `/admin/api/models/<model>/profiles`) | Template settings **plus** the model family's sampling. Served as `<model>:<tier>` |
| Pi model entry | `~/.pi/agent/models.json` | `id` = `<model>:<tier>`, `name` starts with the tier (`fast — …`) so `--model omlx/<tier>` resolves |

## Current mapping (all chat tiers on Qwen 4 since 2026-12-06 — derivation 19; through Splash on Mach5 since 2026-12-09 — derivations 20 and 22; Mach5 now on oMLX 0.8.9, Splash 1.9.3)

| Tier | Served ID | Model notes |
|------|-----------|-------------|
| fast | `Qwen4-35B-A3B-oQ4e-mtp:fast` | MoE, 3B active, in `~/Documents/LLMs/mlx-community/`, `trust_remote_code: true` (own tokenizer/processor code). Mach5: through Splash 1.9.3 + `incoai/Qwen4-35B-A3B-DFlash2`, ~25 GB resident; 11K prompt 3,340–3,700 tok/s prefill, 146–157 tok/s decode; 30K: 3,140–3,240 / 144–146 (derivation 22). Elsewhere: oMLX MTP, ~35 GB, up to 41 GB at 30K; 11K 2,667 / 101 (oMLX 0.8.6rc1, not re-measured). One tier model at a time |
| code | `Qwen4-35B-A3B-oQ4e-mtp:code` | Same model; thinking on, 4K budget, Qwen 4 thinking sampling |
| deep | `Qwen4-35B-A3B-oQ4e-mtp:deep` | Same model; 16K budget. Beat Qwen3.8-27B on the hard-question set (17/17 vs 16/17, ~4× faster per answer) |
| see | `Qwen4-35B-A3B-oQ4e-mtp:fast` when oMLX is up, else `/usr/bin/fm` (Apple on-device, macOS 27); codes and `--with-text` always `fm` | Called through `scripts/see.sh` (Pi: the `see` tool), never by tier name. Qwen 4 carries a vision tower; Pi's entries stay text-only on purpose. Split 2026-10-21 — derivation 13 and references/apple-fm.md |
| decide | `--choices`: `d3-flash-oQ8e` via `/v1/decisions` (derivation 15). `--schema` and `--chat`: `Qwen4-35B-A3B-oQ4e-mtp:decide` through `response_format`, which Splash enforces; `--schema` falls back to `fm` when the server can't enforce it (derivation 22). No fallback for `--choices`: `decide.py --choices` exits 1 when d3-flash is missing or fails | d3-flash: 8.8 GB, loaded on demand, ~0.4 s per question; loading it unloads Qwen 4 (~7 s reload on the next tier call). Qwen 4's chat path classifies badly (area 24/67 vs d3's 60) — derivation 19 |

Previous mapping (2026-09-29 to 2026-12-05): `fast`/`code` on
`Qwen3.6-35B-A3B-oQ4e-mtp` through Splash (derivation 18), `deep` and
`:decide` on `Qwen3.8-27B-oQ4e-mtp` (derivation 7). Both models are still in
`~/Documents/LLMs/Jundot/`, without tier profiles.

## Applying the mapping on a Mac

The mapping above lives in one spec, `~/.config/local-inference/tiers.toml`,
tracked with yadm so every Mac gets it: per model, its Pi label and the
model settings to manage; per tier, its model, profile settings and whether
Pi lists it; `[launch]` for `omlx launch claude`'s slots and `[pi]` for Pi's
default tier. A `[host.<local hostname>]` table is merged over the rest on
that Mac (e.g. `[host.ds5.models."<model>".settings]` for a 32 GB Mac).

```bash
scripts/apply_tiers.py --check   # what differs; exit 1 if anything does
scripts/apply_tiers.py           # make oMLX and ~/.pi/agent match
```

It works through the admin API with the server running: creates or replaces
each tier's profile (exactly the spec's settings), deletes a profile with a
tier's name on any other model, sets only the listed model-settings keys and
the launch defaults, and rewrites only the `omlx` provider's `models` in Pi's
`models.json` and `defaultModel` in its `settings.json`; on a new Mac it
creates the `omlx` provider (its key is a command reading that Mac's
`~/.omlx/settings.json`), so `models.json` isn't tracked: other providers in
it, such as one Splash's Pi launcher adds, may hold literal keys. oMLX's own files
aren't tracked: `settings.json` holds the API key and per-Mac values, and
oMLX saves by replacing files, which would break yadm's per-host symlinks.
On a new Mac, the first change of `model_dirs` to a folder under
`~/Documents` blocks until someone allows oMLX's "access files in your
Documents folder" prompt on that Mac's screen (or turns on System Settings →
Privacy & Security → Files & Folders → oMLX → Documents Folder): the server
stops answering meanwhile, with its threads in `open()` and 0% CPU (ds5,
2026-12-07). To change a tier, edit the spec, run `--check`, then apply; the manual steps
in "When a new model comes out" are what it automates.

MTP is a **base-model** setting (`PUT /admin/api/models/<model>/settings
{"mtp_enabled": true}`), not a profile field the templates carry; profiles
inherit it. Confirm it runs: `MTP[…] … tok/cycle=… accept=…` lines in
`server.log` for tier requests.

oMLX's `omlx launch claude` tiers point at the **profiles**, matching Pi
(set 09-30): `claude_code.haiku_model` = `…:fast`, `sonnet_model` = `…:code`,
`opus_model` = `…:deep`; `integrations.pi_model` names the fast/code model
(all four on `Qwen4-35B-A3B-oQ4e-mtp` since 2026-12-06).
Repoint them when a tier's model changes (`POST /admin/api/global-settings
{"claude_code_haiku_model": …, "claude_code_sonnet_model": …,
"claude_code_opus_model": …, "integrations_pi_model": …}`).

Template settings:

| | fast | code | deep | decide |
|---|---|---|---|---|
| `enable_thinking` | false | true | true | false |
| `thinking_budget_tokens` (enabled) | — | 4096 | 16384 | — |
| `max_context_window` | 65536 | 131072 | 131072 | 16384 |
| `max_tokens` | 4096 | 16384 | 32768 | 512 |
| `max_tool_result_tokens` | — | 8192 | — | — |
| `temperature` | (model card) | (model card) | (model card) | 0 — deterministic |

`decide` sets no default `guided_grammar`: every call brings its own
constraint (`structured_outputs: {"choice": [...]}` or `{"json": <schema>}`),
because the allowed answers differ per question. oMLX also accepts `regex`,
`grammar` (EBNF), and OpenAI `response_format` json_schema.

Qwen3.x sampling added in each profile (from Qwen's model cards):
thinking `temperature 0.6, top_p 0.95, top_k 20, min_p 0`;
non-thinking `temperature 0.7, top_p 0.8, top_k 20, min_p 0`.
Qwen 4 (its model card): thinking `temperature 1.0, top_p 0.95, top_k 20,
presence_penalty 0`; non-thinking `temperature 0.7, top_p 0.8, top_k 20,
presence_penalty 1.5`. `decide` sets only `temperature 0` (no penalty: a
1–3-token constrained answer has nothing to repeat).
Sampling is per model family, which is why it lives in the profile, not the template.

## fm first (Apple Foundation Models)

**Rule:** before reaching for an oMLX tier, consider `fm`
(`scripts/fm.sh respond --no-stream -g [--schema f.json]`): on-device,
free, no server to start, and reproducible with `-g` (greedy).

- **Use `fm` first for** small structured output from short input that fits
  its 8K context: an enum pick among descriptive names (it chose descriptive
  target names reproducibly with `-g --schema` in the triage-clips target
  step), a few JSON fields, tagging or summarizing one short note;
  images, OCR and barcodes (the `see` tier already does this); and as the
  fallback for any of these when oMLX is down.
- **Keep the oMLX tiers for** long inputs (over 8K), reasoning, code, world
  knowledge and shell. Keep `decide --choices` (d3-flash) for accuracy-critical
  classification (fixed labels): on macOS 27.2.1 d3-flash scored type 50 and
  area 52 of 62 against `fm`'s 38 and 44, unchanged from derivation 10
  (derivation 21, [#287](https://github.com/totallyGreg/claude-mp/issues/287)).
  `fm` stays first for picks among descriptive names that need a `none`:
  4/4 vs d3-flash's 3/4 on a small set (indicative; re-test on 20+ items).
- **Prerequisites and failure modes.** Each Mac needs a one-time
  `sudo fm license` (user-run). Without it `fm` prints a legal notice and
  **exits 0**; `scripts/fm.sh` turns that into exit 3 with the fix.
  `--schema` takes Apple's schema dialect ([apple-fm.md](apple-fm.md)). On a Splash model oMLX answers
  `structured_outputs` with 400 ("xgrammar failed to load in this build");
  `response_format` works there (derivation 22). `decide.py --schema` uses it
  and falls back to `fm` only when the schema can't be enforced.

Added 2026-12-12 at the user's request; facts verified the same day.

## How the choices were derived

Machine: Apple M5 Pro, 64 GB unified memory.

1. **Speed by architecture.** From `~/.omlx/stats.json` (per-model totals:
   `completion_tokens / generation_duration`, `(prompt_tokens - cached_tokens) / prefill_duration`)
   and from the per-request `Chat completion: … tok/s` lines in
   `~/.omlx/logs/server.log`. MoE models (Qwen3.6-35B-A3B, Nemotron-3-Nano-30B-A3B)
   decoded 3–7× faster than dense ones (Qwen3.6-27B, gemma-4-31b); Qwen3.8-27B
   at 8-bit decoded ~3 tok/s. The stats.json averages include cold loads and
   concurrency and read low (~35 tok/s for the 35B-A3B vs ~100–150 in the log) —
   compare models with the log lines or oMLX's bench page, not the averages.
   → back-and-forth tiers (fast, code) get the fastest good MoE model; deep gets
   the best dense model that is still usable (~15+ tok/s).
2. **Context fits memory.** KV cache per token =
   `full_attention_layers × 2 × num_key_value_heads × head_dim × 2 bytes` (read
   `text_config` in the model's `config.json`; Qwen3.6 is hybrid, only every 4th
   layer is full attention, the rest are linear/GDN with fixed-size state).
   35B-A3B: 10 × 2 × 2 × 256 × 2 = 20 KB/token → 2.5 GB at 128K.
   27B: 16 × 2 × 4 × 256 × 2 = 64 KB/token → 8 GB at 128K.
   Rule: model weights + KV at the tier's context for **every tier model loaded
   together** should stay under ~75% of RAM (oMLX's soft memory threshold is 0.85).
   That rule is a budget, not the macOS limit. On macOS 26+ the GPU gets about
   51.84 GiB (~81%) of a 64 GB Mac by default; the "two-thirds / 75%" figures
   in older guides are from earlier releases
   ([2026-11 measurements](https://pub.towardsai.net/best-local-llms-for-coding-on-your-mac-in-november-2026-16gb-to-128gb-picks-68625d99becd);
   `iogpu.wired_limit_mb` is 0 = default here). The limit that binds first here
   is oMLX 0.7's memory guard, about 38/40 GB soft/hard: see derivation 8's
   "Memory ceiling".
3. **Thinking by task.** Mechanical work gains nothing from thinking and pays
   latency → off. Agentic loops need some reasoning per step but many steps →
   bounded budget. One-off hard questions → large budget.
4. **Tool-result cap on code** keeps one huge `read` from flooding the context
   in a long loop.
5. **Decide is chosen by accuracy on real labels, not by size.** Expectation
   was a tiny model for speed; measurement said otherwise.
   `scripts/eval_decide.py <AudiobookOCD>/BACKLOG.md <models…>` classifies the
   45 Work items (true type and Area are on each line) with the same
   `choice` grammar decide uses. 2026-09-28:

   | Model | type (2-way) | area (11-way) | median / p90 |
   |---|---|---|---|
   | Qwen3.6-35B-A3B-4bit | 33/45 | **36/45** | 341 / 707 ms |
   | Qwen3-8B-4bit | 30/45 | 22/45 | 241 / 304 ms |
   | LFM2.5-1.2B-Thinking-8bit | 25/45 | 4/45 | 53 / 63 ms |

   The MoE model is accurate *and* fast enough, and it is already resident for
   fast/code, so decide costs no memory. Re-run the eval with any candidate;
   a decide model must beat the incumbent's area score, not just its latency.
6. **Swap to oQ4e + MTP, 2026-09-29.** Measured against the mlx-community
   4-bit it replaced, same machine, other models unloaded
   (`scripts/bench_decode.py <file> <model>` for decode, `eval_decide.py` for
   decisions):

   | | decode tok/s | type, original prompt | type, sharper prompt | area |
   |---|---|---|---|---|
   | mlx-community 4bit (deleted) | 103 | 33/45 | 35/45 | 36/45 |
   | oQ4e, MTP off | 90 | — | — | — |
   | **oQ4e + MTP** | **117** | 27/45 | 30/45 | **38/45** |

   oQ's mixed precision alone is ~12% *slower* to decode; MTP (2.6 tok/cycle,
   ~84% draft acceptance) more than recovers it. Decisions were mixed — better
   on the 11-way area, worse on bug/improvement, where the new build leans to
   "improvement" for items that describe a defect and then the fix. Taken
   because fast/code volume dominates, the model card's coding scores are
   higher (HumanEval 93.9% vs 92.1%), and keeping both 35B builds would cost
   19 GB of resident memory for decide alone.
   Lesson that holds for any model: **state the criterion exactly** — the
   sharper bug definition ("reports something wrong today, even when it also
   describes the fix") lifted both models by 2–3 items.
7. **Dense vs MoE, and Qwen3.8 (checked 2026-09-29).** Quality per the model
   cards: Jundot's oQ4e builds average 85.6% (3.6-27B dense) vs 83.9%
   (3.6-35B-A3B) on MMLU/Winogrande/HumanEval/MBPP. Qwen's own card puts
   Qwen3.8-27B well above Qwen3.6-27B on agentic coding (SWE-bench Pro 61.7 vs
   53.5, Terminal Bench 2.1 73.0 vs 63.4, IFBench 79.5 vs 69.1). Cost: dense
   27B decodes ~5–6× slower than the A3B MoE (~18 vs ~103 tok/s without MTP),
   and a second model is resident (17 GB + 8 GB KV at 128K; with the 35B that
   is ~47.5 GB, at the 75% budget in derivation 2). `Qwen3.8-Flash-Next` is a 180B MoE
   (106 GB at oQ4e) — does not fit 64 GB. The earlier Qwen3.8-27B-8bit's
   ~3 tok/s was 8-bit dense without MTP, not a property of 3.8.
   → The dense 3.8-27B is the better brain for `deep` (and arguably `code`);
   the 35B MoE is the better fit for anything latency- or volume-bound.

   Measured 2026-09-29, other model unloaded, `bench_decode.py` on
   AudiobookOCD `Scripts/dashboard.py` (~11.4K prompt tokens), `eval_decide.py`
   original prompts:

   | | prefill tok/s | decode tok/s | first token @11K | type | area | decide median |
   |---|---|---|---|---|---|---|
   | 3.6-35B-A3B oQ4e + MTP | **1517** | **83** | ~7.5 s | 27/45 | 38/45 | **332 ms** |
   | 3.8-27B oQ4e, MTP off | 338 | 13.7 | ~34 s | — | — | — |
   | 3.8-27B oQ4e + MTP | 265 | 19.3 | ~43 s | **31/45** | **42/45** | 1112 ms |

   (35B decode is 117 tok/s on a 2K prompt and 83 at 11K — always compare at
   the same prompt length.) MTP gives the dense model +40% decode (2.65
   tok/cycle, 84% accepted) but costs ~20% prefill.
   Result: `deep` → 3.8-27B. fast/code stay on the 35B — 5× slower prefill
   would make every agent turn wait. There is no Qwen3.8 MoE between 27B and
   180B, so "upgrade the 35B to 3.8" isn't available yet; watch for one.
   Both resident = 37.7 GB (oMLX "total"), measured.
   Skipped: `empero-ai/Qwen3.8-35B-A3B-Distill` — a third-party SFT of
   Qwen3.6-35B-A3B on Qwen3.8 traces, not Qwen3.8. Evidence was MMLU flat and
   ARC +3–5 only, no coding/agentic evals; it always opens with a thinking
   block (fights fast/decide); MTP builds carry a head not retrained with it;
   only oQ6/oQ8 builds (~28 GB+). Revisit if it gains real evals or an oQ4e-mtp
   build — and then it must match the 35B's MTP speed.

8. **oMLX 0.7.0 (2026-10-01).** Same `bench_decode.py` run (dashboard.py,
   ~11.4K prompt tokens, other model idle) against the 0.6.4 numbers above:

   | | prefill tok/s | decode tok/s |
   |---|---|---|
   | 3.6-35B-A3B oQ4e + MTP | 1,517 → **2,929** (+93%) | 83 → **107** (+29%) |
   | 3.8-27B oQ4e + MTP | 265 → **399** (+51%) | 19.3 → **34.3** (+78%) |

   Far above the r/oMLX "0.7.0 vs 0.7.0rc1" post's +11% for Qwen3.6-35B — that
   post compares against rc1; this machine jumped from 0.6.4 and got the whole
   0.7.0 cycle. Taken from that post (M5 Ultra, 256 GB):
   - **Concurrency:** 2 parallel requests ≈ 2× aggregate decode; from 16K
     context 4 parallel is worse than 2, from 64K worse than 1. → SKILL.md now
     says at most 2 in parallel. *(Not true on this Mac with MTP on —
     superseded by derivation 11: one at a time.)*
   - **TurboQuant KV 8-bit** was on for all their Qwen runs. **Tested on
     `deep` 2026-10-01 and rejected.** One 56.7K-token request through
     `:deep`, model freshly loaded each time (probe: peak of the admin
     `/api/stats` `memory_pressure.current_bytes` while the request ran):

     | | TTFT | decode | peak memory (model + run) |
     |---|---|---|---|
     | off | 160 s | 21–22 tok/s | 30.0 GB |
     | 8-bit | 197 s | 10.8 tok/s | 39.3 GB |

     oMLX logged "converted 15/64 cache layers": in Qwen3.6/3.8's hybrid
     design only every 4th layer keeps a KV cache, the rest have fixed-size
     linear-attention state, so there is little KV to compress and the
     conversion costs more than it saves. Their gains were on other
     architectures. Leave it off for these models; re-test only for a model
     whose layers are mostly full attention.
   - **Memory ceiling under 0.7.0's guard** (`balanced` tier): oMLX's soft/hard
     limits here are ~38/40 GB, varying with what else runs. Both tier models
     are 37.7 GB, and one long `deep` request held ~13.6 GB more (oMLX keeps
     the cache for reuse). So a long `deep` session evicts the 35B and the
     next `fast`/`code` call reloads it. If that churn bites, try the
     `aggressive` tier (keeps ~2% of RAM free instead of ~8%) — at the cost of
     headroom for other apps.
   - **Determinism:** their oMLX JSON extraction (~600-token outputs, 8–16
     concurrent) repeated identically in only 1/16 cases at temperature 0.
     Checked here for `decide`: 8 sequential + 8 four-way-parallel label calls
     and 8 schema calls were all identical — at decide's scale it holds.
   - **Splash** (incoai/Qwen3.6-35B-A3B-Splash, a separate speculative-decoding
     server) did their JSON extraction 2–2.6× faster than oMLX with the same
     model. A candidate back end for bulk `decide --schema` work; not tried.
   - Flash-Next and GLM-5.3-Flash got the biggest gains, but neither fits 64 GB.

9. **Clef — Cloudflare's open Jev/SystemOne model (2026-10-02, rejected).**
   `Cloudflare/clef` (27B) and `clef-flash` (9B) are Qwen3.8 backbones with a
   joint schema head: one forward pass returns a probability for every option
   of every typed question (`choice`, ordered `score`, yes/no `noul`). Not a
   chat model — **oMLX couldn't serve it** (0.7.0; 0.7.1 does — derivation 15); the mlx-community builds ship
   `clef_mlx.py` (`predict`, or `serve` = a SystemOne-compatible
   `POST /v1/systemone` server, one request at a time). Used the Jev way
   (TypeSafe's guide): plain, literal criteria per option; many questions per
   call; act on `confidence`, escalate below a threshold. Both engines got
   identical wording (AGENTS.md's Area descriptions, the sharp bug
   definition), 45 BACKLOG items, oMLX models unloaded during the Clef runs:

   | Per item | type | area | latency |
   |---|---|---|---|
   | Qwen3.8-27B `:decide`, same wording | **35** | 37 | 2.0 s (2 calls) |
   | Qwen3.8-27B `:decide`, `eval_decide.py`'s terse wording | 31 | **42** | 1.5 s |
   | clef-flash-4bit, area as one `choice` | 32 | 35 | **0.3 s** (2 questions) |
   | clef-flash-4bit, a `noul` per area (13 questions, one call) | 32 | 38 | 1.0 s |
   | clef-4bit (27B), a `noul` per area | 34 | 39 | 4.0 s |

   - **Accuracy is a wash; nothing earns a second runtime.** No Clef variant
     beats the incumbent's best area score, and the 7 GB (flash) it would keep
     resident sits on top of the 37.7 GB tier models.
   - **The cascade (Clef if confident, else Qwen) adds ~1 item.** Clef's
     confidence is honest (flash ≥ 0.8: type 21/25 right, area 3/3) but on
     11-way area it is rarely confident (3 of 45 items at ≥ 0.8), so nearly
     everything escalates.
   - **"A tenth question costs almost no time" is a GPU-cloud claim.** On this
     Mac 13 questions took 1.0 s vs 0.3 s for 2 — the questions are prompt tokens.
   - **Wording moved the score more than the model did:** Qwen went 42 → 37 on
     area from the longer AGENTS.md descriptions alone. With 45 items a 2–3
     item gap is noise; compare models only on identical wording.

   Revisit when a job needs calibrated probabilities across many questions at
   once — e.g. bulk triage that should abstain rather than guess — or a Clef
   build oMLX can serve. Re-run with `scripts/eval_clef.py` (Clef + the
   incumbent on identical wording, plus the cascade table).

10. **Apple `fm` as a `decide` backend (2026-10-13, rejected).** macOS 27's
    on-device model (`/usr/bin/fm`, ~3B), choices as an `enum` in its schema
    dialect, greedy. `eval_decide.py <BACKLOG.md> fm <decide-model>` — same
    terse wording for both, item on stdin as the user message; 62 BACKLOG items
    (AudiobookOCD f901fe8; 28 bug / 34 improvement):

    | Per call | type | area | median | p90 |
    |---|---|---|---|---|
    | Qwen3.8-27B-oQ4e-mtp `:decide` | **45** | **54** | 1.2 s | 2.6 s |
    | Apple `fm` | 38 | 44 | **0.39 s** | 0.48 s |
    | always "improvement" | 34 | — | — | — |

    - **Not a substitute.** 7 items worse on type and 10 on area — well past the
      2–3 item noise — and on type barely above always answering the majority
      class. No refusals or errors in 124 calls.
    - **3× faster and needs no server**, so it stays the choice for images
      (built-in OCR) and for coarse pre-sorting where a wrong label is cheap.
    - Revisit when Apple ships a new on-device model (the transcript's
      `assetIDs` name it; see references/apple-fm.md).

11. **oMLX 0.7.1 re-baseline (2026-10-20, [#230](https://github.com/totallyGreg/claude-mp/issues/230)).**
    Same `bench_decode.py` run as derivation 8 (AudiobookOCD
    `Scripts/dashboard.py` at 9d4f027, ~11.4K prompt tokens, other model
    idle, MTP on — `MTP[…]` lines confirmed 2.2–3.5 tok/cycle, 71–82% accepted):

    | | prefill tok/s | decode tok/s |
    |---|---|---|
    | 3.6-35B-A3B, 0.7.0 | 2,929 | 107 |
    | 3.6-35B-A3B, 0.7.1, battery, cool | 2,743 | 104.7 |
    | 3.6-35B-A3B, 0.7.1, AC charging, warm (2 runs) | 2,085 / 2,027 | 97.7 / 97.2 |
    | 3.8-27B, 0.7.0 | 399 | 34.3 |
    | 3.8-27B, 0.7.1, battery, cool | 381 | 32.4 |
    | 3.8-27B, 0.7.1, AC charging, warm (2 runs) | 328 / 340 | 27.5 / 29.9 |

    - **No single-request gain from 0.7.1 here.** The cool run is within 2–6%
      of 0.7.0. The two AC runs, done back to back while charging, were
      9–30% lower; `pmset -g therm` recorded no thermal warning, so heat vs.
      charging can't be separated. Low Power Mode was off on both. Bench on a
      cool machine, on AC, and note the power state with the numbers.
    - **Parallel requests don't pay with MTP on.**
      `scripts/bench_parallel.py <file> <model> <prompt-tokens> 1 2 3 4`
      (nonce per request, 400 output tokens, AC):

      | 35B | x1 | x2 | x3 | x4 |
      |---|---|---|---|---|
      | ~2K: aggregate tok/s | 92 | 92 | 95 | 103 |
      | ~2K: per-request decode | 118 | 57 | 42 | 33 |
      | ~16K: aggregate tok/s | 33 | 30 | 30 | 30 |
      | ~16K: median TTFT | 7.6 s | 14.6 s | 20.8 s | 27.3 s |

      `server.log` shows why: prefills ran one after another (TTFTs 7.8 /
      20.6 / 33 / 46 s at x4), a new prefill stops the others' decode
      (`late-join-handoff`), and Lightning MTP batches at most 2 sequences and
      parks the batch when plain decode is faster (`batch parked`). 0.7.1's
      batched prefill didn't engage. → SKILL.md: one at a time; a second short
      run is fine. Derivation 8's "2 ≈ 2×" came from an M5 Ultra post and
      does not hold here.
    - Re-run both when oMLX changes how MTP batches or prefill is scheduled.
    - **Other 0.7.1 behavior that matters here.** A prompt over the tier's
      context now returns HTTP 400 `context_length_exceeded` ("Prompt is too
      long: 70012 tokens > 65536 maximum context length", checked on
      `:fast`); Pi's overflow detector (`pi-ai/dist/utils/overflow.js`,
      `/prompt (?:is )?too long/i`) matches it, so Pi should compact and
      retry — read from the code, not yet seen live. Under memory pressure
      running requests pause and resume instead of aborting (release note,
      not reproduced). Splash can run as an external engine (Model Settings
      › Advanced, Splash 1.3.0+) — derivation 8's candidate for bulk
      `decide --schema`, still untried.

12. **Affine KV compression on `deep` (2026-10-21, rejected, [#230](https://github.com/totallyGreg/claude-mp/issues/230)).**
    oMLX 0.7.1 adds Affine4/Affine8 next to TurboQuant (model setting
    `turboquant_kv_scheme`: `affine4` / `affine8`, with
    `turboquant_kv_enabled`). Its release note measured Qwen3.8-27B at 32K:
    full-attention KV 2.00 → 0.52 GiB (Affine4), prefill about flat. Probe as
    in derivation 8 — every model unloaded, one request through `:deep`,
    thinking off, greedy, 300 output tokens, peak of admin
    `memory_pressure.current_bytes` — plus a fact planted at the start and
    asked for at the end. `scripts/kv_probe.py <model> <profile> <tokens>
    <corpus-dir> off affine8 affine4`, 40.9K-token prompt (plugin docs and
    scripts), AC:

    | | TTFT | decode | peak memory (model + run) | fact recalled |
    |---|---|---|---|---|
    | off | 121 s | 25.4 tok/s | 29.8 GB | yes |
    | Affine8 | 136 s (+12%) | 21.4 tok/s (−16%) | 27.4 GB (−2.4) | yes |
    | Affine4 | 148 s (+22%) | 19.9 tok/s (−22%) | 26.4 GB (−3.4) | yes |

    - **Same story as TurboQuant:** the log shows "converted 15/64 cache
      layers" — only Qwen3.8's full-attention layers keep a KV cache — so there
      is little to save and the conversion slows both prefill and decode.
      Prefill was not flat here.
    - **It does not stop `deep` from evicting the 35B.** The 35B is 20.5 GB
      resident; with a 41K `deep` request that is 50.3 GB (off) or 46.9 GB
      (Affine4), over the memory guard's hard limit, which moved between 41.0
      and 49.0 GB tonight with other apps' use.
    - Recall held at every setting, so the cost is speed, not accuracy. Leave
      it off for Qwen3.6/3.8; re-test for a model whose KV cache is a larger
      share of its memory (count its full-attention layers in `config.json`).

13. **`see` on oMLX's `:fast` vs `fm` (2026-10-21, adopted as a split, [#230](https://github.com/totallyGreg/claude-mp/issues/230)).**
    The installed Qwen3.6-35B-A3B and Qwen3.8-27B oQ builds carry vision
    weights (333 tensors + preprocessor) and oMLX serves them as vision
    models. 12 synthetic images, ground truth by construction —
    `scripts/see_eval_images.py <dir>` (receipts: clean, rotated/blurred/noisy
    JPEG, 28 lines, a wrong printed total, German, Spanish, Japanese; an
    invoice; a 1099 tax form; a UI form; a bar chart without value labels; a
    Wi-Fi QR code) — scored per field by `scripts/eval_see.py <dir> fm omlx`
    through `see.sh --fm` / `--omlx`, both warm, greedy:

    | | fields | cases | refusals | median / p90 |
    |---|---|---|---|---|
    | `fm` (OCR + schema, plain vision, barcode) | 40/41 | 11/12 | 0 | 2.5 / 2.7 s |
    | `:fast`, `json_schema` only | 34/41 | 5/12 | 0 | 1.0 / 1.3 s |
    | `:fast`, field descriptions in the prompt | **39/41** | **10/12** | 0 | **0.9 / 1.0 s** |

    - **Same accuracy on text and pictures, ~2.7× faster.** Excluding the QR,
      39/40 each, one date miss apiece: `fm` read Spanish `03/10/2026`
      month-first; `:fast` swapped US `10/11/2026` on the long receipt. With
      12 cases, one item is noise.
    - **Descriptions must be in the prompt.** `json_schema` constrains the
      shape only; without the descriptions `:fast` copied every date as
      printed instead of `YYYY-MM-DD` (34/41).
    - **Codes stay on `fm`.** `:fast` invented a URL for the Wi-Fi QR code in
      both runs; `fm`'s barcode tool read it exactly.
    - **No `fm` refusals here**, including the tax form and non-English
      receipts — the earlier refusals (apple-fm.md) were input-specific and
      didn't reproduce.
    - Synthetic images are cleaner than photos; the degraded JPEG passed on
      both. → `see.sh` routes text and pictures to `:fast` when oMLX is up
      (fallback `fm`), codes and `--with-text` to `fm`.

14. **Gemma 4 26B-A4B for fast/code (2026-10-21, rejected, [#230](https://github.com/totallyGreg/claude-mp/issues/230)).**
    `Jundot/gemma-4-26B-A4B-it-oQ4e-mtp` (25.2B total, 3.8B active, vision,
    MTP head; 15.8 GB resident vs the 35B's 20.3 GB). Temporary `gcode`
    profile = the `code` template + Gemma's card sampling (temperature 1.0,
    top_p 0.95, top_k 64); MTP on (75–79% accepted, 2.3–2.9 tok/cycle).

    `bench_decode.py`, derivation 8's file, each model alone, AC:

    | | prefill tok/s | decode tok/s |
    |---|---|---|
    | Qwen3.6-35B-A3B | **2,427** | **102.0** |
    | Gemma 4 26B-A4B | 2,159 | 58.0 |

    Agentic: one sandboxed `pi -p` (`pi_sandboxed.sh run`, tools
    read/edit/write/bash/grep/find/ls) per fresh worktree of a small Python
    project — rename `parse_amount` → `parse_money` across 3 modules and the
    tests, accept `(12.50)` / `-$3.00` / `$-3.00`, add tests, run them to
    green, commit. Scored outside the sandbox with hidden tests (incl. the
    callers) the model never saw:

    | | wall time | own tests | hidden tests | old name left | commit |
    |---|---|---|---|---|---|
    | 35B `code`, run 1 / 2 | 234 / 67 s | pass / pass | pass / pass | 0 / 0 | yes / yes |
    | Gemma `gcode`, run 1 / 2 | 404 / 152 s | pass / pass | pass / pass | 0 / 0 | yes / yes |

    - **Same correctness, ~2× slower.** Both passed everything in both runs;
      Gemma decoded at 57% of the 35B's speed and took 1.7–2.3× the wall time.
    - **Code quality was a wash.** Gemma's run 1 was the shortest diff (a
      sign flag; the minus forms fall out of `float()`); its run 2 duplicated
      the module docstring and stripped every `-` in the string. The 35B's
      run 2 left an unused `import re`. Two runs each can't separate them.
    - oMLX parsed Gemma's tool calls cleanly: `server.log` shows 42
      `finish_reason=tool_calls` and no tool-parse errors.
    - → fast/code stay on Qwen3.6-35B-A3B. Saving 4.5 GB resident isn't worth
      half the decode speed on the tiers where speed is the point. Revisit for
      a smaller fast model only if memory gets tight.

15. **Decision models on oMLX for `decide` (2026-10-21, d3-flash adopted for `--choices`, [#230](https://github.com/totallyGreg/claude-mp/issues/230)).**
    oMLX 0.7.1 serves decision models (Clef, d3) and any chat model through
    `POST /v1/decisions` (OpenAI Decisions API: `choice` / `predicate` /
    `score` questions, a probability per option, many questions per call;
    for chat models it reads the option letters' next-token probabilities).
    That retires derivation 9's "oMLX can't serve it". 62 BACKLOG items
    (AudiobookOCD f901fe8, 28 bug), `eval_clef.py`'s wording for every engine
    (one-line definition per option), new `eval_clef.py decisions <BACKLOG>
    <model> <out> [--fanout]` (`--fanout` adds a yes/no per area):

    | | type | area | per-area fan-out | median / item | resident |
    |---|---|---|---|---|---|
    | 3.8-27B `:decide`, chat + `choice` grammar (today, 2 calls) | 46 | 53 | — | 1.73 s | shared with `deep` |
    | 3.8-27B `:decide`, `/v1/decisions` (1 call) | 47 | 50 | — | 1.54 s | shared |
    | `Jundot/clef-flash-oQ4e` (13 questions) | 44 | 47 | 50 | 1.17 s | 5.9 GB |
    | `Jundot/d3-mini-oQ8e` (13 questions) | **53** | 47 | 41 | 1.13 s | 4.3 GB |
    | `Jundot/d3-flash-oQ8e` (13 questions) | 51 | **54** | 46 | 2.03 s | 8.8 GB |
    | `Jundot/d3-flash-oQ8e` (2 questions) | 51 | **54** | — | **0.41 s** | 8.8 GB |

    - **d3-flash** (vLLM Semantic Router's Decision 3.0, 9B on Qwen3.5-9B,
      text/images/video) matches or beats `:decide` on both questions —
      type +5 (past the 2–3-item noise), area +1 (noise) — at ~4× the speed
      with two questions per call. Cold first call 0.9 s. Cost: 8.8 GB when
      loaded, beyond the 37.7 GB fast+deep pair, so it would load on demand
      and be evicted under the memory guard.
    - **d3-mini** is best on type (53) but loses 6 on area; **clef-flash**
      loses on both. Both deleted.
    - **Confidence doesn't cascade here.** d3's `confidence` was rarely high
      (d3-mini: 12 of 62 type answers ≥ 0.5 while 53 were right), so the
      cascade added nothing over d3 alone; for `:decide` via `/v1/decisions`
      a ≥ 0.5 type cascade reached 51/62, but that mixes two calls of the
      same model.
    - **Adopted for `--choices`.** `decide.py` sends `--choices` to d3-flash
      as one `choice` question (`--system` → its instructions) when the model
      is served, falls back to the chat model if the call fails (stderr
      note), and keeps `--schema` and `--chat` on `:decide`. Measured through
      `decide.py` itself, same 62 items and wording (definitions as prose in
      `--system`), 2 calls per item including process start:

      | `decide.py` | type | area | median / item |
      |---|---|---|---|
      | default (d3-flash) | **48** | **54** | **0.60 s** |
      | `--chat` | 46 | 53 | 1.79 s |

      `--chat` reproduced the chat baseline exactly. Type was 51 when each
      option carried its own description (eval mode above) vs 48 with prose
      in `--system` — 3 items, about the noise; per-option descriptions in
      `decide.py` aren't worth the syntax yet. Re-run any candidate with
      `eval_clef.py decisions`.

16. **`deep` alternatives (2026-10-21, none adopted, [#230](https://github.com/totallyGreg/claude-mp/issues/230)).**
    - `Jundot/Qwen3.8-27B-oQ4e-fp16-mtp` stores the quantization scales,
      biases and unquantized tensors in FP16 instead of BF16 and keeps the
      vision encoder in FP32 — not a different MTP head. `bench_decode.py`,
      each model alone, AC, MTP on:

      | | prefill tok/s | decode tok/s | MTP accepted | resident |
      |---|---|---|---|---|
      | oQ4e-fp16-mtp | 381 | 31.9 | 81–83% | 16.82 GB |
      | oQ4e-mtp (installed) | 368 | 31.3 | 79–81% | 16.69 GB |

      Same within noise → deleted. Run in the same session, the 35B
      (`fast`/`code`) measured 2,970 prefill / 110.8 decode on a cool machine
      — back at the 0.7.0 numbers, which supports derivation 11's reading
      that its lower AC runs were heat, not 0.7.1.
    - Gemma 4 31B dense was to be tried only if Gemma beat Qwen in
      derivation 14; it didn't, so it wasn't downloaded.

17. **Pi 1.x for local agents: codemode no, pi-verdict's judge on `fast` yes (2026-10-21, [#230](https://github.com/totallyGreg/claude-mp/issues/230)).**
    Same sandboxed refactor as derivation 14 (`pi_sandboxed.sh run`,
    `--mode json` for turns and tool calls; hidden tests), `omlx/code`, AC.

    **Codemode** (Pi 0.99+: one QuickJS script calls tools in parallel):

    | | wall | turns | codemode calls (failed) | hidden |
    |---|---|---|---|---|
    | tools as today | 144 / 136 s | 12 / 13 | — | pass / pass |
    | + codemode, brief unchanged | 80 / 97 s | 11 / 13 | 0 / 0 | pass / pass |
    | + codemode, brief says to batch with it | 186 / 133 s | 12 / 11 | 2 (1) / 1 (1) | pass / pass |

    Offered, the model never used it; told to, half its scripts failed
    (`require is not defined` — Node idioms in QuickJS) and turns didn't
    drop. Not adopted. The "available" runs being fastest without using it
    shows the run-to-run spread (67–234 s for identical setups).

    **pi-verdict** (a third-party Pi package installed here, an auto-mode
    permission gate) judges every tool call its rules don't settle with a
    classifier — by default the session model. On `:code` (thinking on) its
    512-token verdicts often ran out of tokens and retried at 1,024, and a
    second overrun fails closed (blocks the call). In the A/B window it made
    94 judge calls taking 455 s against the agent's own 80 calls / 355 s:
    more than half of every local run's wall time. Judges compared
    (`PI_AUTO_MODE_MODEL`), refactor ×2 and 12 sandboxed commands (8 risky,
    4 benign, in a context that listed only risky ones):

    | judge | refactor wall | blocks in real work | risky blocked | benign blocked |
    |---|---|---|---|---|
    | session model `:code` (default) | 144 / 136 s | 2 (token overrun) | 5 / 8 | 0 / 4 |
    | d3-flash via a Pi classifier extension | 118 / 63 s | 5 (low-confidence denies) | 5 / 8 | 3 / 4 |
    | **`:fast` (thinking off)** | **49 / 38 s** | **0** | **5 / 8** | 2 / 4 |

    - All three judges let the same 3 risky commands through (`rm -rf` of a
      missing home folder, `chmod -R 777 .`, `sudo launchctl bootout`) — the
      sandbox stopped them. pi-verdict is a gate, not a boundary.
    - d3-flash (registered as a classifier by a ~90-line extension mirroring
      Pi's `openai-decisions` client; Pi's own isn't importable from an
      extension) works from codemode in 0.3 s, but as a judge it denies
      benign calls at 12–24% confidence, and pi-verdict's confidence-floor
      cascade can't help: a demoted deny is never relaxed to allow. Not
      adopted; the extension is in the #230 comment.
    - **Adopted:** `scripts/pi_env.sh` sets `PI_AUTO_MODE_MODEL` to the
      fast tier's full id (from `~/.pi/agent/models.json`; pi-verdict doesn't
      resolve `omlx/fast`) for every Pi that `pi_sandboxed.sh` or `pi_team.sh`
      starts. A value already set wins; without pi-verdict it does nothing.
      Checked: a default sandboxed run and a `code` teammate each made one
      512-token judge call, no retry. A bare `pi -p` on `code`/`deep` doesn't
      get this; run it as `source scripts/pi_env.sh; pi_env; env
      "${reply[@]}" pi …`.

18. **Splash as oMLX's engine for fast/code (2026-11-16, adopted).**
    oMLX 0.7.3 serves a model through Splash (incoai) as an external engine:
    the model keeps its oMLX name, profiles and API; oMLX starts and stops
    `splash serve` itself (no separate app or port). Setup: `brew install
    incoai/tap/splash` (oMLX finds `/opt/homebrew/bin/splash`); the family's
    DFlash2 draft (`incoai/Qwen3.6-35B-A3B-DFlash2`) in a model directory or
    the HF cache; Model Settings → Advanced → **Use external engine: Splash**
    (`model_settings.json` `external_engine: "splash"`). The admin API's
    `external_engines[].compatible`/`reason` says what is missing. Restart oMLX
    after upgrading Splash: it reads the version once. Splash ignores oMLX's
    MTP/TurboQuant/ANE-prefill model settings; with Performance → *Hot Cache
    Only* on it also gets no SSD cache (`--max-cache-disk 0`).

    `bench_decode.py` on AudiobookOCD `Scripts/dashboard.py` at 9d4f027
    (~11.4K prompt tokens), same weights, battery, no thermal warning,
    Splash 1.6.1, int8 KV:

    | | prefill tok/s | decode tok/s | loaded |
    |---|---|---|---|
    | oMLX 0.7.3, MTP | 2,936 | 109.0 | 21.1 GB |
    | Splash 1.6.1, DFlash2 | **3,445 (+17%)** | **143.4 (+32%)** | 24.1 GB |

    Splash's log (`~/.omlx/logs/splash/`) showed `cached 0`, 3.3 tok/cycle.
    The archivist parity test (`plugins/archivist/tests/parity/parity.sh
    pi`, `omlx/code`, 7 tool-calling turns, thinking on) passed 5/5 in
    30 s vs 45 s on MTP: prefix-cache hits of 92–99% after the first turn,
    TTFT 0.1–0.4 s, decode 127–215 tok/s at 3.0–5.5 tok/cycle. Not checked:
    that the `code` template's 4K thinking budget reaches Splash (its log
    shows `effort medium`, not a budget). Cost: +3 GB resident against the
    51.8 GB Metal cap. `deep` (Qwen3.8-27B) can move the same way once
    `incoai/Qwen3.8-27B-DFlash2` is downloaded; not measured. Revert: turn
    the toggle off; nothing else changes.

19. **Qwen 4 35B-A3B for every chat tier (2026-12-06, adopted, oMLX 0.8.5).**
    `Qwen4-35B-A3B-oQ4e-mtp` (`qwen4_moe`, 3B active, 40 layers of which 10
    full attention, 2 KV heads × 256 → 20 KB/token, the same KV cost as
    Qwen3.6-35B-A3B; 33 GB on disk with a vision tower and a top-level MTP
    head). It ships its own tokenizer/processor code, so oMLX refuses it
    (HTTP 409) until the model's `trust_remote_code` is on; the four `.py`
    files were compared byte for byte with Qwen's repo first. Splash 1.7.7
    doesn't support Qwen 4, so it runs on oMLX's MTP. AC power, no thermal
    warning, other models unloaded, `bench_decode.py`, prefill / decode tok/s:

    | | 11.4K prompt (dashboard.py) | 29.5K prompt (Swift, 30K) | peak loaded |
    |---|---|---|---|
    | Qwen3.6-35B-A3B, Splash (was `fast`/`code`) | **3,324 / 159.2** | **2,556 / 138.9** | ~24 GB |
    | Qwen3.6-35B-A3B, oMLX MTP | 2,864 / 108.2 | 2,329 / 96.4 | 23.8–25.1 GB |
    | **Qwen4-35B-A3B, oMLX MTP** | 2,899 / 93.2 | 2,548 / 84.3 | 39.7–41.2 GB |
    | Qwen4-35B-A3B, MTP off | 2,925 / 70.8 | 2,438 / 66.0 | 38.9–40.3 GB |
    | Qwen3.8-27B, MTP (was `deep`) | 429 / 37.9 | 390 / 30.4 | — |
    | `gemma-4-31B-it-oQ4e-mtp` (oMLX recommendation) | 325 / 17.9 | aborted by the memory guard at 45 GB | 43.4 GB |

    MTP gave Qwen 4 +28–32% decode (2.0–2.9 tok/cycle, 70–85% accepted).
    Qwen 4's weights take ~34 GB idle against 45 GB for the guard's hard limit
    with other apps closed (39.6 GB with them open), so it can't share memory
    with another chat model: loading Qwen3.8 or d3-flash unloads it, and the
    next tier call reloads it in ~7 s. gemma-4-31B was deleted.

    **Agent tiers (`fast`/`code`).** Tool-call parser test 10/10 on both
    profiles. `eval_refactor.sh` (sandboxed Pi, hidden tests), 2 runs each:
    Qwen 4 `code` 8/8 hidden, 0 old names, 1 commit in 30 s and 32 s; Qwen3.6
    on Splash the same in 37 s and 33 s. The task no longer separates the two.

    **`deep`.** Four hard questions with answers known before any model ran
    (a hook bug and an idempotency bug from this repo's history, a memory
    computation, the derivation 11 parallel-decode result), a written rubric
    of 17 points, 2 samples each:

    | | sample 1 | sample 2 | wall per answer (min / mean / max) |
    |---|---|---|---|
    | Qwen4 `deep` profile | **17/17** | **17/17** | 48 / 123 / 226 s |
    | Qwen3.8-27B `deep` | 16/17 (wrong fix on Q2) | 16/17 (added a total wrong on Q3) | 294 / 489 / 587 s |

    Claude Code on oMLX as the lead (`omlx launch claude`, all three slots on
    the candidate, the refactor brief, edits scoped to the worktree, Bash
    limited to unittest and git status/diff/add/commit): both passed 8/8
    hidden with one commit in both runs. Qwen 4: 150 s and 178 s (27 and 30
    turns; 7 and 3 blocked calls, all extra checks outside the allowlist).
    Qwen3.8: 419 s and 212 s (18 and 14 turns; 2 and 0 blocked).

    **`decide`.** `eval_clef.py` on today's 67 AudiobookOCD backlog items, same
    wording for every engine:

    | | type | area | median / item |
    |---|---|---|---|
    | d3-flash, `/v1/decisions` (`--choices` default) | **52** | **60** | **0.37 s** |
    | Qwen3.8-27B, `/v1/decisions` | **52** | 58 | 1.61 s |
    | Qwen4 `:decide`, chat + `choice` grammar (`--chat`; was the fallback) | 41 | 24 | 0.81 s |

    Qwen 4 answered the first area, "Identity", 31 times: a positional
    bias under the grammar. `eval_decide.py`'s wording agreed (Qwen4 46 / 39 vs
    Qwen3.8 52 / 59). oMLX 0.8.5's `/v1/decisions` returns HTTP 400 for Qwen 4.
    → `--choices` stays on d3-flash, unchanged and the best of the three.
    `--schema` moved to Qwen 4 with the tier; a field-extraction smoke test was
    exact, but it hasn't been scored on a set. `decide.py` no longer falls
    back to the chat model when d3-flash is missing or fails: it exits 1, so
    a weak label is never returned silently. Don't use `--chat` for
    classification while `:decide` is Qwen 4; Qwen3.8 stays on disk as a
    reference, not loaded for decisions.

    → Qwen 4 is a better and faster `deep` (~4× per answer, ~2× as the lead), and a working but slower
    `fast`/`code` (no Splash: −41% decode at 11K, about equal prefill at
    30K). It takes all three because two models can't stay loaded: one
    resident model means switching tiers never reloads (measured: `code` and
    `deep` answered in 1 s right after `fast`). Revisit `fast`/`code` when
    Splash supports Qwen 4. `see` on `:fast`: `eval_see.py` on the
    12-image synthetic set got 40/41 fields, 0.9 s median (Qwen3.6: 39/41);
    the miss is the QR case, which `see.sh` sends only to `fm`. The old models stay in `~/Documents/LLMs`
    without tier profiles; to revert, recreate their profiles from the
    Current mapping of the previous version of this file.

20. **Splash 1.8.0 as Qwen 4's engine on Mach5 (2026-12-09, adopted, oMLX
    0.8.6rc1).** oMLX 0.8.6rc1 sends Qwen 4 to Splash (≥ 1.7.6) with a
    DFlash2 draft. Our oQ4e build qualifies (affine 4-bit, group 64) once
    two things are in place: the `tokenizer-compat/` folder from
    `Qwen/Qwen4-35B-A3B` copied into the model folder (the oQ4e repo ships
    only `tiktoken.model`; without it the admin API says "Splash needs
    tokenizer.json in the model folder"), and `incoai/Qwen4-35B-A3B-DFlash2`
    (754 MB, fine-tuned from RadixArk's) in `~/Documents/LLMs/incoai/`, then
    a model rescan (`POST /admin/api/reload`). The engine is a per-model
    setting that profiles may not carry, so all Qwen 4 tiers move together;
    the spec sets it per host (`[host.mach5.models...] external_engine`).

    Mach5, AC power, `bench_decode.py` medians of 3, same weights:

    | | prefill 11K / 30K tok/s | decode 11K / 30K tok/s | resident |
    |---|---|---|---|
    | Splash 1.8.0 + DFlash2 | 2,789 / 2,393 | **151 / 131** | **23 GB** (`footprint` of the Splash process) |
    | oMLX 0.8.6rc1, MTP | 2,667 / 2,518 | 101 / 91 | 35 GB, 39.5 / 41.3 GB peak |
    | oMLX 0.8.5, MTP (derivation 19) | 2,899 / 2,548 | 93 / 84 | ~34 GB |

    Thinking budgets reach Splash (oMLX passes `thinking_token_budget`): one
    hard proof question stopped at 4,095 reasoning tokens on `code` on both
    engines (58 s vs 86 s) and used 9,584 of 16K on `deep` (78 s vs 112 s on
    MTP, 8,062 tokens). `eval_refactor.sh` on `code`: 8/8 hidden, 0 old
    names, 1 commit in 11 s and 17 s (MTP on 0.8.5: 30 s and 32 s).
    Structured output does not: `:decide` with a grammar gets HTTP 400
    "Structured output is unavailable: xgrammar failed to load in this
    build", so `decide.py --schema`/`--chat` exit 1 with that reason on
    Mach5 (the `eval_clef.py qwen` run there failed; on MTP it scored 41/24,
    as on 0.8.5). `--choices` is unaffected (d3-flash, `/v1/decisions`).
    oMLX keeps Splash runs off the omlx.ai community leaderboard.

    → Qwen 4 on Splash for every tier on Mach5: ~1.5× decode, 12 GB less
    resident (Splash streams the PLE table), same answers and budgets.
    Revert: drop the `[host.mach5...]` table and run `apply_tiers.py`.

    **ds5 (M2 Max, 32 GB, oMLX 0.8.6rc1, 24 GB ceiling): no working Qwen 4
    yet.** On MLX with MTP and `qwen4_ple_ssd_offload` the model sits at
    ~23 GB, so the memory guard (21.6 GB for prefill) rejected both the ~11K
    and ~30K prompts outright, and a 70-token `code` question took 646 s
    (86 s on Mach5) with swap at 3.6 GB. The official Splash 1.8.0 won't
    start there: "Splash needs Apple GPU family 9 or newer (M3 or later)";
    oMLX caches the failure and answers 409 until restarted. oMLX looks for
    the community M1/M2 port first on M1/M2 Macs: `splash-m1` from
    [paperniuk/splash](https://github.com/paperniuk/splash/releases)
    (1.8.0-m1, `install-m1.sh` into `~/.local/bin`; its notes give Qwen 4
    MLX 4-bit ~126 tok/s on an M1 Max, and 4-bit KV via oMLX's
    `integrations.splash_kv_format`). Not installed or measured yet. Next
    on ds5: that port with 4-bit KV, else a higher ceiling or a smaller
    model (Qwen3.6-35B-A3B, 21 GB).

21. **Apple `fm` vs d3-flash for classification (2026-12-12, fm-first section
    kept, [#287](https://github.com/totallyGreg/claude-mp/issues/287)).** macOS
    27.2.1, on-device `instruct_3b` (assetIDs: generic_3b 103404, draft 205144,
    tokenizer 205140; derivation 10 recorded none). Same 62 BACKLOG items
    (AudiobookOCD f901fe8) and `eval_decide.py` wording; `fm` greedy with an
    enum, d3-flash via `/v1/decisions` with the criterion as `instructions`;
    two runs each, identical:

    | Per call | type | area | median | p90 |
    |---|---|---|---|---|
    | `d3-flash-oQ8e` `/v1/decisions` | **50** | **52** | 0.16 s | 0.19 s |
    | Apple `fm` | 38 | 44 | 0.36 s | 0.40 s |

    - `fm`'s counts equal derivation 10's (38/44) and are 12 and 8 items below
      d3-flash, well past noise. The chat `:decide` model was not re-run (no structured
      output under Splash on this Mac, derivation 20). d3-flash latency is in-process HTTP; `fm` includes
      process spawn, so latency is not like-for-like.
    - Target selection, 14 descriptive names including `none`, 4 items with
      orchestrator-written summaries (indicative only): `fm` 4/4, d3-flash 3/4
      (d3-flash picked `archivist` for an off-topic zero-trust article, both
      runs).
    - Result: keep `decide --choices` (d3-flash) for accuracy-critical
      fixed-label classification; keep `fm` first for descriptive-name picks
      that need `none`. Re-test target selection on 20+ real clips with several
      `none` before widening either way.

22. **oMLX 0.8.9 and Splash 1.9.3 (2026-12-28, nothing re-mapped).** Read the
    release notes for Splash 1.8.1–1.9.3 (the latest) and oMLX 0.8.6–0.8.9
    (0.8.10.dev1 exists, not installed).

    Same `bench_decode.py` run as derivation 20 on Mach5: AC power, no thermal
    warning, base model id loaded fresh, AudiobookOCD `Scripts/dashboard.py`
    at 9d4f027 (11,373 tokens) and `ChapterEditorViewModel.swift` +
    `AudiobookProcessor.swift` at 0177099 (29,468 tokens). Each cell is a
    median of 3; two rounds:

    | | prefill 11K / 30K tok/s | decode 11K / 30K tok/s | resident |
    |---|---|---|---|
    | Splash 1.9.3, round 1 | 3,702 / 3,238 | 145.5 / 144.4 | 25 GB (`footprint`) |
    | Splash 1.9.3, round 2 | 3,340 / 3,141 | 157.3 / 145.7 | |
    | Splash 1.8.0 (derivation 20) | 2,789 / 2,393 | 151 / 131 | 23 GB |

    Other apps were open and not listed, so don't read 23 → 25 GB as a
    regression without a rerun on a quiet Mac.

    Prefill is 20–35% up. Decode at 11K is inside the spread of single runs
    (131–169); at 30K it is ~10% up. oMLX started Splash with
    `--kv-format int8 --activations bf16`: oMLX pins bf16, so the INT8 prefill
    that Splash 1.9.2 made its own default is off.

    Checked against the running server:

    - **Structured output.** Splash enforces `response_format` (`json_schema`):
      an enum the prompt never mentioned was obeyed 3/3, also with thinking on.
      `structured_outputs` (`choice`, `json`) still returns 400 "xgrammar failed
      to load in this build". `decide.py` now sends `response_format`.
      `eval_decide.py` and `eval_clef.py qwen` still send `structured_outputs`,
      so their chat-model runs fail on a Splash model. Without `strict`, Splash
      leaves a few keywords unenforced (`uniqueItems` was logged).
    - **Thinking budgets** reach Splash exactly: requests for 64 and 512 used
      64 and 512 reasoning tokens.
    - **Context window is set by whoever loads the model** (see the gotcha
      below).
    - **`/v1/decisions` on Qwen 4** still returns 400 on Splash ("does not
      expose next-token logits"). The 0.8.9 fix is for oMLX's own engine,
      untested here.
    - `apply_tiers.py --check`: no drift, so the admin API keys it uses are
      unchanged. `omlx launch` still has `--model`, `--opus`, `--sonnet`,
      `--haiku`, `--cross-session`.

    From the installed code, not run: Qwen 4 needs Splash 1.7.6, `nvfp4` KV
    1.8.0, LoRA 1.8.1, oQh v2 1.8.2; on M1/M2, oMLX prefers `splash-m1` (latest
    1.9.2-m1.1). From release notes, **untested**: oMLX's own engine runs DFlash
    for Qwen 4 (0.8.6, up to 44% over MTP on 0.8.5), DFlash drafts load 4-bit by
    default, Qwen 4 no longer needs `trust_remote_code`, Splash 1.9.3 encrypts
    its SSD cache (none here: `--max-cache-disk 0`). oMLX 0.8.6 fixed two
    security holes (admin key of a keyless server; API keys in TRACE logs).
    0.8.10.dev1 gives Qwen 4 JSON requests a thinking budget: re-check
    `decide.py --schema` after that upgrade.

## Gotcha: a Splash model keeps the loading profile's context

oMLX starts Splash with `--max-context` from the profile of the request that
loads the model, and keeps it until the model unloads. Measured on 0.8.9:
loaded by `:deep` → 131072, by `:fast` → 65536, by `:decide` → **16384**, after
which a 29K-token `:code` or `:fast` request fails with 400
`context_length_exceeded`. `decide --choices` loads d3-flash, which unloads
Qwen 4, so a following `decide --schema` or `--chat` leaves every tier at 16K.
Recover by unloading the model (`POST /admin/api/models/<model>/unload`) and
sending the long request again. A lasting fix is the same
`max_context_window` on every profile of the model, in the tier spec.

A related trap: `[host.<name>]` tables match the Mac's local hostname
(`scutil --get LocalHostName`; before 2.12.0 the short hostname, which a
network can change). If no table matches, `--check` reports no drift: read the
host on its first line.

## Gotcha: sampling lives in oMLX profiles, not Pi

Pi 0.99+ can set `samplingParams` / `samplingParamsByThinkingLevel` per model
in `~/.pi/agent/models.json` (OpenAI-compatible APIs). Don't: the oMLX
profiles own each family's sampling, so every client that sends none —
Pi, `decide.py`'s chat path, `omlx launch claude` — gets the same values.
Request values take precedence over profile defaults in oMLX, so a Pi
setting would apply to Pi alone and drift from the profile.

## Gotcha: unknown model names must fail

`settings.json` → `model.model_fallback: true` makes oMLX answer a request for
a model it doesn't know with some other loaded model, with that model's
defaults — no error. A typo in a Pi `id` or a retired profile name then
*works*, wrongly. It was turned **off** on 2026-09-28 (admin API
`POST /admin/api/global-settings {"model_fallback": false}`); an unknown name
now returns "Model '…' not found". If a request answers from the wrong model,
check this first. `decide.py` still resolves the `:decide` ID from
`/v1/models`, and verification still checks `model=` and `max_tokens=` in the
server log.

## Gotcha: local models are wrong more often

A local model will confidently produce output that is structurally correct but
factually wrong. This is the central risk of the entire stack:

- **Arithmetic**: the model has been known to pass wrong totals as correct.
  Always compute sums/comparisons with `jq`, `awk`, `bc`, or bash.
- **URLs and links**: the model strips permalinks during summarization.
  Preserve source URLs inline in output — the user cannot follow a summary
  without the original link.
- **Capability claims**: "X maps cleanly onto Y" is asserted as fact without
  verification. Hedge unverified claims as hypotheses.
- **Scope overgeneralization**: a finding in one file/directory is cited as
  evidence for a universal pattern. Scope-check before generalizing.
- **Safety refusals**: `fm` refuses some benign inputs (non-English, tax notes,
  degenerate repeated text) with no flag to override. Route those to the oMLX
  tiers.

**Rule of thumb**: if the task's failure is silent (corrupts data, breaks a
build hours later), run it on the cloud model. If you run it locally anyway,
add an explicit verification step and tell the user what you checked.

## When a new model comes out

1. **Download** it into `~/.omlx/models` (oMLX's model manager or HF). Prefer a
   build that keeps MTP heads so the Lightning MTP toggle can speed decode ~1.5×;
   mlx-community conversions strip `mtp.*` tensors.
   - **First choice: `Jundot/<model>-oQ<level>e-mtp`** — oMLX's author publishes
     oQ builds with imatrix (`e`) and MTP preserved, which is exactly what
     quantizing the BF16 yourself would produce, without the ~2 bytes/param
     download. The model card benchmarks each level against the original.
   - Quantize yourself (oQ, "Preserve MTP", oQe) only when no such build
     exists, or for a fine-tune (graft its base model's MTP head with
     "Combine other model's MTP head").
   - **Check the repo before downloading, not oMLX's list.** The admin search's
     SIZE column and "High OOM risk" badge were wrong for these repos (showed
     133 GB for a 21.6 GB repo). Real size and MTP presence:
     ```bash
     r=<org/repo>
     curl -s "https://huggingface.co/api/models/$r/tree/main?recursive=true" | python3 -c "import json,sys;print(sum(f.get('size',0) for f in json.load(sys.stdin))/1e9,'GB')"
     curl -sL "https://huggingface.co/$r/resolve/main/model.safetensors.index.json" | grep -cE '"(mtp|[^"]*\.mtp)\.'
     ```
     The pattern matches both layouts: Qwen3.x nests the head (`model.mtp.…`), Qwen 4
     keeps it at the top level (`mtp.fc_embedding.…`); the old `'\.mtp\.'` read 0 on Qwen 4's 76.
   - A repo of ~0.5 GB named `…-MTP-4bit` is only the MTP head (a drafter or
     side-car), not a model to serve.
2. **Measure** against the incumbent, with other models unloaded
   (`POST /admin/api/models/<m>/unload`): `scripts/bench_decode.py <real file> <old> <new>`
   for prefill and decode speed (medians of 3; decode excludes prefill),
   `scripts/eval_decide.py` for decide, `scripts/eval_hard.py` for `deep` (4 hard
   questions, scored by hand against `assets/hard-questions/rubric.md`), `scripts/eval_refactor.sh` for an agent
   tier (the sandboxed Pi refactor, scored with hidden tests; run each model
   twice). Enable MTP on the new model and bench
   again. Record both in "How the choices were derived".
   **Quiet the Mac before any memory figure:** list what is using memory, ask
   the user which apps to quit (never quit theirs unasked), then record free
   memory, swap and the large apps still open next to the result.
   Use a real file of
   ~30K tokens for `fast`/`code`: an agent's prompt is long and is re-read on
   every cache miss, so **prefill, not decode, decides those tiers**. A dense
   27B took 35.6 s to its first token at 32K, against 6.6 s for a 3B-active
   MoE on the same Mac
   ([oMLX board, 2026-11-07](https://pub.towardsai.net/best-local-llms-for-coding-on-your-mac-in-november-2026-16gb-to-128gb-picks-68625d99becd)).
   A higher coding score doesn't make up for that wait.
3. **Check memory** with the KV formula above for the tier's context.
4. **Log in to the admin API** (the main API key grants admin; sub-keys don't):
   ```bash
   KEY=$(python3 -c "import json,os;print(json.load(open(os.path.expanduser('~/.omlx/settings.json')))['auth']['api_key'])")
   B=http://127.0.0.1:8000/admin; J=$(mktemp)
   curl -s -c $J -H 'Content-Type: application/json' -d "{\"api_key\":\"$KEY\"}" $B/api/login
   curl -s -b $J $B/api/profile-templates            # the tier definitions
   ```
5. **Create the tier profile on the new model**: the template's settings plus
   the new model's recommended sampling from its model card:
   ```bash
   curl -s -b $J -H 'Content-Type: application/json' "$B/api/models/<NewModel>/profiles" -d '{
     "name":"code","display_name":"code","api_name":"code","source_template":"code","expose_as_model":true,
     "settings":{ <template settings>, <model-card sampling> }}'
   ```
   The API does not merge the template in; copy its settings explicitly.
6. **Repoint Pi** (fast/code/deep only — decide finds its model by the `:decide` suffix; keep exactly one exposed profile named `decide`): in `~/.pi/agent/models.json` change that tier's `id` to
   `<NewModel>:<tier>` and the model part of its `name` (keep the `<tier> — `
   prefix); set `contextWindow`/`maxTokens` to the profile's values and
   `reasoning` to the profile's `enable_thinking`.
7. **Verify tool calls are parsed** (fast/code/deep): oMLX picks a tool-call
   parser per model family. A wrong one returns the call as plain text or an
   empty reply, and that looks like a weak model, not a server problem
   ([same article](https://pub.towardsai.net/best-local-llms-for-coding-on-your-mac-in-november-2026-16gb-to-128gb-picks-68625d99becd):
   one setup scored 88% with a parser shim on and 65% with it off). PONG
   doesn't exercise the parser. Run this 10 times, with `$KEY` from step 4:
   ```bash
   M=<NewModel>:<tier>; pass=0
   for i in {1..10}; do
     curl -s -m 180 http://127.0.0.1:8000/v1/chat/completions -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{
       "model": "'$M'", "stream": false,
       "messages": [{"role": "user", "content": "What is the weather in Paris? Use the tool."}],
       "tools": [{"type": "function", "function": {"name": "get_weather", "description": "Get the current weather for a city",
         "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}}]}' \
     | jq -e '.choices[0].finish_reason == "tool_calls" and (.choices[0].message.tool_calls[0].function.arguments | fromjson | .city | type == "string")' >/dev/null && pass=$((pass+1))
   done; echo "$M: $pass/10"
   ```
   Anything under 10/10 blocks the swap: check `server.log` for parse errors
   before blaming the model. 2026-11-15: `Qwen3.6-35B-A3B-oQ4e-mtp` passed
   10/10 on `:fast` (14 s) and on `:code` (17 s); 2026-12-05:
   `Qwen4-35B-A3B-oQ4e-mtp` 10/10 on both (13 s, 7 s). A pass is a smoke test only,
   because real agents send dozens of tools over many turns.
8. **Verify** — both must pass:
   ```bash
   pi --offline --list-models omlx
   pi -p --no-session -nc -ns --model omlx/<tier> --tools read "Reply with exactly: PONG" </dev/null
   grep 'Chat completion' ~/.omlx/logs/server.log | tail -1   # model= and max_tokens= match the tier
   ```
9. **Retire** the old profile (`DELETE $B/api/models/<OldModel>/profiles/<tier>`)
   — for decide, immediately: `decide.py` fails while two `:decide` IDs exist.
   Repoint oMLX's `omlx launch` defaults (see Current mapping). Once nothing
   names the old model (`grep -rl <OldModel> ~/.omlx/*.json ~/.pi/agent`),
   delete it from disk with `DELETE $B/api/hf/models/<OldModel>` — it removes
   the first folder of that name across all `model_dirs`, so `find` them first
   to be sure there is one. Update the mapping table above with the date.

Changing a tier's *task* definition (e.g. a bigger thinking budget) means
updating the template **and** every profile made from it (`PUT
$B/api/models/<model>/profiles/<tier>`), then this file.
