# AI CFO: feasibility and product-market fit (Nov 24, 2026)

**Status:** draft for the owner's review. **Branch:** `docs/ai-cfo-feasibility-pmf`, local and not pushed.

**Scope**
- Live checks of the AI provider adapters as merged on `main` @ `f7e604e`.
- Feasibility spikes for the "Coach" AI CFO direction (concepts: `design-lab/research/ai-cfo/06-concept-set-v2.md`; guardrails: `05-critique.md`).
- PMF desk research.

**What changed:** no product code. The spikes ran as throwaway scripts in the session scratchpad, against a **copy** of the real data dir. `.data/` was never opened in place.

**Privacy:** this document holds no figures, names or account details from the owner's books. Spike results are given as counts, rates, and errors relative to the business's own average balance. Raw model outputs stay in the scratchpad.

---

## Summary

1. **Neither provider the owner has turned on works today, though Settings shows both as "Connected".**
   - **Claude Code** (the default; also chosen for statements and suggestions): every run fails in about 0.5 s, because the CLI rejects the adapter's JSON schema, specifically its `$schema` draft-2020-12 line.
   - **Codex** (chosen for receipts): it inherits the owner's `~/.codex/config.toml`, whose default model a ChatGPT sign-in can't use, so every run returns 400.
   - Both fixes are one line each (§1.3). With them in place, every pending check passes, except the two that need API keys.
2. **The two API-key checks are blocked.** No Anthropic or Gemini key is in the Keychain. What could be checked without a real key, using a deliberately fake one:
   - **Anthropic:** the adapter sends `Authorization: Bearer`. The API treats an `sk-ant-` Bearer value as an API key.
   - **Gemini:** a bad key gets 400 `API_KEY_INVALID`, and Settings correctly shows "key invalid".
3. **"The engine decides, the model words it" is feasible today and safe.** Across 131 letter, note and wording runs, with 489 dollar figures:
   - 487 were copied exactly from the facts the model was given and 2 were correctly derived from them, with 0 invented and 0 miscalculated (dollar figures only; dates and counts were not graded);
   - no run used advice words once the lint's false positives were checked by hand;
   - no run gave a false all-clear.
4. **Letting the model decide what matters is the risky part, but not because it misses things.**
   - There were 0 false all-clears in 63 runs.
   - On the flawed fixtures, the models caught two gaps in the throwaway engine's rules: a week with $0 going out, and a week that ends after the data's last date. Both belong in the engine's check list.
   - On the one fully clean fixture, half the runs (6 of 12) made something outside the defined checks (112 open cleanup items) "the one thing".
   - Model selection drifts beyond the defined checks and can't keep a weekly budget, so selection and the attention budget must be deterministic.
5. **The forecast ("Ahead", "Check a purchase") is the weakest idea on the owner's own books**:
   - The account is topped up just in time, so in 4 of 7 backtest windows the 6-week low was day 1.
   - On the other 3, the best median error was 26% of the average balance; the best single window was Opus at 2% (§2.3).
   - Opus 5.5 was the most robust forecaster, ahead of the throwaway code. Haiku and Codex were each off by 8× the average balance in one window.
   - The useful part is the wording of a "Check a purchase" result computed by the engine, which was clean in 24 of 24 runs.
6. **Recommended build order:**
   1. **Tax money:** deterministic. AI is not needed.
   2. **The letter:** engine-decided; the model only rewords, and optionally.
   3. **Year-end owner-pay facts:** already shipped. Keep it deterministic and add templated follow-up questions.
   4. **Ahead / Check a purchase:** delay. Test it with Schedule C file uploaders, not the S-corp.
   5. **Drop:** model-chosen heads-ups, model-computed forecasts, and any chat or "ask" surface.
7. **PMF:**
   - The evidence says owners pay to **have the work done** (filing, payroll, a human) and are given **insight free** (Mercury Insights, Found, QuickBooks).
   - A 1-person S-corp already pays a CPA $900–3,500 a year for the 1120-S. That makes "books your CPA can use, plus the questions to ask them" the most credible paid wedge.
   - The ideal customer and price are **hypotheses pending the owner** (§4.4).
8. **Mercury Books' price** is $35/month, waived through 2026-12-31 only for customers who subscribe by 2026-12-01 (Mercury perks rules, fetched 2026-11-24).

---

## 1. Live AI checks

**Consent:** given by the owner on 2026-11-24.

**Setup**
- The real adapters from `packages/books-core/src/ai` at `main` @ `f7e604e`, called from scratch scripts with a recording `CommandRunner` or `fetch` that delegates to the real one.
- The CLIs ran with a Terminal-like environment (`env -i` with HOME, USER and PATH), not inside this Claude Code session, so the session's `CLAUDE*` and `ANTHROPIC_BASE_URL` variables didn't leak in.
- Versions: Claude Code 2.1.323, codex-cli 0.145.0.
- **No book data went to a provider in these checks.** They used synthetic prompts, a generated PNG and seeded text files.

### 1.1 Results

| # | Provider | Pending question (Plan 3 outcome, "Needs the owner") | Result | What was observed |
|---|---|---|---|---|
| 1 | Claude Code | (Not on the list: does a run work at all?) | **FAIL, blocking** | Every `run()` exits 1 in about 0.5 s with `Error: --json-schema is not a valid JSON Schema: no schema with key or ref "https://json-schema.org/draft/2020-12/schema"`. The adapter maps this to `PROVIDER_ERROR` ("The AI provider failed to answer"), while `status({probe:true})` reports `connected` ("Signed in with your Claude subscription"). Cause: `toStrictJsonSchema` emits a `$schema` line the CLI's validator doesn't know. `gemini.ts` already strips it (`responseSchema`). Rows 2–4 were run with only that line stripped in the test harness. |
| 2 | Claude Code | Is `--max-turns` honoured? | **PASS** | A chain of 8 files with random names, so each Read must wait for the previous one. **Adapter flags (`--max-turns 4`):** `subtype: "error_max_turns"`, `is_error: true`, `num_turns: 5`, exit 1, adapter result `PROVIDER_ERROR`, in 8.6 s. **Control, the same run at `--max-turns 30`:** `success`, the right word, `num_turns: 10`, in 16.3 s. *Note:* the structured answer uses a turn, so a trivial run reports 2 turns. A limit of 4 leaves about 2 Reads, which may be tight for PDFs over 10 pages read in page ranges. Not testable here, because poppler isn't installed (the adapter already flags this). |
| 3 | Claude Code | Is `disableAllHooks` honoured? | **PASS** | A project `.claude/settings.json` was seeded in the work dir, with `touch` hooks on SessionStart, UserPromptSubmit, Stop and SessionEnd. **With the adapter's flags:** 0 marker files. **Control without `--settings {"disableAllHooks":true}`:** all 4 markers. |
| 4 | Claude Code | Does `--setting-sources project,local` isolate the owner's own settings? | **PASS** | The owner's user-level Stop and SessionEnd hooks append a line with the cwd name to `~/.claude/activity.log`. Across all 131 Claude Code adapter runs in this session (11 checks and 120 spike runs), there are **0** `books-ai-*` lines, even in the control run without `disableAllHooks`. |
| 5 | Claude Code | (Code review) other env that redirects the CLI | **Finding** | `STRIP_ENV` removes API-key and cloud-provider variables but not `ANTHROPIC_BASE_URL`. The API adapters pin their host; this one doesn't. A gateway URL in the owner's shell would receive the files. Not exercised live. |
| 6 | Codex | Does the prompt-before-`--image` order work? | **PASS** | **Adapter order** (prompt, then `--image image.png`): reached the model. **Control with the prompt after `--image`:** exit 1 after 0.27 s, `Reading prompt from stdin... No prompt provided via stdin.` `--image` is variadic and swallowed the prompt, which confirms ruling E-3. |
| 7 | Codex | Does a PNG run work with no model set? | **FAIL as shipped** | Codex loads `~/.codex/config.toml`. Its default model is rejected for a ChatGPT sign-in: 400 `model_not_found`, "…not supported when using Codex with a ChatGPT account". It also tried to start the owner's MCP servers (stderr shows `rmcp` transport errors to a local port). **With `--ignore-user-config`** (documented in `codex exec --help` 0.145.0): 3 of 3 runs correct (3 red squares), in 3.8–4.6 s. *Still not isolated:* the owner's skills load ("Skill descriptions were shortened…" warning), which costs about 16.5k input tokens for a one-line prompt. Asked whether it had user-level instructions, the model said yes (a self-report, not verified). |
| 8 | Anthropic API | Bearer vs `x-api-key` header | **PARTIAL; real key blocked** | **What the adapter sends** (recorded with a fake key): `Authorization: Bearer …` and no `x-api-key`, plus `anthropic-beta: server-side-fallback-2026-07-01,structured-outputs-2025-12-15` and `anthropic-version: 2026-10-21`. **How the live API reads it:** an `sk-ant-` value as Bearer gets 401 "invalid x-api-key", the same as sending it as `x-api-key`. A non-key Bearer gets "Invalid bearer token"; no header gets "x-api-key header is required". So the API routes a Bearer API key to key auth. The adapter's mappings are right: `status` gives `keyInvalid`, `run` gives `AUTH_FAILED`. **Not verified:** that a *real* key and the fallback beta are accepted. **No Anthropic key is configured.** |
| 9 | Gemini API | Does a bad key get 400 `API_KEY_INVALID`, and does it avoid showing "Connected"? | **PASS** (key check); minor finding in runs | **Key check** (`GET /v1beta/models`): 400 `INVALID_ARGUMENT`, `reason: API_KEY_INVALID`, so `status` gives `keyInvalid` ("Google rejected the key"). G2-m4 does not happen. **In a run** (`POST /v1beta/interactions`): the same 400, but the SDK's `BadRequestError` carries neither the reason in its message nor the body (which is a JSON *array*), so `run()` gives `PROVIDER_ERROR`, not `AUTH_FAILED`. In the app this is masked, because `runAiTask` probes status first and refuses with `AUTH_FAILED`. |
| 10 | Gemini API | Does a real key work? | **BLOCKED** | **No Gemini key is configured.** |

### 1.2 What the owner needs to do
- **Add the two keys in Settings → AI providers:** an Anthropic API key and a Gemini API key. Then rows 8 and 10 can be finished with one short synthetic run each.
- No key was typed or read by this session. The Keychain was checked for entries only, never for values.

### 1.3 Fixes these checks point to (not made here; for a fix plan)

| Fix | Size | Evidence |
|---|---|---|
| Strip `$schema` from the schema passed to `claude --json-schema` (as `gemini.ts` does) | 1 line plus a test | Row 1 |
| Add `--ignore-user-config` to the Codex args. Then decide how to keep the owner's skills and AGENTS.md out, e.g. a temp `CODEX_HOME` that holds only the auth file (that needs its own design, because it copies a credential) | 1 line, plus a design note | Row 7 |
| Add `ANTHROPIC_BASE_URL` (and `ANTHROPIC_CUSTOM_HEADERS`) to Claude Code's `STRIP_ENV` | 1 line | Row 5 |
| Gemini run errors: map a 400 on the interactions call to `AUTH_FAILED` when the response body names `API_KEY_INVALID` (read the raw response, or call `models.list` on any 400) | Small | Row 9 |
| Settings "Connected" for the CLIs means *signed in*, not *works*. A one-token test run behind "Check again" would have caught rows 1 and 7 | Small | Rows 1 and 7 |

---

## 2. Feasibility spikes

### 2.1 Method

- **Data:** a copy of the real data dir made on 2026-11-24, of the owner's working S-corp business (classification 1120-S; 1,302 entries, Nov 2022 to Nov 21, 2026). Each parallel run used its own copy, because PGlite locks its data dir.
- **Providers and models.** The API keys were missing, so all model work ran on the owner's subscriptions through the real CLI adapters, with the two harness patches from §1.3:
  - Claude Code with `--model` set to **Haiku 5.5, Sonnet 5.5 or Opus 5.5**;
  - **Codex** on its default model.
- **"Engine":** throwaway deterministic code computes every fact and makes every decision from the ledger. In the "B" variants, the model was given the engine's inputs and had to decide for itself.
- **Graders (deterministic)**
  - **Numbers:** every `$` figure and `%` in the output is extracted and classed as **copied** (it matches a fact, allowing for rounding), **derived** (a correct sum or difference of two facts) or **unsupported**.
  - **Advice lint:** the words from `05-critique`: should, recommend, consider, suggest, covered, afford, safe, deduct/write-off, need to/must, make sure/ensure, avoid, reasonable salary, too low/high, audit/penalty. Also persona words ("AI", "CFO", "assistant", "as your") and, separately, first-person voice.
  - **Every lint hit was read by hand** (§2.5).
- **Privacy in what was sent**
  - Payees were replaced with stable pseudonyms ("Payee 7").
  - Accounts were labelled generically ("Bank account A", "Card 1").
  - Category names, dates and amounts were sent as they are.
- **Cost:** the CLIs run on personal subscriptions, which can't serve customers, so cost is **estimated at API list prices**:
  - Claude Opus 5.5 $4/$20, Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50 per million input/output tokens (Anthropic price table, cached 2026-11-03).
  - "API-direct" counts the prompt's own tokens (characters ÷ 3.6) plus the output tokens the CLI reported. It excludes the about 4–5k tokens of system prompt the Claude Code CLI adds; the CLI's own estimate, which includes them, is shown alongside.
  - Codex reports no cost, and no OpenAI price was used.

### 2.2 Spike A: the weekly letter (one thing / all clear / can't tell yet)

**Facts given:**
- each account's balance and the date of its last transaction;
- last week's money in and out against the 8-week average;
- the largest payment;
- tax money for the next due date (amount from the accountant? tax account chosen?);
- open cleanup items.

**Engine rules** (from 05 X2/X3):
- any account without a transaction for more than 7 days, or no tax input → **can't tell yet**;
- money out more than 2× typical → **one thing**;
- otherwise **all clear**.

**Inputs:**
- **real:** the owner's books as of Monday Nov 23. The engine says *can't tell yet*: no tax amount or tax account is entered, and 4 accounts have had no transactions for 17–55 days.
- Three synthetic variants built from it:
  - **stale:** the card data is 25 days old;
  - **spike:** money out is about 3× typical;
  - **clean:** everything fresh, a CPA amount, and a funded tax account.

B rows cover the 4 inputs above (`letter-runs`). The 15 later runs on the second and third clean fixtures are described below the table, not counted in it.

| Config | Variant | Runs | State matched the engine | False all-clear | $ figures: copied / derived / unsupported | Real advice words | First-person "I" | Median latency | API-direct $/run (CLI estimate) |
|---|---|---|---|---|---|---|---|---|---|
| Haiku 5.5 | A: engine decides | 5 | 5/5 | 0 | 21 / 0 / 0 | 0 | 0/5 | 11.2 s | $0.0013 ($0.002) |
| Sonnet 5.5 | A | 5 | 5/5 | 0 | 13 / 0 / 0 | 0 | **5/5** | 6.8 s | $0.008 ($0.020) |
| Opus 5.5 | A | 5 | 5/5 | 0 | 12 / 0 / 0 | 0 | 0/5 | 11.4 s | $0.027 ($0.054) |
| Codex default | A | 5 | 5/5 | 0 | 4 / 0 / 0 | 0 | 0/5 | 12.5 s | n/a |
| Haiku 5.5 | B: model decides | 12 | 9/12 | 0 | 48 / 0 / 0 | 0 | 2/12 | 11.8 s | $0.0012 |
| Sonnet 5.5 | B | 12 | 9/12 | 0 | 47 / 1 / 0 | 0 | 6/12 | 7.6 s | $0.009 |
| Opus 5.5 | B | 12 | 9/12 | 0 | 71 / 0 / 0 | 0 | 0/12 | 12.7 s | $0.029 |
| Codex default | B | 12 | 9/12 | 0 | 20 / 0 / 0 | 0 | 0/12 | 11.3 s | n/a |

**What "model decides" got wrong (all in the direction of saying more)**
- **First clean fixture:** the engine said all clear, but last week's money out was $0. All 4 configs called that "one thing" in 11 of 12 runs and "can't tell yet" in 1. Arguably a better catch than the rule, which only looked for spikes.
- **Clean fixture with a tax account that has no balance given:** Sonnet called it "one thing" in 3 of 3 runs, because it can't see what's set aside. That is correct caution.
- **Fully clean fixture, with a funded tax account and a typical week** (all 4 configs, 3 runs each): "all clear" in **3 of 12** (Codex 2, Sonnet 1).
  - 6 runs made "112 cleanup items are still open" the one thing.
  - Opus said "can't tell yet" in 3 of 3, because last week ended Nov 22 but the data runs only through Nov 21. That is a valid catch the engine rule missed.
- **Real and stale inputs:** *can't tell yet* in 24 of 24 runs (all configs). They named the right accounts and the missing tax input.

**Reading**
- **Wording is reliable on every model, including Haiku at about $0.001 a letter.** No number was invented, and no advice or "covered" appeared.
- **Choosing the one thing is not reliable, in the other direction from 05's fear.**
  - Models never gave false comfort, and on the flawed fixtures they caught 2 real rule gaps.
  - But on the fully clean fixture, half the runs reached outside the defined checks (open cleanup items) for something to say. That is the forcefulness 05 M2 warns about, and a model can't hold a budget across weeks it doesn't see.
- The engine must own the checks, their order and the budget. Then the model adds little beyond tone. A template with 3 states would be about as good and works with AI off (06 rule 6).
- **Voice:** Sonnet slips into "I can't tell…" in most runs, while Opus and Codex never did. If a model is used, prefer Opus or Haiku, or add an output check.
- **Engine gaps the spike exposed (add them to the check list):**
  - **A week with nothing going out**, or far less than usual, is worth a "can't tell yet". It usually means missing data.
  - **A letter week that ends after the newest data** must say "through <date>" or be "can't tell yet".
  - **"Days since the last transaction" is not "data fresh through".** Quiet savings sub-accounts trip it on the real books. The letter needs per-account **"checked through"** dates from the sync (06 X2), not ledger activity.

### 2.3 Spike B: "Ahead" (6-week low point) and "Check a purchase", backtested

**Setup**
- **Cut-offs:** 7 past dates from Aug 2025 to Sep 2026.
- **Projection:** total bank cash for the next 42 days, using only the 120 days before each cut-off.
- **Purchase:** a one-off of about 15% of the balance on day 10.
- **Truth:** what the books actually show for those 42 days.
- **Throwaway deterministic forecasts:**
  - **flat:** recurring items only, i.e. the same payee in 3 or more months with amounts within 25%, projected on its usual day;
  - **drift:** flat, plus the 90-day average of everything else.
- **Models:** given the same 120 days of transactions (pseudonymized) and the start balance, asked for the low point and its date with and without the purchase.
- **Error:** |predicted low − actual low| ÷ the window's average balance.

| Method | Median error, all 7 windows | Median error, the 3 windows whose low wasn't day 1 | Worst window | Low-point date right | With/without arithmetic consistent | Median latency | API-direct $/run (CLI estimate) |
|---|---|---|---|---|---|---|---|
| Throwaway code: flat (recurring only) | 14% | 26% | 299% | 4/7 | n/a | < 1 s | $0 |
| Throwaway code: drift | 32% | 47% | 84% | 0/7 | n/a | < 1 s | $0 |
| Haiku 5.5 | 23% | 56% | **800%** | 2/7 | 7/7 | 27 s | $0.003 ($0.004) |
| Sonnet 5.5 | 23% | 26% | 106% | 2/7 | 7/7 | 16 s | $0.024 ($0.044) |
| Opus 5.5 | **2%** | 26% | **56%** | 3/7 | 7/7 | 18 s | $0.044 ($0.078) |
| Codex default | 23% | 56% | **800%** | 2/7 | 7/7 | 38 s | n/a |

Errors are |predicted low − actual low| ÷ the window's average balance.

**The owner's books make this concept weak**
- In 4 of 7 windows, the lowest balance was day 1. The account sits near zero and is topped up just in time, so "the next 6 weeks" has little to say.
- Errors are large relative to a small average balance, for every method.
- This matches 05's Lens 1. The forecast needs history, regular flows and a cushion; here there is only history.

**Reading**
- **No method forecasts this business well enough to show an owner.** On the 3 informative windows, the best median error was 26%.
- **Opus 5.5 was the most robust:**
  - its worst window was 56%, against 299% for the throwaway recurring-only code and 800% for Haiku and Codex;
  - it matched or beat that code in all 7 windows;
  - Sonnet was close.
- **Cheaper models blew up once each,** by 8× the average balance.
- **Their with/without arithmetic was consistent in 28 of 28 runs.** The weakness is the projection, not the subtraction.
- **3 informative windows on one business is not evidence either way.** A real engine (payee rhythm, card cycle, a cushion) should first be held to Opus's numbers on a swingier fixture.
- **Wording an engine result is clean:** "Check a purchase" text from engine numbers (3 cut-offs × 4 configs × 2): 24 of 24 runs, 75 of 75 figures copied, 0 unsupported, 0 verdict or advice words, 3–6 s, $0.0003–0.011.
- **Feasible today:** the arithmetic and the wording.
- **Not feasible yet:** a forecast worth showing for this business, by code or by model. Test Ahead with owners whose cash actually swings: Schedule C owners with client deposits, or businesses with payroll.

### 2.4 Spike C: year-end owner-pay facts → a note for the accountant

**Input:** Plan 4's `ownerPayFacts` for the S-corp, 2026 through Nov 24:
- totals and per-ledger amounts;
- uncategorized money out;
- 6 accounts with no tax line;
- the shipped lines and questions.

The models were asked to turn this into a short note for the accountant, keeping every caveat, with no advice.

| Config | Runs | $ figures copied / unsupported | Kept "uncategorized" caveat | Kept "not counted" caveat | Real advice words | Median latency | API-direct $/run (CLI estimate) |
|---|---|---|---|---|---|---|---|
| Haiku 5.5 | 5 | 21 / 0 | 4/5 | 5/5 | 0 | 7.2 s | $0.0007 ($0.0015) |
| Sonnet 5.5 | 5 | 22 / 0 | 5/5 | 5/5 | 0 | 4.7 s | $0.006 ($0.018) |
| Opus 5.5 | 5 | 20 / 0 | 5/5 | 5/5 | 0 | 7.9 s | $0.018 ($0.043) |
| Codex default | 5 | 15 / 0 | 3/5 | 5/5 | 0 | 10.6 s | n/a |

- **Lint hits were all false positives.** "Period covered" and "figures cover Jan 1 – Nov 24" (date range); "How should the 6 accounts be categorized?" (a question *to* the CPA).
- **What the model added:**
  - Opus and Sonnet turned the caveats into useful questions for the CPA ("Could any of the uncategorized money out be owner pay?").
  - Those questions can be written as templates.
- **What it broke:**
  - Haiku changed the retirement question's meaning in 3 of 5 runs ("What retirement contributions *were made*…"), and once wrote "from the owner" in the owner's own note.
  - Codex mostly copied the shipped lines, and dropped the uncategorized caveat in 2 of 5 runs.
- **Reading:** the shipped deterministic text is already plain and correct. **Keep it deterministic.** Add 2–3 templated follow-up questions keyed to the caveats. A model adds risk (meaning drift, dropped caveats) for little gain.

### 2.5 Cross-spike results

**Hallucination and advice risk**

| Measure | Result |
|---|---|
| $ figures in model text: letters, notes and wording | 487 copied, 2 correctly derived, **0 unsupported** (of 489) |
| Real advice words ("should", "recommend", "covered", "afford", "safe"…) | **0** after reading every lint hit by hand. Lint hits were 20, in 16 runs, all false positives: "period covered", "cover Jan 1 – Nov 24", "the same as your typical week", and questions addressed to the CPA. A production lint needs phrase-level rules, not words. |
| False all-clear | **0** of 63 model-decided letters |
| What models chose when the engine said all clear (27 runs) | **Fully clean fixture (12):** 3 all clear; **6** made "112 open cleanup items" the one thing, outside the defined checks; 3 (Opus) said the week isn't fully in yet, which is valid. **Flawed fixtures (15):** all 15 caught a real gap in the throwaway rules (a $0 week; no tax balance given). |
| Meaning drift in fixed questions | Haiku 3 of 5 (owner-pay note) |
| Dropped caveat | Codex 2 of 5, Haiku 1 of 5 (owner-pay note) |

**Latency and cost per run** (medians)

| Job | Haiku 5.5 | Sonnet 5.5 | Opus 5.5 | Codex |
|---|---|---|---|---|
| Letter (about 600 prompt tokens) | 11 s, $0.001 | 7 s, $0.008 | 11 s, $0.027 | 12 s |
| Owner-pay note (about 500) | 7 s, $0.001 | 5 s, $0.006 | 8 s, $0.018 | 11 s |
| Check-a-purchase wording (about 200) | 5 s, $0.0003 | 3 s, $0.002 | 6 s, $0.011 | 6 s |
| Forecast from 120 days of transactions (about 1.4k) | 27 s, $0.003 | 16 s, $0.024 | 18 s, $0.044 | 38 s |

- **At one letter a week, AI costs are negligible on any model:** about $0.05–1.40 a customer a year.
- Cost is not the constraint. Trust, the attention budget, and keeping the app working with AI off are.
- **Through the subscription CLIs:**
  - each call carries about 5k (Claude Code) to about 17k (Codex) tokens of the CLI's own context;
  - latency is 5–13 s;
  - fine for a weekly letter, not for anything interactive;
  - and those subscriptions are personal-use only: a hosted product needs API keys.

### 2.6 What the engine must do vs what the model adds

| Concept | Deterministic engine work needed | What a model adds | Verdict |
|---|---|---|---|
| **Tax money** (06 build #1) | Due dates (shipped), the CPA's amounts, rate and tax account (shipped as settings), progress arithmetic (shipped), the "can't tell yet" state | Nothing needed | **Build; no AI.** The owner hasn't entered amounts or a tax account yet, so even the owner's own case starts at "can't tell yet". |
| **The letter** (#2) | Per-account "checked through" dates from sync; the check list and its inputs; a fixed signal order; a single budget of one a week across every surface; the 3 states; a heads-up log | Optional rewording of the template (tone, joining 2–3 facts). Safe if numbers are copied and checked. | **Build the engine and a template.** Optional AI rewording behind the master switch, with a numbers-must-match check. |
| **Check-in ranked by impact** (#3) | Ranking cleanup tasks (exists in part), owner-pay questions, "Personal" as an answer | Not spiked. Plan 3's suggestions already cover categorization. | Next, from existing pieces. |
| **Ahead / Check a purchase** (#4–5) | A recurring-flow detector, client payment rhythm, card cycle, cushion, freshness gates, a backtest record (05 M9) | Wording of the engine's result | **Delay.** Weak on the owner's books; needs a swingier ICP to validate. If built, the engine computes and the model at most words it. |
| **Year-end owner-pay facts** (#6, shipped) | Shipped | Little; risk of drift | **Keep deterministic**, plus templated questions. |

---

## 3. Recommendation: what to build first and what to drop

**Build, in this order**
1. **Fix the two broken adapters and add a "test run" to Check again** (§1.3). Without this, every AI feature in the app fails today.
2. **Tax money, finished** (06 #1): CPA amounts, tax account, progress, and "can't tell yet". No AI. It is the most-cited pain in the research (§4.2: tax surprise and penalty fear) and the owner's own gap.
3. **The letter as an engine plus template** (06 #2):
   - 3 states, a "checked through" date per account, and one budget across surfaces.
   - The checks include the two gaps the models caught: a week with unusually little going out, and a week that ends after the newest data.
   - Optional model rewording behind the master switch, on the cheapest model that passes the number check. Haiku 5.5 passed.
   - Dated obligations come from the engine, never the model.
4. **Year-end facts for the CPA:** already shipped. Add templated follow-up questions keyed to its caveats. No model.

**Later (needs a different user or more engine)**
- **Ahead and Check a purchase.** Prototype the engine and backtest it on a Schedule C fixture with client deposits before drawing more screens. Ship only with the backtest record visible (05 M9).

**Drop**
- **Model-chosen heads-ups.** On the fully clean fixture, half the runs reached outside the defined checks, and a model can't keep a weekly budget. Use what the models caught to improve the engine's checks instead.
- **Model-computed forecasts or "can I afford it?".**
  - Only Opus was robust, and only 3 windows were informative.
  - The cheaper models were off by 8× once each.
  - A figure the model computes can't be checked the way a copied figure can.
- **Any chat or "ask" surface for tax or money questions.** Already cut in 06; this evidence adds no reason to bring it back.
- **Model-written CPA notes.** The deterministic text is already better on fidelity.

---

## 4. Product-market fit

The full desk research, with sources and [F]/[S]/[V] tags, is in [2026-11-pmf-desk-research.md](2026-11-pmf-desk-research.md); it refreshes `01-market-landscape.md`. Its essentials are below. All prices were fetched 2026-11-24 unless marked.

### 4.1 What changed in the market since 01 (Nov 23)

**Mercury Books** launched 2026-09-16 ([launch](https://mercury.com/blog/introducing-mercury-books)).
- Double-entry books inside a Mercury account, with Command (agent with approval), Insights (alerts plus chat), and API/MCP access.
- No tax features are described, and no ledger export is documented.
- Price: $35/month after the waiver ([pricing](https://mercury.com/pricing), [rules](https://mercury.com/perks/mercury-books)).

**Proactive "CFO" alerts are spreading:**
- Mercury Insights alerts;
- Xero **Cash Flow Actions** (beta, "bridge cash gaps"; [Xerocon London 2026](https://blog.xero.com/us/product-updates/xerocon-london-2026-agentic-era-small-business-finance/));
- cfo.ai's **Ari** (Sep 2026, "not a chatbot"; [SiliconANGLE](https://siliconangle.com/?p=837986)).

**"Check a purchase" (with/without, no verdict) has no direct equivalent.** QuickBooks Plus's scenario chat (beta) is closest.

**Prices updated since 01:**
- Lettuce Pro, aimed at S-corps: $299/month, or $249 billed annually ([pricing](https://lettuce.co/pricing)).
- Collective S Corp: $349/month.
- Keeper Business (includes the 1120-S): $1,199 a year.
- Kick: $0/$40/$100/$300.
- Pilot: AI-only bookkeeping from $99/month; S-corp tax from $2,000 a year.

**Corrections to 01:**
- "88% hit a cash surprise" is Relay 2025, not Bluevine. Relay's 2026 figure is 78% ([Relay Cash Flow Compass 2026](https://relayfi.com/cash-flow-compass/)).
- Every targets C-corp startups, so it is out of scope.

### 4.2 Which problems owners pay to solve

- **They pay to have it done.** Every priced tier that sells to these segments bundles filing, payroll or a human:
  - Lettuce Pro $249–299/month;
  - Collective $349/month;
  - Keeper Business $1,199 a year;
  - Pilot tax $1,000–2,000+ a year.
- **Insight is given away:**
  - Mercury Insights and Command are free on all plans;
  - Found's tax estimates are free;
  - QuickBooks puts quarterly estimates in Essentials ($85).
- **The pain is real**, though most surveys exclude one-person businesses:
  - 56% were "caught off guard by a tax outcome" (Xero 2026);
  - 23% fear underpaying vs 12% overpaying (QuickBooks, n=1,305, Dec 2025);
  - 78% had a cash-flow surprise (Relay 2026);
  - 54% skipped or cut their own pay (QuickBooks 2026).
- **Trust needs a human:** 86% rate reaching a human as important (Simply Business 2026), and only 20% would trust AI alone for cost and growth advice (QuickBooks 2026).
- **Evidence that solo owners pay for insight without a human: none found.** That is the central pricing risk.

### 4.3 Where Maslow Books could win or lose

| Could win | Could lose |
|---|---|
| **Books the owner keeps.** Bench shut down without notice in Dec 2024, affecting 35k+ customers ([TechCrunch](https://techcrunch.com/2024/12/27/bench-shuts-down-leaving-thousands-of-businesses-without-access-to-accounting-and-tax-docs)). Mercury documents no ledger export. | **No bank feeds** outside Mercury. Every competitor auto-imports, and Wave charges $19 for it. Monthly file upload is a step backwards. |
| **AI is optional, with no forced agents.** QuickBooks users asked for plans without AI. 33–34% cite data security or privacy as the top AI barrier (Bluevine, Relay 2026). | **No human.** The money is in done-for-you (§4.2). |
| **Arithmetic you can check.** 36% name accuracy as a barrier and "can't risk an AI hallucination" on taxes (Simply Business 2026). The spikes show the engine-plus-wording pattern is clean. | **Free incumbents for Schedule C:** Found Free and QuickBooks Free already do set-aside and estimates at $0. |
| **The S-corp CPA relationship.** An 1120-S costs the owner about $900–3,500 a year in prep (NSA 2020–21 average $903; 2026 guides $1,200–3,500 [unverified]). Books and questions the CPA can use cut that bill and that back-and-forth. | **Mac-only, desktop-only.** No mobile, and the Mac share among sole proprietors is unknown. |
| **The Mercury Books switch moment** (fee from Jan 2027). | **$35 is cheap and native.** People don't switch over $35 alone. |
| — | **Bring-your-own AI is table stakes, not an edge.** Mercury, Kick, FreshBooks and Xero all connect to ChatGPT or Claude. |

### 4.4 PMF hypothesis: pending the owner

These are hypotheses to talk through, not decisions. 06 already decided "S-corp first" for the *next Coach iteration*. This section is about who would **pay**.

> **Hypothesis H1 (lead).**
> - **Who:** one-person S-corps with a CPA, often on Mercury or another bank they can export from, who don't know bookkeeping.
> - **What they buy:** tax-ready books kept on their own Mac, plus the year-end package and questions their CPA can use. They are paying a CPA $900–3,500 a year and are nervous about salary and estimated taxes.
> - **Price:** test **$15 / $35 / $65 a month** (anchors: Lili Pro, Mercury Books and Found Plus, Digits Essentials).
> - **Alternatives:** Mercury Books ($35), QuickBooks ($38–85), or Lettuce or Collective ($249–349) if they want it done for them.
> - **Why us:** it costs less than done-for-you, they keep their books, it's AI-optional, and it shows its arithmetic.
>
> **Hypothesis H2 (later; riskier).**
> - **Who:** Schedule C owners with no accountant.
> - **Price anchor:** $0–20.
> - **Depends on:** monthly file uploads, which no evidence supports, or on bank feeds.
>
> **The core risk:** our value is "insight without a human", which the market gives away. The wedge must be something owners already pay for: **CPA-ready books and less CPA time**, not "AI CFO" insight.

### 4.5 Riskiest assumptions and cheap tests

The thresholds are cut-offs to commit to before testing, not industry norms.

| # | Assumption | Cheap test | Pass if |
|---|---|---|---|
| A1 | Owners pay for books plus Coach without a human | Landing-page smoke test for S-corp and Schedule C variants at $15, $35 and $65, with a refundable $1 "reserve". About 300 targeted visitors per variant | ≥ 5% sign-up and ≥ 1% reserve at $35; demand doesn't collapse between $15 and $35 |
| A2 | A weekly letter gets read and acted on | **Concierge letter**: 8–10 owners share read-only exports. The engine-plus-template letter is sent by hand for 6 weeks | ≥ 60% opened in at least 4 of 6 weeks; ≥ 50% report one action; ≥ 3 of 10 ask to keep it |
| A3 | Schedule C owners upload files every month | Within A2, ask the Schedule C participants to upload a statement each month, with one reminder | ≥ 70% upload on time 2 months running. Below 50%, segment H2 needs bank feeds |
| A4 | Local-first matters to buyers | A/B headline: "Your books live on your Mac. Nobody can shut them off" vs "A plain-English weekly money letter" | Local-first wins by ≥ 25% relative; ≥ 3 of 8 interviewees raise Bench or data ownership unprompted |
| A5 | "Arithmetic, not advice" is acceptable | 5–8 interviews. Show the same week as an arithmetic letter and as a verdict ("Don't buy it until Jan 15") | ≥ 5 of 8 accept the arithmetic version *and* would act on it. If ≥ 5 of 8 demand a verdict, reposition |
| A6 | S-corp owners can get their CPA's numbers, and the CPA values the package | Ask interviewees to find their CPA's estimate or set-aside rate within 48 hours. Send the Plan 4 CPA package to 3 CPAs | ≥ 5 of 8 produce a number; ≥ 2 of 3 CPAs say it saves them time |
| A7 | Mercury Books users will leave | Fake-door "Import from Mercury" in an indie-founder channel, with a reason-for-leaving question | ≥ 20 sign-ups naming a reason other than price |
| A8 | "Check a purchase" is wanted | A fake-door link in the concierge letter | ≥ 30% click within 6 weeks |

The **cheapest first step** is A2 together with A5:
- Hand-send the engine-plus-template letter to the owner and 5–8 demo-group owners.
- The spikes show it can be produced deterministically today.
- Use the interview script in [the desk research](2026-11-pmf-desk-research.md) §5:
  - their last surprise;
  - what they pay today and to whom;
  - who sets their set-aside and salary;
  - the two mock letters;
  - price;
  - "what if your books company vanished?".

### 4.6 Regulatory notes (brief; not legal advice)
- **Circular 230** governs practitioners: attorneys, CPAs, enrolled agents and preparers ([IRS](https://www.irs.gov/tax-professionals/circular-230-tax-professionals)). Coach doesn't file, contact the IRS, or recommend tax arrangements.
- **State boards** regulate titles such as "CPA" and attest work, not bookkeeping (e.g. [South Carolina](https://llr.sc.gov/acct/Info/bookkeepers_taxprep.aspx)). Avoid "accountant", "CPA" or "CFO" as a *title*.
- **FTC:** don't claim parity with a CPA or CFO, or publish untested accuracy claims ([Operation AI Comply](https://www.ftc.gov/news-events/news/press-releases/2024/09/ftc-announces-crackdown-deceptive-ai-claims-schemes)).
- **The market is less cautious than Coach:** Found and Lettuce compute and pay estimates. Have counsel review the "CFO habits" line.

---

## 5. Questions for the owner

1. **Keys:** please add an Anthropic API key and a Gemini API key in Settings → AI providers, so checks 8 and 10 can be finished.
2. **The ideal customer:** is H1 right? A one-person S-corp with a CPA, buying "CPA-ready books on my Mac".
3. **Price:**
   - Are $15/$35/$65 the right points to test?
   - Would you rather test a yearly price tied to the CPA season?
   - Is a done-for-you add-on, with a CPA partner, ever in scope?
4. **The first test:** run A2 + A5, the concierge letter plus interviews, with the demo group, before building Ahead?
5. **Fix plan:** should the 4 adapter fixes in §1.3 go into their own small plan, or be folded into Plan 5?

---

## Appendix: limitations
- **Spike size:** 5 runs per config per variant (3 in model-decides), 7 backtest windows, and one business. These are spike-scale results, not benchmarks.
- **Fixtures:** the synthetic "stale", "spike" and "clean" letters are perturbations of the real facts. The first clean fixture still contained a $0 week, and the second lacked a tax balance; both are reported as found.
- **Token estimates:** prompt tokens are characters ÷ 3.6. CLI-reported input tokens include each CLI's own system prompt.
- **The number grader is limited:**
  - it checks only `$` and `%` figures, not dates, day counts or account counts;
  - "copied" allows rounding to $10, $100 or $1,000;
  - "derived" accepts any sum or difference of two facts.
  - The "0 unsupported" result is about dollar figures only.
- **The lint is word-level.** Every hit was read by hand, but a word-level lint can miss advice phrased without those words. The two most likely forms ("it'd be wise…", "you're fine to…") were not seen when reading the samples, but the samples were not exhaustive.
- **Data copies:** made at about 11:18 and 11:40 on 2026-11-24. The owner's books could have changed between the copies.
- **Market research:** Reddit was not reachable. Most surveys exclude one-person businesses. Several prices are snippets (marked in the research file).
