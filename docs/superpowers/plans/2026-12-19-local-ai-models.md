# Local AI Models (Ollama, LM Studio) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the owner can run every AI task the app has on a model running on this Mac, through **Ollama** or
**LM Studio**, instead of a Claude subscription or a cloud key. The tasks are reading a statement, reading a receipt
and suggesting categories. Files stay on this computer. Settings › AI providers shows a new provider, "Local model
(Ollama or LM Studio)", with two address presets, a model list read from the server, a separate model for receipt
photos, and the words "Files stay on this computer".

**Architecture:**
- **One new provider, `local`, of a new kind `"local"`.** It lives in `CORE/ai/api/local-openai.ts`. It talks to the
  server's OpenAI-style **chat completions** endpoint (`POST {base}/chat/completions`) with plain `fetch`, not the
  OpenAI SDK, and asks for JSON through `response_format: { type: "json_schema", … }` (ruling R3).
- **Its settings are its own row.** The address, preset, text model and photo model are stored under a new
  `app_settings` key, `ai.local`, not inside the `ai` settings object. The provider keeps a copy in memory, loaded at
  start (`SRV/main.ts`, after `openDatabase`) and after every save (the route). No provider method takes the database
  (ruling R5).
- **Loopback only.** The address must be `localhost`, `127.0.0.1` or `[::1]`. It is checked when saved and again before
  every request, and every request uses `redirect: "error"` (ruling R2).
- **PDFs as text.** The local provider can't take a PDF. When a statement or receipt PDF comes in, the adapter reads its
  text on this computer (`readPdfText` → `toLines`, `CORE/import/pdf/extract.ts:38, 85`), refuses a scan
  (`isImageOnly`, `CORE/import/pdf/image-only.ts:7`) and sends the text in the prompt. A new capability flag,
  `pdfText`, tells `run.ts`, the import review and Settings that this provider takes PDFs this way (ruling R6).
- **Receipt photos go to a photo model.** `/v1/models` lists ids only, with no flag for images, so the owner picks the
  photo model (ruling R7). With none chosen, a photo receipt is refused before anything is sent; PDF receipts still
  work through their text.
- **"Not running" is its own state.** `ProviderState` gains `serverNotRunning` and `AiErrorCode` gains
  `SERVER_NOT_RUNNING` ("Start Ollama or LM Studio, then try again"), a refusal before sending (ruling R9).
- **No migration.** `ai_runs.provider_id` and `ai_provider_keys.provider_id` are plain text; the AI settings and the new
  `ai.local` row are JSON in `app_settings` (ruling R1).
- **Hosted: never registered.** `books-cloud` is not on this branch. On `feature/hosted-h2a-identity` it registers no
  AI provider (`apps/books-cloud/server/hosted-app.ts:42-43`). This plan adds the rule to the hosted design (H4), a
  guard test that fails if anything under `apps/books-cloud` ever uses the local provider (Task 4), and a mandatory
  rebase step; it doesn't build anything hosted (ruling R13).

**Tech Stack:** TypeScript (Node ≥ 24.2, ESM, `.ts` imports), PGlite + Drizzle, Express 5, React 19 + React Router 7
+ TanStack Query, zod 4.6 (`z.toJSONSchema` through `CORE/ai/schema.ts`), Vitest + Testing Library, Playwright, Biome.

**Spec:** `docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md` §3 (Gap 1). Read §3, §6 Q3, §7
(owner steps) and §8 (order). This plan corrects four of §3's points against the code; the plan wins where they
differ:
- the 5-minute run timeout becomes **4 minutes** (R8);
- "`prices.ts` records $0 and `reportsCost: false`" becomes "the adapter reports a cost of 0" (R10);
- "`image` set from the chosen model" becomes "the owner picks a photo model" (R7);
- "the descriptor's `vendor` gains `Local`" also needs a new `kind`, `"local"` (R4).

**Where work happens:** the worktree `/Users/kesh/Documents/maslow-books-wt/local-ai`, branch
`feature/local-ai-models`, cut from `docs/local-ai-and-quickbooks` (main plus the spec and the OFX plan). The clone's
main checkout stays on `main`. Never touch `/Users/kesh/Documents/CodeVault` or other worktrees.

**Paths:** all relative to the **repo root** (the folder with the root `package.json`).

| Alias | Path |
|---|---|
| CORE | `packages/books-core/src` |
| CORE-T | `packages/books-core/test` |
| SRV | `apps/books-local/server` |
| SRV-T | `apps/books-local/server/test` |
| UI | `packages/books-ui/src` |
| UI-T | `packages/books-ui/test` |
| E2E | `apps/books-local/e2e` |

**Commands:** run them from the repo root, in the foreground. The worktree is outside the Bash sandbox's write area:
run npm, vitest, tsc, biome and git with the sandbox off.

| What | Command |
|---|---|
| Core, one file | `npm test -w @maslow/books-core -- test/<file>.test.ts` |
| Core on the hosted driver | `npm run test:pg -w @maslow/books-core` |
| Server, one file | `npm test -w @maslow/books-local -- server/test/<file>.test.ts` |
| Screens, one file | `npm test -w @maslow/books-ui -- test/<file>.test.tsx` |
| Typecheck | `npm run typecheck` |
| Lint | `npx biome check packages apps scripts biome.json package.json` |
| Everything | `npm test && npm run typecheck && npx biome check packages apps scripts biome.json package.json` |
| e2e | from a copy only (Task 9 gives the recipe) |

**Size:** 10 tasks plus Close, against the spec's estimate of 6–8. The extra two are the shared type ripple (Task 1:
a new kind, state, error code and capability touch core, server and UI copies together) and the e2e fixture (Task 9).

## Scope

**In:**
- the `local` provider: status, the model list, text runs, image runs and PDF-as-text runs;
- the two presets (Ollama `http://localhost:11434/v1`, LM Studio `http://localhost:1234/v1`), a typed address, an
  optional key (LM Studio with authentication on);
- the "not running" state and error code;
- the local provider selectable for **every** task: statements (PDF text), receipts (photo or PDF text) and category
  suggestions (text), including the import review's "Read with …" offer and the sync's categorize step;
- Settings › AI providers: a "On this computer" group, the address, presets, model choices, help text and "Files stay
  on this computer";
- the glossary word, the plain-words checks, one e2e test, docs and the hosted design line.

**Not in this plan (non-goals):**
- **No QuickBooks export** (spec §5, the third build) and **no OFX import** (spec §4, `feature/ofx-import`, being built
  on another branch; don't implement it).
- **No real Ollama or LM Studio call** anywhere: unit, route and e2e tests use the mock server only. Neither is
  installed on this machine. The owner's live check is an owner step (Task 11 Step 4, spec §7).
- **No hosted wiring.** `books-cloud` doesn't exist on this branch. Only words in the hosted design (Task 10).
- **No OCR.** A scanned PDF with no text can't be read by a local model in this version (R6).
- **No model download or management.** The owner installs models in Ollama or LM Studio; the app only lists them.
- **No streaming, no per-model context setting.** Context length is the server's; the help text says how to raise it
  (R11).
- **No change to** `CORE/receipts/receipts.ts`, `CORE/import/ai/statement.ts`, `CORE/categorize/categorize.ts` or
  `CORE/import/ai/suggest.ts`: they already call `runAiTask` with the file (or none), and the adapter does the rest.
  This keeps clear of H2a's large `receipts.ts` rewrite.

## Owner decisions (already made)

- **2026-12-19, spec §3 approved as written** (owner: "assume that you have all the approvals").
- **Both presets ship:** Ollama `http://localhost:11434/v1` and LM Studio `http://localhost:1234/v1`.
- **The model list comes from `/v1/models`.**
- **Suggested models in help text only:** `llama3.1` or `qwen2.5` for text; `qwen2.5vl` or `gemma3` for receipt photos.
  Nothing is chosen for the owner.
- **Loopback addresses only.**
- **The hosted app never registers the local provider.**
- **Tests use the mock server only.** No real Ollama or LM Studio call anywhere.
- **Settings says "Files stay on this computer".**
- **Local INSTEAD of a Claude subscription:** the local provider must be selectable for every AI task: statement (via
  the PDF's text), receipt (photo or text) and category suggestions.
- **Merge order (2026-12-19):** `feature/hosted-h2a-identity` first, then `feature/ofx-import`, then this branch.
  This branch rebases twice; agents never merge.
- **Standing:** plain words first, accounting term underneath (CLAUDE.md "Words and design rules"); the owner walks
  through every change on a copy; merging into `main` needs the owner's OK.

---

## Global Constraints

- **Money:** `bigint` cents end to end. The local provider's answers go through the same parsers as every provider:
  `parseStatementJson` (`CORE/import/ai/statement.ts:89-113`, amounts via `parseAmount`) and `checkReceiptJson`
  (`CORE/receipts/extract.ts:64`). A run's cost is `0n` micro-USD (R10). No floats.
- **No migration.** No change to `CORE/db/schema.ts` and nothing new in `packages/books-core/drizzle/`. Task 2 proves
  it (`git status --porcelain packages/books-core/drizzle` prints nothing). If a step seems to need one, stop and
  report.
- **Hard rules:**
  - never touch `.data/` or `.env*`;
  - never use port 5180 (walkthrough copies 5191+; e2e from a copy on 5210–5219, Task 9);
  - no real Mercury API and no real AI providers: the local adapter is tested only against
    `startOpenAiStyleMock` (Task 3) on `127.0.0.1` and a random port; no test, fixture or preset click may reach
    `11434` or `1234`;
  - don't edit `UI/theme/maslow/`;
  - stop processes by the PID you started only;
  - never point rsync at a worktree as its destination;
  - never push, merge or switch branches.
- **The fetch guard stays.** The adapter gets its `fetch` through `apiFetch` (`CORE/ai/api/http-errors.ts:48-52`),
  which throws under Vitest unless one is injected. Tests pass `globalThis.fetch` explicitly, aimed at the mock.
- **Untrusted text:** the PDF's text and the model's answer are untrusted. The text is capped (R6); the answer is
  capped at 2 MB, parsed with `JSON.parse` inside `try`, then checked by the task's zod schema. A message never holds
  the model's words, the file's text, the address's userinfo or the key (as `aiErrorMessage`,
  `CORE/ai/types.ts:117-120`).
- **Types:**
  - no `any`;
  - every `Record<ProviderState | AiErrorCode | kind, …>` gets its new key (the compiler finds them);
  - every new switch ends in an exhaustive `never` check;
  - functions under about 50 lines where practical.
- **Words:**
  - Owner text: "Local model (Ollama or LM Studio)", "On this computer", "Files stay on this computer", "Not running",
    "Start Ollama or LM Studio, then Check again", "Model for receipt photos".
  - Never "company" (retired, `UI/help/glossary.ts:190`), never "ledger", "posted", "reconcile".
  - "Model", "address" and "server" are allowed; prefer "address" and "app" over "server" in owner text.
  - The retired-word guards (UI `UI-T/plain-words.test.tsx`; core `CORE-T/plain-words-core.test.ts`) must stay green.
    Tasks 6 and 8 check the new text with `findRetiredWords` inside `CORE-T/ai-statement.test.ts` and
    `UI-T/ai-providers.test.tsx`; neither shared guard file is edited.
- **Shared files other branches also change:** `UI/help/glossary.ts`, `UI-T/plain-words.test.tsx`,
  `CORE-T/plain-words-core.test.ts`, `README.md`, `docs/project-history.md`. Append your own entries at the end of
  the relevant list or section; never reorder or reformat existing lines.
- **Commits:**
  - Conventional Commits;
  - explicit `git add <paths>`, never `-A`;
  - run `npx biome check packages apps scripts biome.json package.json` before each commit (`--write` on your own
    files only);
  - every message ends with a blank line, then `Authored-By: Rakesh David <rakesh@maslow.ai>`.
- **One implementer and one reviewer per task;** a final whole-branch review; then the outcome doc (Task 11).
- **Machine load is high.** A timeout failure counts only if it also fails when re-run alone.

## Review Focus

1. **Nothing leaves this computer.**
   - An address that isn't `localhost`, `127.0.0.1` or `[::1]` is refused when saved and again before each request.
   - A URL with userinfo (`http://a:b@127.0.0.1`), a query or a fragment is refused. An empty `?` or `#` is dropped:
     the saved address is built from its parts, never from `url.href` (R2).
   - A `302` from the local server to another host fails (`redirect: "error"`) and is never followed.
   - `0.0.0.0`, `::ffff:127.0.0.1`, `localhost.evil.test` and `192.168.x.x` are all refused. `127.1` and
     `0x7f000001` are loopback: the URL parser turns them into `127.0.0.1` (checked with Node on 2026-12-19), so they
     are accepted and saved as `127.0.0.1`.

   Pinned in Tasks 2 and 4.
2. **No real server in tests.** Every adapter test injects `fetch` and points at `startOpenAiStyleMock`. The presets
   are never probed by a test: Task 4 pins that `status()` without `probe` contacts nobody, and Task 9's e2e types the
   mock's address and never clicks a preset before it.
3. **Every task can choose local.**
   - `inputRefusal` (`CORE/ai/run.ts:40-50`) lets a PDF through when `pdfText` is set.
   - `aiOfferFor` (`CORE/import/review.ts:463-478`) offers "Read with Local model …" for a text PDF and says why not
     for a scan (after an earlier failed AI reading of a scan, the offer is made and refused cleanly, R18).
   - `TASKS` (`UI/screens/settings/ai/TaskChoices.tsx:12-21`) enables local for statements and receipts.

   Pinned in Tasks 1, 6 and 8.
4. **A scan is refused before anything is sent, and not recorded as a run** (R6, R9). A reextract with local on a scan
   throws a refusal and changes nothing (`refusedBeforeSending`, `CORE/ai/types.ts:139-151`).
5. **Time limits.** A run stops at 4 minutes with `TIMEOUT`, under receipts' 5-minute stale-read limit (`CORE/receipts/receipts.ts:35`). No retries: one run never takes longer than one limit
   (R8).
6. **Model answers that aren't clean JSON.** A string in `choices[0].message.content` is parsed and checked. A fenced
   ```json block is unwrapped. Empty content, `finish_reason: "length"` and a `refusal` each give their own code.
   Pinned in Task 4.
7. **The saved AI settings still read.** `aiSettingsSchema` is strict (`CORE/settings/app-settings.ts:31`) and falls
   back to "nothing on" when it fails. This plan only widens the provider-id enum, and stores the local settings
   under their own key, so settings saved today still read. Pinned in Task 2.
8. **The words.** "Files stay on this computer" is shown; no retired word appears in the new Settings text, the new
   error message or the review hint.

## Rulings made in this plan (copy them into the outcome doc's Rulings section)

- **R1: No migration.**
  - `ai_runs.provider_id` and `ai_provider_keys.provider_id` are plain `text` with no check constraint.
  - The AI settings are JSON in `app_settings` (`CORE/settings/app-settings.ts:48, 98-101`).
  - The local settings take a new `app_settings` key, `ai.local`.
- **R2: Loopback only, checked twice.**
  - `parseLocalAddress(text)` (`CORE/ai/local-address.ts`, Task 2) accepts `http:` or `https:` with a hostname that
    is exactly `localhost`, `127.0.0.1` or `[::1]` (as `URL.hostname` gives them), any port, no username or
    password, no query and no fragment.
  - The path is normalized: a trailing `/` is dropped, and an empty path or `/` becomes `/v1`, so
    `http://localhost:11434` is saved as `http://localhost:11434/v1`. Any other path is kept as typed.
  - The saved address is built from its parts, `${url.protocol}//${url.host}${path}`, never from `url.href`. So an
    empty query or fragment (`http://localhost:11434/v1?` or `…/v1#`, where `url.search` and `url.hash` are `""` but
    `href` keeps the `?` or `#`) is accepted and saved without it.
  - It is checked when saved (the route answers 422 with a plain message) and again by the adapter before every
    request, so a value edited in the database by hand can't send a file elsewhere.
  - Every request uses `redirect: "error"`.
  - Cost if wrong: an owner who runs Ollama on another Mac on the network can't use it. That is deliberate (spec §3.2).
- **R3: Plain `fetch`, not the OpenAI SDK.**
  - The SDK reads `OPENAI_*` variables, retries by default, needs an API key and follows redirects.
  - The chat completions request and answer are small. A zod schema reads the answer leniently, as
    `usageSchema` does in `CORE/ai/api/openai.ts:69-82`.
  - The JSON schema comes from `withoutDialect(toStrictJsonSchema(req.schema))` (`CORE/ai/schema.ts:35, 45`), the
    same strict shape the CLIs and OpenAI get.
  - The request is `{ model, messages: [{ role: "user", content: [...] }], response_format: { type: "json_schema",
    json_schema: { name: req.schemaName, strict: true, schema } }, temperature: 0, stream: false }`.
- **R4: A new `kind`, `"local"`, and vendor `"Local"`.**
  - The kind gives the provider its own group and controls in Settings (`UI/screens/settings/ai/AiProvidersSection.tsx:116-121`
    splits rows by kind).
  - It takes a key: the key routes accept kind `"api"` or `"local"` (`SRV/routes/ai.ts`, `providerOf`'s `takesKey`).
    The key is optional: with none saved the adapter sends no `Authorization` header, and its status is never
    `keyMissing`.
- **R5: The local settings live in their own row, held in memory by the provider.**
  - `ai.local` = `{ preset: "ollama" | "lmStudio" | "custom", address: string, textModel: string | null,
    photoModel: string | null }`. With no row, the default is the Ollama preset and no models.
  - `textModel` and `photoModel` are `z.string().trim().min(1).max(200).nullable()`, the same length rule as the
    existing `models` field (`CORE/settings/app-settings.ts:27`).
  - `getLocalModelSettings(db)` reads it (falling back to the default when the row doesn't parse);
    `updateLocalModelSettings(db, patch, actor)` validates (R2), saves and audits `settings.ai_local` in every
    non-mirror business, like `updateAiSettings` (`CORE/settings/app-settings.ts:90-105`).
  - It reuses `auditCompanies` and `auditEach` from `app-settings.ts` (exported). `auditEach` hard-codes
    `entityId: AI_KEY` (`:73-77`), so it gains an `entityId` parameter: `updateAiSettings` passes `"ai"`, the local
    settings pass `"ai.local"`. With no business, `auditCompanies` throws the existing
    `AiSettingsError("NO_BUSINESS", …)`, which the routes already map (409). `LocalModelSettingsError` has one code,
    `NOT_LOCAL`.
  - Why a separate row and not a field in `AiSettings`: it keeps the strict `ai` schema small and its patch simple,
    and the local settings (address, preset, two models) belong to one provider. It does not protect a downgrade:
    once `"local"` is saved in `enabled`, `defaultProvider` or `overrides`, a build from before this branch fails its
    strict enum and reads the AI choices as "nothing on". That is harmless (walkthroughs run on a copy, and the owner
    can turn providers on again) and is noted in the outcome doc.
  - The provider is `LocalModelProvider = AiProvider & { configure(s: LocalModelSettings): void }`. A books-core
    helper `loadLocalModelSettings(db, registry)` reads the row and calls `configure` on the registry's local provider
    if there is one. `SRV/main.ts` calls it after `openDatabase`, before `listen`; the save route calls it after
    saving. So the descriptor, which is read synchronously (`inputRefusal`, `aiOfferFor`, Settings), is always
    current, and no provider method takes the database.
  - The text model is `descriptor.defaultModel`. The generic `settings.models.local` is never written, and that is
    enforced twice, because `runOnProvider` picks `req.model ?? settings.models[id] ?? defaultModel`
    (`CORE/ai/run.ts:111`) and a stray `models.local` would override the chosen text model and survive an address
    change:
    - `aiSettingsPatchSchema` refuses a `local` key in `models` (`PUT /api/ai/settings` answers 400), with a test;
    - the local adapter ignores `req.model` and always runs text and PDF-text requests on its own `textModel` (and
      images on `photoModel`), and returns that model as the run's model, with a test where `models.local` is set in
      the stored row and the run still uses `textModel`.
- **R6: PDFs go as text, read on this computer.**
  - Capability `pdfText: true` on the local provider (`pdf: false`). `inputRefusal` lets a PDF through when
    `pdf || pdfText`.
  - The adapter reads the file (`readFile`), then `readPdfText` and `toLines`, and refuses before sending:
    - a scan (`isImageOnly`): `UNSUPPORTED_INPUT`, "This PDF is a scan with no text, and a local model can only read
      PDFs that have text. Choose another provider for this in Settings → AI providers, or type it in.";
    - a PDF over `PDF_LIMITS` (`PdfLimitError`) or that can't be opened: `UNSUPPORTED_INPUT`, "This PDF can't be read
      on this computer.";
    - more than 200,000 characters of text: `UNSUPPORTED_INPUT`, "This PDF has too much text for a local model.".
  - The text is each page as `Page {n}` followed by its lines, each line's cells joined by ` | `. It is sent after the
    task's own prompt with: "The file is not attached. Its text, read from the PDF on this computer, follows page by
    page; cells on one line are separated by ' | '. Where the instructions say 'attached', they mean this text." The
    task prompts (`STATEMENT_PROMPT`, `receiptPrompt`) are unchanged.
  - The adapter lives in `ai/` and imports from `import/pdf/`. That layering is accepted: the PDF reader has no AI or
    database imports.
  - Cost if wrong: an owner with only scanned statements still needs a cloud provider for those. OCR is backlog.
- **R7: The owner picks the photo model.**
  - The OpenAI-style `/v1/models` gives ids only (Ollama and LM Studio both), with nothing saying a model reads images.
  - Settings has a second select, "Model for receipt photos (optional)". `capabilities.image` is
    `photoModel !== null`.
  - An image request runs on `photoModel`; text and PDF-text requests run on `textModel` (never `req.model`, R5).
    The run's recorded model is the one used.
  - A photo receipt with local chosen and no photo model: `inputRefusal` (`CORE/ai/run.ts:40-50`) answers first,
    because `image` is false. For a provider with `pdfText` and no `image` it says "Choose a model for receipt photos
    in Settings → AI providers, or another provider for receipts." instead of "can't read images", which would send
    the owner to the wrong fix (Task 5).
  - Help text suggests `qwen2.5vl` or `gemma3` for photos and `llama3.1` or `qwen2.5` for text (owner decision); the
    app never picks one.
  - Whether a photo model follows the schema with an image is unproven (spec §3); it is the owner's live check
    (Task 11 Step 4).
- **R8: Four minutes, no retries.**
  - The spec proposed 5 minutes. Receipts treat a read older than 5 minutes as stuck (`STALE_READ_MS`,
    `CORE/receipts/receipts.ts:35`, whose comment assumes a 2-minute AI limit): a re-upload of the same receipt during
    a 5-minute read would release it as interrupted. 4 minutes stays under that without editing `receipts.ts` (which
    H2a rewrites). The receipt upload and "Read with …" wait for the run inside the HTTP request, so the owner's
    screen waits up to 4 minutes; Node's `requestTimeout` limits only receiving the request, not answering it.
  - So `RUN_TIMEOUT_MS = 240_000` (`req.timeoutMs` still wins), through `AbortSignal.timeout`. A status probe uses 5 s.
  - No retries, so one run never takes longer than 4 minutes.
  - Settings says "This can take a few minutes on a local model."
  - **The sync's categorize step can take several runs.** `categorizeByAi` sends one run per 100 groups, one after
    another (`CORE/categorize/categorize.ts:31, 207-224`), inside the sync's single-flight lock
    (`CORE/mercury/sync.ts:263-274`). With a slow local model each run may take up to 4 minutes, so one sync can hold
    the lock for many minutes; a second sync waits or is refused as today. Accepted for this version (no change to
    `categorize.ts`, Scope); the owner's live check (Task 11 Step 4) records how long the categorize step took, and a
    backlog line covers moving categorizing out of the lock if it hurts.
- **R9: "Not running" is a state and a refusal.**
  - `ProviderState` gains `serverNotRunning` (`CORE/ai/types.ts:37-43`).
  - `AiErrorCode` gains `SERVER_NOT_RUNNING`. Its message is "The local model isn't running. Start Ollama or LM
    Studio, then try again."
  - It goes into:
    - `STATE_CODES` (`CORE/ai/run.ts:31-37`);
    - `REFUSED_BEFORE_SENDING` (`CORE/ai/types.ts:139-146`);
    - the server's `AI_REFUSALS` (`SRV/errors.ts:107-114`, a 409);
    - the UI's `AI_ERROR_TEXT` (`UI/screens/settings/ai/lastRun.ts:8`) and `STATE_TEXT`
      (`UI/screens/settings/ai/ProviderRow.tsx:6`, "Not running").
  - A refused connection on a run (after status said connected) also gives `SERVER_NOT_RUNNING`.
  - **A refusal before sending is not recorded as a run.** `runOnProvider` (`CORE/ai/run.ts:100-119`) skips
    `recordRun` when the provider's own result is a `refusedBeforeSending` code. Today no provider returns one from
    `run()` after `status()` except `NOT_INSTALLED` and `KEY_MISSING` races. Those then stop being recorded too, which
    matches "nothing ran, nothing to record" (`CORE/ai/types.ts:148`). Task 1 lists any existing test that asserted
    otherwise.
  - Note that `runOnProvider` probes `status()` before `run()`, so a refusal made inside `run()` (a scan, R6) comes
    after a `GET /models`. "Nothing sent" means no file or text was sent, not that the server was never contacted.
- **R10: The cost is zero, and reported.**
  - The adapter returns usage `{ inputTokens: usage.prompt_tokens ?? null, outputTokens: usage.completion_tokens ??
    null, costMicroUsd: 0n, costSource: "provider" }`, and `capabilities.reportsCost: true`.
  - Settings' usage then shows "$0.00", not "not reported" (`UI/screens/settings/ai/UsageSummary.tsx:18-26`).
  - `prices.ts` is unchanged (spec §3.1 said it would record $0; not needed).
- **R11: Context length is the server's.**
  - Neither the request nor Settings sets a context size.
  - A long statement cut short by a small context shows as missing rows. The tie-out gate catches them ("Off by"), so
    the books stay correct.
  - Help text: "If a long statement comes back short, raise the model's context length in Ollama or LM Studio." The
    owner's live check (Task 11 Step 4) notes what was needed.
- **R12: Reading the answer.**
  - `choices[0].message.content` as a string. Trimmed. One surrounding ```` ```json ```` … ```` ``` ```` fence is
    removed. Then `JSON.parse`, then `req.schema.safeParse`.
  - `message.refusal` non-empty: `REFUSED`.
  - `finish_reason === "length"` or empty content: `NO_STRUCTURED_OUTPUT`.
  - JSON that doesn't parse or doesn't match: `INVALID_OUTPUT`.
  - HTTP errors:
    - `401`/`403`: `AUTH_FAILED`;
    - `404`: `PROVIDER_ERROR`, phrase "Local model: that model isn't on this computer";
    - `429`/`503`: `RATE_LIMITED`;
    - other non-2xx: `PROVIDER_ERROR`.
  - A refused connection (`fetch` throws with a cause code `ECONNREFUSED`): `SERVER_NOT_RUNNING`. For `localhost`
    Node tries `::1` and `127.0.0.1`, and the cause is an `AggregateError` with `code: "ECONNREFUSED"` and an
    `errors[]` list (checked with Node v26.8.1). The check walks `cause`, and on an `AggregateError` looks at its
    `.code` and at each entry of `errors[]`. The abort from the timeout: `TIMEOUT`.
  - **The body is read as a stream with a byte counter** and reading stops at 2 MB, for chat completions and for
    `/models` alike. A `content-length` over 2 MB is refused before reading; a chunked body with no length is cut
    off at 2 MB. Over the limit: `PROVIDER_ERROR` (on `/models`, the status's "Couldn't list the models" problem).
  - Messages are fixed text; nothing from the server's body reaches a message, a log or `ai_runs`.
- **R13: Hosted never registers it.**
  - `books-cloud` isn't on this branch. On H2a it registers no AI provider at all
    (`apps/books-cloud/server/hosted-app.ts:42-43` on `feature/hosted-h2a-identity`).
  - Task 10 adds to the hosted design's H4 line: "The local-model provider (`local`) is never registered in
    books-cloud: a server can't reach the owner's computer, and a user-set address on a server is a request-forgery
    hole."
  - Task 4 adds a guard test, `CORE-T/ai-local-hosted.test.ts`: no file under `apps/books-cloud` mentions
    `createLocalModelProvider`, `isLocalModelProvider`, `loadLocalModelSettings` or `kind: "local"`. It passes
    trivially today (the folder isn't on this branch) and starts checking the moment H2a lands.
  - Task 11 Step 6's rebase step is **mandatory**: after H2a lands, re-run the guard over the real `books-cloud`
    folder, and if books-cloud builds a registry by then, add a test there that it holds no provider of kind
    `"local"`.
- **R14: Registration.**
  - Real mode (`BOOKS_AI_PROVIDERS` unset): the local provider comes after the API-key providers
    (`SRV/app.ts:94-104`). It contacts nobody until the owner turns it on or clicks "Check again" (ruling P17,
    `CORE/ai/registry.ts:31-37`).
  - Fake mode (`BOOKS_AI_PROVIDERS=fake`): only the fake, as today, unless `BOOKS_AI_LOCAL=on`, which adds the local
    provider. Only e2e sets it, with the mock's address typed in Settings. `aiProvidersFromEnv` gains an optional
    `fetch` for its own test (it stays guarded under Vitest).
  - Any other `BOOKS_AI_LOCAL` value than `on` or unset throws, as `BOOKS_AI_PROVIDERS` does (`SRV/app.ts:91-93`).
  - A server spawned by a Vitest test (`SRV-T/main.test.ts:11-20` passes `...process.env`, so the child inherits
    `VITEST`) **dies before it listens** with `BOOKS_AI_LOCAL=on`: `createLocalModelProvider` calls `apiFetch` when
    it is built, and `apiFetch` throws with no injected fetch under Vitest (as `anthropic.ts:130` and `openai.ts:136`
    do). So no Vitest test spawns the server with `BOOKS_AI_LOCAL=on`; `loadLocalModelSettings` is tested in core
    (Task 4). e2e is not under Vitest, so its spawned server builds the provider normally.
- **R15: Status.**
  - Without `probe`: `connected` with detail "Not checked yet", which shows "Not checked yet"
    (`UI/screens/settings/ai/ProviderRow.tsx:16-21`). Nobody is contacted.
  - With `probe`: `GET {address}/models` (5 s). A refused connection gives `serverNotRunning`; `401`/`403` gives
    `keyInvalid`; any other failure gives `connected` with the problem "Couldn't list the models right now. Check
    again." (as `checkKey`, `CORE/ai/api/openai.ts:124-127`).
  - On success it remembers the sorted ids for `descriptor.models`. The list is untrusted: only string ids of 1–200
    characters are kept (the same rule as `textModel`), duplicates dropped, at most 500 models.
  - With no text model chosen, the status is `connected` with the problem "Choose a model below." The UI keeps "Use"
    off until a text model is chosen.
  - A run with no text model is refused before sending: `UNSUPPORTED_INPUT`, "Choose a model for the local model in
    Settings → AI providers."
- **R16: The e2e port.**
  - `E2E/fixtures.ts:15` hard-codes `BASE_PORT = 5199`. Task 9 makes it read `BOOKS_E2E_BASE_PORT` (default 5199),
    so this branch's e2e can run beside other builds' e2e.
  - The shared servers (`SHARED_BASE_PORT`, `E2E/fixtures.ts:167`, used by `coach-tour.spec.ts`) read
    `BOOKS_E2E_SHARED_BASE_PORT`, default `BASE_PORT + 100`.
  - This branch runs with `BOOKS_E2E_BASE_PORT=5210 BOOKS_E2E_SHARED_BASE_PORT=5215`: 4 workers on 5210–5213 and the
    shared servers on 5215–5218, all inside 5210–5219. Either value equal to 5180, or a worker range reaching 5180,
    throws.
  - The mock local server takes a random port on `127.0.0.1`.
- **R17: The choices and instructions go in the prompt text, never in the schema alone.**
  - A live check outside the test suite (orchestrator note, 2026-12-19: Ollama with `qwen2.5:1.5b` and `:3b` on
    `/v1/chat/completions` with `json_schema`) found the schema followed. But with the categories given only as an
    enum in the schema, both models picked the first option every time. With the options listed in the prompt they
    were right 4 of 4.
  - Today's task prompts already list the choices in their text: `receiptPrompt` lists the expense categories
    (`CORE/receipts/extract.ts:26-36`), `autoCategorizePrompt` lists the groups and categories
    (`CORE/categorize/categorize.ts:47-60`). The adapter sends `req.prompt` whole, as the user message's text, and
    never shortens it or moves it into the schema.
  - Task 4 pins it: the recorded body's text contains every category name from the prompt.
  - No task schema gains an enum of category names in this plan.
- **R18: After a failed AI reading of a scan, the local model is still offered, and refused cleanly.**
  - `aiOfferFor` (`CORE/import/review.ts:463-478`) sees only the batch's parse reason. A failed AI reading of a
    batch with no usable reading sets it to `aiFailed` (`failedReading`, `CORE/import/ai/statement.ts:167-171`), so
    the original `imageOnly` is lost. If the owner then switches statements to the local model, the review offers
    "Read with Local model" for that scan.
  - Clicking it is safe: the adapter refuses the scan before sending (`UNSUPPORTED_INPUT`, the scan message, R6),
    `readOutcome` rethrows a refusal (`statement.ts:189-196`), so `reextractWithAi` changes nothing and writes no
    audit row, and the route answers 409 with the scan message.
  - Accepted rather than fixed: knowing it is a scan would mean reading the stored PDF while building every review,
    or editing `statement.ts` (Scope keeps it unchanged). Pinned by a test in Task 6. Backlog: keep the original
    `imageOnly` when an AI reading fails, so the review can say why first.

---

### Task 1: The new id, kind, state, error code and capability, everywhere one is listed

**Files:**
- Modify:
  - `CORE/ai/types.ts`:
    - `PROVIDER_IDS` (`:8`) gains `"local"` before `"fake"`;
    - `ProviderCapabilities` (`:13-19`) gains `pdfText: boolean`;
    - `ProviderDescriptor.kind` (`:23`) becomes `"cli" | "api" | "local"`, `vendor` (`:25`) gains `"Local"`;
    - `ProviderState` (`:37-43`) gains `"serverNotRunning"`;
    - `AI_ERROR_CODES` (`:72-85`) gains `"SERVER_NOT_RUNNING"`, `MESSAGES` (`:102-115`) its text (R9),
      `REFUSED_BEFORE_SENDING` (`:139-146`) the code.
  - Every existing descriptor gets `pdfText: false`: `CORE/ai/fake.ts`, `CORE/ai/api/{anthropic,openai,gemini}.ts`,
    `CORE/ai/cli/{claude-code,codex,gemini-cli}.ts`.
  - `CORE/ai/run.ts`:
    - `STATE_CODES` (`:31-37`): `serverNotRunning: "SERVER_NOT_RUNNING"`;
    - `inputRefusal` (`:40-50`): for a PDF, `capabilities.pdf || capabilities.pdfText`;
    - `runOnProvider` (`:100-119`): skip `recordRun` when `!result.ok && refusedBeforeSending(result.code)` (R9).
  - `SRV/errors.ts:107-114`: `AI_REFUSALS` gains `"SERVER_NOT_RUNNING"`.
  - UI copies:
    - `UI/api/types.ts`: `AiProviderId` (`:1547`), `AiProviderCapabilities` (`pdfText`), `AiProviderDescriptor.kind`
      and `vendor` (`:1559-1561`), `AiProviderState` (`:1572-1578`), `AiErrorCode` (`:1604`);
    - `UI/screens/settings/ai/lastRun.ts:8`: `AI_ERROR_TEXT.SERVER_NOT_RUNNING`;
    - `UI/screens/settings/ai/ProviderRow.tsx:6`: `STATE_TEXT.serverNotRunning = "Not running"`.
  - Any UI fixture that builds a full `AiProviderCapabilities` (search `UI-T` for `reportsCost:`) gains
    `pdfText: false`.
- Test:
  - `CORE-T/ai-framework.test.ts`, new `describe("local-model groundwork")`;
  - `SRV-T/errors.test.ts`.

- [ ] **Step 1: Write the failing tests.**
  - `it("a provider with pdfText takes a PDF")`: a stub provider (as the file's existing stubs) with
    `capabilities: { pdf: false, pdfText: true, image: false, … }`, enabled as the statement provider. `runAiTask`
    with a PDF file reaches the stub's `run` (it records the request), not `UNSUPPORTED_INPUT`.
  - `it("a provider with neither pdf nor pdfText is still refused a PDF")`: same stub with `pdfText: false`. Expect
    `UNSUPPORTED_INPUT` and no call.
  - `it("serverNotRunning refuses with SERVER_NOT_RUNNING before sending")`: a stub whose `status()` is
    `serverNotRunning`. Expect code `SERVER_NOT_RUNNING`, `refusedBeforeSending("SERVER_NOT_RUNNING") === true`, no
    `ai_runs` row.
  - `it("a run() that refuses before sending is not recorded")`: a stub whose `run` returns
    `aiFailure("UNSUPPORTED_INPUT", …)`. Expect no `ai_runs` row. Its twin, a stub returning `INVALID_OUTPUT`, is
    recorded (one row, `ok: false`).
  - `SRV-T/errors.test.ts`: `AiTaskError("SERVER_NOT_RUNNING", …)` maps to 409 with code `SERVER_NOT_RUNNING`.
- [ ] **Step 2: Run and see them fail.** Run:
  `npm test -w @maslow/books-core -- test/ai-framework.test.ts && npm test -w @maslow/books-local -- server/test/errors.test.ts`.
  Expected: FAIL (typecheck errors on `pdfText` and the new code; a PDF refused).
- [ ] **Step 3: Implement** the edits above. Then run `npm run typecheck` and fix every `Record` the compiler names. The
  contract (`apps/books-local/contract/api-contract.ts`) fails on drift between the core and UI types, so both change
  in this task. The compiler can't see comparisons on `kind`, so also run
  `git grep -nE "descriptor\.kind|\.kind (===|!==) \"(api|cli)\"" packages apps` and check each hit for `"local"`
  (expected: `SRV/routes/ai.ts` `providerOf`, Task 7; `AiProvidersSection.tsx:116-121` and `ProviderRow.tsx`, Task 8);
  list them in the report. Core and server test stubs that build a full `ProviderCapabilities` also gain
  `pdfText: false` and go into this commit by path. List in the task report every existing test that asserted an
  `ai_runs` row for a refusal returned from `run()` (expected: none). If one exists, update it and say why (R9).
- [ ] **Step 4: Run** `npm test -w @maslow/books-core -- test/ai-framework.test.ts test/ai-fake.test.ts &&
  npm test -w @maslow/books-local -- server/test/errors.test.ts server/test/ai.test.ts &&
  npm test -w @maslow/books-ui -- test/ai-providers.test.tsx && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.**
  `git add packages/books-core/src/ai packages/books-core/test/ai-framework.test.ts apps/books-local/server/errors.ts apps/books-local/server/test/errors.test.ts packages/books-ui/src/api/types.ts packages/books-ui/src/screens/settings/ai/lastRun.ts packages/books-ui/src/screens/settings/ai/ProviderRow.tsx`
  plus any UI fixture you touched, by path.

  ```
  feat(core): make room for a provider that runs on this computer

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 2: The local address guard and the `ai.local` settings

**Files:**
- Create: `CORE/ai/local-address.ts`:
  - `LOCAL_PRESETS = { ollama: "http://localhost:11434/v1", lmStudio: "http://localhost:1234/v1" } as const`;
  - `parseLocalAddress(text: string): { ok: true; address: string } | { ok: false; message: string }` (R2). The
    message is "Use an address on this computer: localhost, 127.0.0.1 or [::1].".
- Create: `CORE/settings/local-model.ts`:
  - `LocalModelSettings` (R5), `DEFAULT_LOCAL_MODEL_SETTINGS` (Ollama preset, no models);
  - `localModelSettingsSchema` (strict, with `.default`s), `localModelPatchSchema` (partial, strict);
  - `getLocalModelSettings(db)`;
  - `updateLocalModelSettings(db, patch, actor)`. It refuses an address `parseLocalAddress` rejects with a new
    `LocalModelSettingsError("NOT_LOCAL", message)` (its only code). A preset in the patch sets the address from
    `LOCAL_PRESETS`; a typed address sets the preset to `custom` unless it equals a preset's. A change of address
    clears both models (they came from the other server's list). It audits `settings.ai_local` before and after in
    every non-mirror business with `entityId: "ai.local"`. With no business it throws the existing
    `AiSettingsError("NO_BUSINESS", …)` from `auditCompanies` (R5). A patch that changes nothing writes nothing.
  - `textModel` and `photoModel`: `z.string().trim().min(1).max(200).nullable()` (R5).
- Modify: `CORE/settings/app-settings.ts`:
  - export `auditCompanies`; `auditEach` gains an `entityId` parameter (`updateAiSettings` passes `AI_KEY`) and is
    exported;
  - `aiSettingsPatchSchema` refuses a `local` key in `models` (R5); the read schema is unchanged.
- Modify: `CORE/index.ts`: export the two new modules' public names, including `LocalModelSettingsError`.
- Modify: `SRV/errors.ts`: map `LocalModelSettingsError` (`NOT_LOCAL` is a 422 with its message), in this task, because
  `SRV-T/errors.test.ts:360-375` fails for any exported `Error` class with no case.
- Test: `CORE-T/ai-local-address.test.ts`, `CORE-T/ai-local-settings.test.ts`, `SRV-T/errors.test.ts` (a
  `LocalModelSettingsError` entry in `codedCases()`, as `AiSettingsError` has at `:328`, with
  `{ NOT_LOCAL: 422 }`).

- [ ] **Step 1: Write the failing tests.**
  - Address, accepted: `http://localhost:11434/v1`; `http://127.0.0.1:1234/v1`; `http://[::1]:11434/v1`;
    `http://localhost:11434` → `http://localhost:11434/v1`; `http://localhost:11434/` → `…/v1`;
    `HTTP://LOCALHOST:11434/v1/` → `http://localhost:11434/v1`; `http://127.1:11434/v1` and
    `http://0x7f000001:11434/v1` → `http://127.0.0.1:11434/v1` (the URL parser normalizes them; they are loopback);
    `http://localhost:11434/v1?` and `http://localhost:11434/v1#` → `http://localhost:11434/v1` (empty query and
    fragment dropped, R2).
  - Address, refused: `http://0.0.0.0:11434/v1`; `http://[::ffff:127.0.0.1]/v1` (its hostname reads
    `[::ffff:7f00:1]`); `http://192.168.1.5:11434/v1`;
    `http://localhost.evil.test/v1`; `http://user:pw@localhost:11434/v1`; `http://localhost:11434/v1?x=1`;
    `http://localhost:11434/v1#a`; `ftp://localhost/v1`; `file:///tmp/x`; `""`; `"localhost:11434"`.
  - Settings:
    - `it("reads the default with no row")`;
    - `it("saving a preset sets its address and audits settings.ai_local")`: the audit row's `entity_id` is
      `"ai.local"`; a `settings.ai` audit from `updateAiSettings` still has `entity_id` `"ai"`;
    - `it("a typed address that isn't on this computer is refused and nothing is saved")`;
    - `it("with no business, it refuses with AiSettingsError NO_BUSINESS")`;
    - `it("a model name over 200 characters is refused")`;
    - `it("changing the address clears the models")`;
    - `it("a patch that changes nothing writes no audit row")`;
    - `it("the AI settings patch refuses models.local")`: `updateAiSettings(db, { models: { local: "x" } }, …)`
      throws a zod error and saves nothing; `models.anthropic` still saves;
    - `it("the saved AI settings still read: today's shape, and one that names local")`: insert the `ai` row exactly
      as `updateAiSettings` writes it today (`{ enabled: ["anthropic"], defaultProvider: "anthropic", overrides: {},
      models: {}, autoCategorize: false }`) and expect `getAiSettings` to return it unchanged. Then one with
      `enabled: ["local"]` reads too (Review Focus 7).
  - `SRV-T/errors.test.ts`: `LocalModelSettingsError("NOT_LOCAL", …)` maps to 422 with its message, and the
    "every error class books-core exports is mapped" test stays green.
- [ ] **Step 2: Run and see them fail.** Run:
  `npm test -w @maslow/books-core -- test/ai-local-address.test.ts test/ai-local-settings.test.ts`. Expected: FAIL
  (modules missing).
- [ ] **Step 3: Implement.** Use `new URL(text.trim())` inside `try`. Compare `url.hostname` against the three
  names, and require `url.username === "" && url.password === "" && url.search === "" && url.hash === ""`. Build
  the saved address as `${url.protocol}//${url.host}${path}` (path without its trailing `/`, or `/v1`), never from
  `url.href`. In `SRV/errors.ts` add `on(LocalModelSettingsError, (e) => plain(422, e))` beside the
  `AiSettingsError` line (`:295`).
- [ ] **Step 4: Confirm no migration.** Run `git status --porcelain packages/books-core/drizzle packages/books-core/src/db/schema.ts`.
  Expected: nothing printed (R1).
- [ ] **Step 5: Run** `npm test -w @maslow/books-core -- test/ai-local-address.test.ts test/ai-local-settings.test.ts
  test/ai-framework.test.ts && npm test -w @maslow/books-local -- server/test/errors.test.ts server/test/ai.test.ts
  && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit.**
  `git add packages/books-core/src/ai/local-address.ts packages/books-core/src/settings/local-model.ts packages/books-core/src/settings/app-settings.ts packages/books-core/src/index.ts packages/books-core/test/ai-local-address.test.ts packages/books-core/test/ai-local-settings.test.ts apps/books-local/server/errors.ts apps/books-local/server/test/errors.test.ts`

  ```
  feat(core): keep a local model's address on this computer

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 3: A mock Ollama and LM Studio for tests

**Files:**
- Modify: `CORE-T/support/mock-server.ts`. Add, **below** the Mercury mock, without changing `startMercuryMock`, its
  types or its replies (the Mercury tests and `E2E/fixtures.ts:8` import it):
  - `startOpenAiStyleMock(): Promise<OpenAiStyleMock>` on `127.0.0.1` and port 0, prefix `/v1`;
  - `OpenAiStyleMock`: `{ baseUrl; requests: { method; path; authorization; body: string }[]; on(method, path,
    reply); reset(); close() }`, where a reply is `{ status?, body?, delayMs?, redirectTo?, chunked? }` or a function
    of the request returning one. With `chunked: true` the body is written in several `res.write` calls with no
    `content-length` (Node then sends it chunked), for R12's stream cap. The server reads each request body (capped
    at 25 MB) before answering;
  - helpers: `chatAnswer(content: string, opts?: { finishReason?: string; refusal?: string; usage?: { prompt_tokens:
    number; completion_tokens: number } })` (an OpenAI-style `chat.completion` body), and
    `modelList(ids: string[])` (`{ object: "list", data: [{ id, object: "model", owned_by: "library" }] }`);
  - `closedLocalPort(): Promise<string>`: binds port 0 on `127.0.0.1`, closes it, and returns
    `http://127.0.0.1:<port>/v1`, for "refused connection".
- Test: `CORE-T/openai-style-mock.test.ts` (small: the mock answers, records bodies, delays, redirects).

- [ ] **Step 1: Write the failing test.** `it("answers, records the body, delays and redirects")`. Use
  `globalThis.fetch` against the mock: a `POST /v1/chat/completions` with a JSON body is recorded with that body; a
  `delayMs: 200` route answers after at least 200 ms; a `redirectTo` route answers `302` with `location`; an unknown
  route is `404`. A `chunked: true` route answers with no `content-length` header and the full body. `closedLocalPort()`'s address refuses a connection.
- [ ] **Step 2: Run and see it fail.** Run: `npm test -w @maslow/books-core -- test/openai-style-mock.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement.** Close with `server.closeAllConnections()` as the Mercury mock does
  (`CORE-T/support/mock-server.ts:87-91`), so a delayed reply doesn't hold `close()`.
- [ ] **Step 4: Run** the new file and the Mercury mock's users once:
  `npm test -w @maslow/books-core -- test/openai-style-mock.test.ts test/mercury-client.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add packages/books-core/test/support/mock-server.ts packages/books-core/test/openai-style-mock.test.ts`

  ```
  test(core): a stand-in for Ollama and LM Studio

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 4: The local adapter: status, models and text runs

**Files:**
- Create: `CORE/ai/api/local-openai.ts`:
  - `createLocalModelProvider(opts: { secrets: SecretStore; fetch?: typeof fetch }): LocalModelProvider`;
  - `isLocalModelProvider(p: AiProvider): p is LocalModelProvider`;
  - descriptor (a getter, as `CORE/ai/api/openai.ts:136-138`): `id: "local"`, `kind: "local"`, `vendor: "Local"`,
    `label: "Local model (Ollama or LM Studio)"`, `dataNote: "Files stay on this computer"`,
    `signInHint: "Start Ollama or LM Studio, choose its address below, then Check again"`,
    `capabilities: { pdf: false, pdfText: true, image: photoModel !== null, structuredJson: true, reportsUsage: true,
    reportsCost: true }`, `models` (from the last probe, else null), `defaultModel` (the text model),
    `personalUseOnly: false`;
  - `configure(s)` replaces the held settings and clears the remembered model list when the address changed;
  - `status(o)` (R15) and `run(req)` for **text** requests (`req.file === null`) (R3, R8, R12, R10). A request with a
    file returns `UNSUPPORTED_INPUT` for now; Task 5 adds files;
  - every request: `parseLocalAddress` again (R2), `redirect: "error"`, `signal: AbortSignal.timeout(…)`, a JSON
    body, and `Authorization: Bearer <key>` only when `secrets.get(aiKeyAccount("local"))` is not null.
  - Keep each function under about 50 lines: `request()`, `readAnswer()`, `fromHttpStatus()`, `fromThrown()`.
- Modify: `CORE/ai/registry.ts`: export `loadLocalModelSettings(db, registry)` (R5) here or in
  `CORE/settings/local-model.ts`, whichever avoids an import cycle; `CORE/index.ts` exports it and the factory.
- Test: `CORE-T/ai-local.test.ts`; `CORE-T/ai-local-hosted.test.ts` (R13's guard).

- [ ] **Step 1: Write the failing tests.** Every test starts `startOpenAiStyleMock()`, builds the provider with
  `fetch: globalThis.fetch` and a memory secret store, and `configure`s it with `address: mock.baseUrl`.
  - `it("without probe, contacts nobody")`: `status()` → `connected`, detail "Not checked yet";
    `mock.requests` is empty. Also with the default settings (the Ollama preset) and **no** `configure` call: still
    no request, so a preset is never contacted.
  - `it("with probe, lists the models and remembers them")`: `GET /v1/models` answers `modelList(["qwen2.5:7b",
    "llama3.1:8b"])` → `connected`; `descriptor.models` is sorted.
  - `it("a refused connection is serverNotRunning")`: address `await closedLocalPort()`.
  - `it("a refused connection on localhost is serverNotRunning too")`: the same closed port with the host swapped to
    `localhost` (`http://localhost:<port>/v1`, as both presets use). Node tries `::1` and `127.0.0.1` and throws an
    `AggregateError` cause (R12). Expect `serverNotRunning` from `status({ probe: true })` and
    `SERVER_NOT_RUNNING` from `run`.
  - `it("the model list keeps only sane ids")`: `/v1/models` answers ids including a 201-character id, a number and a
    duplicate; `descriptor.models` holds only the valid, unique, sorted string ids (R15).
  - `it("a /models answer over 2 MB is cut off")`: a chunked 3 MB body with no `content-length` → `connected` with
    the "Couldn't list the models right now" problem; `descriptor.models` unchanged.
  - `it("401 is keyInvalid; a saved key is sent as a bearer token; none is sent without one")`.
  - `it("no text model: connected, with 'Choose a model below.'")`.
  - `it("a text run sends chat completions with a strict json_schema and parses the content")`: answer
    `chatAnswer('{"ok":true}', { usage: { prompt_tokens: 12, completion_tokens: 3 } })`. Check the recorded body:
    `model` is the text model, `response_format.type === "json_schema"`, `json_schema.strict === true`, the schema
    has no `$schema` key, `stream === false`, and the prompt is the last text part. Check the result: `ok`, usage 12
    and 3, `costMicroUsd === 0n`, `costSource === "provider"`.
  - `it("unwraps a fenced json answer")`: content "```json\n{\"ok\":true}\n```".
  - `it.each` over the answer cases of R12: broken JSON → `INVALID_OUTPUT`; schema mismatch → `INVALID_OUTPUT`;
    empty content → `NO_STRUCTURED_OUTPUT`; `finish_reason: "length"` → `NO_STRUCTURED_OUTPUT`; a `refusal` →
    `REFUSED`; `404` → `PROVIDER_ERROR`; `429` and `503` → `RATE_LIMITED`; `500` → `PROVIDER_ERROR`; a 3 MB body
    with a `content-length` → `PROVIDER_ERROR`; a 3 MB **chunked** body with no `content-length` →
    `PROVIDER_ERROR`. For each, the message contains none of the server's body text.
  - `it("runs on its own text model, whatever req.model or models.local say")`: `run({ …, model: "other" })` sends
    `model` = the configured text model and returns it as the run's model. Through `runAiTask`, with an `ai` row
    written directly with `models: { local: "stray" }`, the recorded request and the `ai_runs` row use the text
    model (R5).
  - `it("loadLocalModelSettings configures the registry's local provider")`: save `ai.local` with
    `updateLocalModelSettings`, call `loadLocalModelSettings(db, registry)`, and `descriptor.defaultModel` is the
    saved text model; with a registry that holds no local provider it does nothing and doesn't throw. (This replaces
    a start-up test in `SRV-T/main.test.ts`, R14.)
  - `it("a slow answer times out")`: a `delayMs: 500` route and `req.timeoutMs: 100` → `TIMEOUT`.
  - `it("a redirect is never followed")`: `redirectTo: "http://127.0.0.1:9/v1/chat/completions"` → a failure, and
    the mock saw exactly one request.
  - `it("an address edited to another machine is refused before any request")`: `configure` with
    `address: "http://192.168.1.5:11434/v1"` (bypassing the save check) → `run` fails with `UNSUPPORTED_INPUT`;
    `status({ probe: true })` is `serverNotRunning` with no request made.
  - `it("refuses to exist under tests without an injected fetch")`: `createLocalModelProvider({ secrets })` throws
    `/inject/` (`apiFetch`).
  - Through `runAiTask`: `it("a category suggestion runs on the local provider")`. Register it in a registry, save
    settings with `enabled: ["local"], defaultProvider: "local"`, call `loadLocalModelSettings(db, registry)` after
    `updateLocalModelSettings` with the mock's address and a text model. Expect one `ai_runs` row with
    `provider_id = 'local'`, `ok = true`, cost 0. The recorded request's text contains every category name the
    prompt listed (R17), and its `response_format` schema has no `enum` of those names.
  - The unattended path, in `CORE-T/categorize.test.ts`: `it("the sync's categorize step with the local model not
    running says so and records nothing")`. Local on as the category-suggestion provider, address
    `await closedLocalPort()`, one waiting group. `categorizeWaiting` (`CORE/categorize/categorize.ts:238`) gives
    `aiFailed` with code `SERVER_NOT_RUNNING`, no `ai_runs` row, and the entries stay in Uncategorized. If the outcome
    turns into owner text (a Needs-you note), `findRetiredWords` over it is `[]`.
  - `CORE-T/ai-local-hosted.test.ts`: `it("books-cloud never uses the local provider")`. Walk every `.ts`/`.tsx`
    file under `apps/books-cloud` (resolved from the test file; a missing folder means no files) and expect none to
    contain `createLocalModelProvider`, `isLocalModelProvider`, `loadLocalModelSettings` or `kind: "local"`. It
    passes trivially on this branch (R13).
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-core -- test/ai-local.test.ts`. Expected:
  FAIL (module missing).
- [ ] **Step 3: Implement.**
  - Read every response body (chat completions and `/models`) through one helper that refuses a `content-length`
    over 2 MB, then reads `res.body` with a reader and a byte counter, cancels the reader and fails as soon as the
    count passes 2 MB, and decodes with `TextDecoder` at the end. Never `res.text()` or `res.json()` on its own.
  - Find the refused-connection cause by walking `error.cause`; on each step check `.code === "ECONNREFUSED"`, and
    on an `AggregateError` also each entry of `.errors` (R12).
  - An abort from `AbortSignal.timeout` throws a `DOMException` named `TimeoutError`.
  - The run's `model` is always the held `textModel` (or `photoModel` for an image), never `req.model` (R5).
- [ ] **Step 4: Run** `npm test -w @maslow/books-core -- test/ai-local.test.ts test/ai-local-hosted.test.ts
  test/ai-framework.test.ts test/categorize.test.ts && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/ai/api/local-openai.ts packages/books-core/src/ai/registry.ts packages/books-core/src/index.ts packages/books-core/test/ai-local.test.ts packages/books-core/test/ai-local-hosted.test.ts packages/books-core/test/categorize.test.ts`
  (plus `packages/books-core/src/settings/local-model.ts` if `loadLocalModelSettings` went there)

  ```
  feat(core): run AI on a model served by Ollama or LM Studio

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 5: The local adapter: statements and receipts (PDF text, photos)

**Files:**
- Modify: `CORE/ai/api/local-openai.ts`:
  - `pdfAsText(path): Promise<{ ok: true; text: string } | { ok: false; message: string }>` (R6), using
    `readPdfText`, `toLines` (`CORE/import/pdf/extract.ts:38, 85`), `isImageOnly`
    (`CORE/import/pdf/image-only.ts:7`) and `PdfLimitError`;
  - an image (`image/png|jpeg|webp|gif`) becomes `{ type: "image_url", image_url: { url: "data:<type>;base64,…" } }`
    through `encodedFile` (`CORE/ai/api/http-errors.ts:41-45`), and the request's `model` is `photoModel` (R7). With no
    photo model, `UNSUPPORTED_INPUT`, "Choose a model for receipt photos in Settings → AI providers."
    (`inputRefusal` normally stops this first, because `image` is false then);
  - any other media type: `UNSUPPORTED_INPUT`.
- Modify: `CORE/ai/run.ts`, `inputRefusal` (`:40-50`): for an image and a provider with `pdfText` but not `image`,
  return "Choose a model for receipt photos in Settings → AI providers, or another provider for receipts." (R7). Every
  other refusal text is unchanged.
- Test: `CORE-T/ai-local.test.ts` (new `describe("files")`), `CORE-T/ai-statement.test.ts`,
  `CORE-T/receipts.test.ts`.

- [ ] **Step 1: Write the failing tests.** Build PDFs with the synthetic renderers already used by the tests (search
  `CORE-T` for `renderPdf(` and the receipt helper the receipts tests use; `E2E/synth-files.ts:128` `receiptFile`
  shows both).
  - `it("a text PDF is sent as its text, never as a file")`: the recorded body has no `image_url` and no
    `file`/`input_file` part, and its prompt text contains "The file is not attached", `Page 1` and a description from
    the statement.
  - `it("a scan is refused before anything is sent, and not recorded")`: a scanned PDF (the `SCANNED` layout,
    `E2E/synth-files.ts:76-79`) through `runAiTask` → `UNSUPPORTED_INPUT` with the scan message; the mock saw no
    `POST /v1/chat/completions` (the status probe's `GET /v1/models` comes first, R9); no `ai_runs` row (R9).
  - `it("too much text is refused")`: stub the text with 200,001 characters through a small test seam (export
    `MAX_PDF_TEXT_CHARS` and a pure `pagesAsText(pages)` and test that the limit refuses), so no huge PDF is built.
  - `it("a photo goes to the photo model as a data URL")`: a PNG receipt; the body's `model` is the photo model and
    has one `image_url` part starting `data:image/png;base64,`.
  - `it("with no photo model, a photo receipt is refused before sending")`: through `runAiTask`, task `receipt`, a PNG
    → `UNSUPPORTED_INPUT` from `inputRefusal` with the message "Choose a model for receipt photos in Settings → AI
    providers, or another provider for receipts." (R7); no request; `findRetiredWords` over the message is `[]`. A
    provider with neither `image` nor `pdfText` still gets today's "can't read images" text.
  - In `CORE-T/ai-statement.test.ts`: `it("Read with the local model reads a text PDF statement and it ties out")`.
    Stage a PDF batch whose layout the local reader doesn't know, or reuse the file's existing "difference" setup,
    with the local provider as the statement provider and the mock answering `statementJson(truth)`
    (`CORE/synth/variants.ts:57`). `reextractWithAi` (`CORE/import/ai/statement.ts:206`) gives `extractor: "ai"`,
    the provider id `local`, and a tie-out that matches.
  - In `CORE-T/receipts.test.ts`: `it("a PDF receipt is read by the local model through its text")` and
    `it("a photo receipt is read by the local photo model")`. The mock answers `receiptJson(receipt)`
    (`CORE/synth/variants.ts:79`). Expect the receipt's total and date, and `extraction.providerId === "local"`.
- [ ] **Step 2: Run and see them fail.** Run:
  `npm test -w @maslow/books-core -- test/ai-local.test.ts test/ai-statement.test.ts test/receipts.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement.** Keep `receipts.ts`, `statement.ts`, `categorize.ts` and `suggest.ts` unchanged (Scope).
- [ ] **Step 4: Run** the three files, `test/ai-framework.test.ts` (it holds today's `inputRefusal` tests) and
  `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add packages/books-core/src/ai/api/local-openai.ts packages/books-core/src/ai/run.ts packages/books-core/test/ai-local.test.ts packages/books-core/test/ai-statement.test.ts packages/books-core/test/receipts.test.ts`

  ```
  feat(core): read statements and receipts with a local model

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 6: The import review offers the local model, and says why not for a scan

**Files:**
- Modify: `CORE/import/review.ts`, `aiOfferFor` (`:463-478`):
  - offer `{ providerId, label }` when the chosen statement provider is on and either `capabilities.pdf`, or
    `capabilities.pdfText` and the batch's reading did not fail as `imageOnly` (a scan already marked `aiFailed` is
    still offered, R18);
  - for a scan with a `pdfText`-only provider, return `{ reason: LOCAL_SCAN_HINT }`, a new export next to
    `TURN_ON_AI_HINT` (`:453`): "A local model can't read a scan. Choose another provider for statements in Settings →
    AI providers, or type the rows yourself.";
  - everything else unchanged.
- Test: `CORE-T/ai-statement.test.ts` (it holds today's `aiOffer` tests), a new `describe("local model offer")`.
  The shared `CORE-T/plain-words-core.test.ts` is **not** edited: it checks text by running core code, and widening it
  widens the rebase. The new strings are checked with `findRetiredWords` here instead.

- [ ] **Step 1: Write the failing tests.**
  - `it("offers Read with Local model for a PDF the local reader couldn't read")` (`unrecognized`, and a tie-out
    `difference`): `aiOffer.label === "Local model (Ollama or LM Studio)"`.
  - `it("for a scan, says a local model can't read it")`: `imageOnly` → `{ reason: LOCAL_SCAN_HINT }`.
  - `it("a cloud provider is still offered for a scan")`: the fake provider (pdf: true) → offered, unchanged.
  - `it("after a failed AI reading of a scan, local is offered and refused cleanly")` (R18): stage a scan, make the
    fake's reading fail (the batch's parse reason becomes `aiFailed`), switch statements to the local provider. The
    review offers "Read with Local model"; `reextractWithAi` throws `AiTaskError` `UNSUPPORTED_INPUT` with the scan
    message; the batch (parse reason, message, rows) is unchanged, no `import.reextract` audit row is written and the
    mock saw no `POST /v1/chat/completions`.
  - `it("the new words speak plainly")`: `findRetiredWords` (`../../books-ui/src/help/retired.ts`, as
    `CORE-T/plain-words-core.test.ts:7` imports it) over `LOCAL_SCAN_HINT`, `aiErrorMessage("SERVER_NOT_RUNNING")`
    and the adapter's refusal messages (export them from `local-openai.ts`) is `[]` for each.
- [ ] **Step 2: Run and see them fail.** Run:
  `npm test -w @maslow/books-core -- test/ai-statement.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -w @maslow/books-core -- test/ai-statement.test.ts test/plain-words-core.test.ts`.
  Expected: PASS (the shared guard unchanged and still green).
- [ ] **Step 5: Commit.** `git add packages/books-core/src/import/review.ts packages/books-core/test/ai-statement.test.ts`
  (plus `packages/books-core/src/ai/api/local-openai.ts` if its messages were exported here)

  ```
  feat(core): offer the local model on the import review

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 7: Server: register the local provider, its settings route, its key

**Files:**
- Modify: `SRV/app.ts`:
  - `aiProvidersFromEnv(env, secrets, fetch?)` (`:85-95`): real mode appends `createLocalModelProvider({ secrets,
    fetch })` after `apiKeyProviders`; fake mode adds it only with `BOOKS_AI_LOCAL=on` (R14).
- Modify: `SRV/main.ts`: in `main()` (`:136-160`), after `openDatabase` and before `listen`, one awaited
  `loadLocalModelSettings(db, opts.ai.registry)`. A failure is logged as `local-model settings: <code>` and is not
  fatal (as `backfillOwnerPicks`, `:102-112`). Nothing else changes there; the loading itself is tested in core
  (Task 4), not by spawning the server (R14).
- Modify: `SRV/routes/ai.ts`:
  - `GET /api/ai/local` → `getLocalModelSettings(db)` plus `presets: LOCAL_PRESETS`;
  - `PUT /api/ai/local` → `updateLocalModelSettings(db, parse(localModelPatchSchema, req.body), ACTOR)`, then
    `loadLocalModelSettings(db, deps.registry)` and `deps.registry.forgetCheck("local")`. `LocalModelSettingsError`
    `NOT_LOCAL` is a 422 with its message (mapped in Task 2); no business is the existing `AiSettingsError`
    `NO_BUSINESS`, a 409 as for `/settings`;
  - `providerOf`'s `takesKey` accepts kind `"api"` or `"local"` (R4).
- Modify: `apps/books-local/contract/api-contract.ts` and `UI/api/types.ts`: the `GET/PUT /ai/local` body types
  (`LocalModelSettings`, `LocalModelPatch`, `presets`).
- Test: `SRV-T/ai.test.ts`. `SRV-T/main.test.ts` is **not** edited, and no test spawns the server with
  `BOOKS_AI_LOCAL=on` (the child inherits `VITEST` and dies building the provider, R14); it is run once to show the
  `main.ts` change didn't break start-up.

- [ ] **Step 1: Write the failing tests.**
  - `ai.test.ts`:
    - `it("BOOKS_AI_LOCAL=on adds the local provider to the fake; any other value throws")`, using the new `fetch`
      argument. The existing test (`:203-207`) stays: `fake` alone is still only the fake.
    - `it("PUT /api/ai/local saves a preset, and the provider uses it at once")`: build the app with the local
      provider (injected fetch) and the mock; `PUT { address: mock.baseUrl, textModel: "qwen2.5:7b" }` → 200;
      `GET /api/ai/providers` lists `local` with `defaultModel: "qwen2.5:7b"`.
    - `it("PUT /api/ai/local refuses an address off this computer")`: `{ address: "http://10.0.0.2:11434/v1" }` →
      422, message names localhost; nothing saved.
    - `it("POST /api/ai/providers/local/check probes the address and lists the models")`.
    - `it("PUT and DELETE /api/ai/providers/local/key work; a CLI's still 404")`.
    - `it("Test a run works on the local provider")`: `POST /api/ai/providers/local/test` with the mock answering
      `{"ok":true}` → `{ ok: true }`.
    - `it("PUT /api/ai/settings refuses models.local")`: 400 `VALIDATION_ERROR`, nothing saved (R5).
- [ ] **Step 2: Run and see them fail.** Run:
  `npm test -w @maslow/books-local -- server/test/ai.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test -w @maslow/books-local -- server/test/ai.test.ts server/test/errors.test.ts
  server/test/main.test.ts && npm run typecheck`. Expected: PASS (`main.test.ts` unchanged).
- [ ] **Step 5: Commit.** `git add apps/books-local/server/app.ts apps/books-local/server/main.ts apps/books-local/server/routes/ai.ts apps/books-local/server/test/ai.test.ts apps/books-local/contract/api-contract.ts packages/books-ui/src/api/types.ts`

  ```
  feat(local): serve the local model's settings and register it

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 8: Settings › AI providers: "On this computer", and local for every task

**Files:**
- Create: `UI/screens/settings/ai/LocalModelControls.tsx`:
  - two preset buttons, "Use Ollama" and "Use LM Studio", which save the preset (never probe on their own);
  - an "Address" field with "Save address", showing a 422's message;
  - after a check, "Model for text" (required) and "Model for receipt photos (optional)" selects from
    `descriptor.models`;
  - the optional key, reusing `KeyDialog` (`UI/screens/settings/ai/KeyDialog.tsx`). Its title is built from
    `apiName` (`ProviderRow.tsx:35`, `${vendor} API`), which would read "Add Local API key". For kind `"local"`,
    `KeyDialog` titles itself "Add a key for the local model (only if LM Studio asks for one)" (or "Replace the key
    for the local model"), and the row's button says "Add key (optional)";
  - help text, in this order:
    - "Runs on this Mac with Ollama or LM Studio. Files stay on this computer.";
    - "For text, try llama3.1 or qwen2.5. For receipt photos, try qwen2.5vl or gemma3.";
    - "This can take a few minutes on a local model.";
    - "If a long statement comes back short, raise the model's context length in Ollama or LM Studio.";
    - "Scanned PDFs need another provider.".
- Modify:
  - `UI/screens/settings/ai/AiProvidersSection.tsx` (`:116-121`): a third group, "On this computer", for kind
    `"local"`, after the API group;
  - `UI/screens/settings/ai/ProviderRow.tsx`:
    - render `LocalModelControls` for kind `"local"` (`ApiControls` stays for `"api"`);
    - keep "Use" off while a local provider has no text model (`defaultModel === null`);
    - `capabilityText` shows "Reads PDFs" when `pdf || pdfText`, and adds "(their text)" for `pdfText` without `pdf`;
  - `UI/screens/settings/ai/TaskChoices.tsx` (`:12-21`): `needs` becomes a predicate:
    - statement: `pdf || pdfText`;
    - receipt: `image || pdfText`;
    - suggestions: `structuredJson`.
    A local provider with no photo model is selectable for receipts, labelled "Local model (Ollama or LM Studio) —
    PDF receipts only until you choose a photo model";
  - `UI/api/client.ts` and `UI/api/hooks.ts`, in the existing flat style (`aiSettings`, `updateAiSettings`,
    `client.ts:432-445`; `useUpdateAiSettings = useAiWrite(…)`, `hooks.ts:818`):
    - `localModelSettings(signal?)` (`GET /ai/local`) and `updateLocalModelSettings(patch)` (`PUT /ai/local`) in
      `client.ts`, appended after `testAiProvider`;
    - `useLocalModelSettings()` (a query under `queryKeys.ai("local")`) and `useUpdateLocalModelSettings()` (via
      `useAiWrite`, whose `queryKeys.ai()` invalidation, `hooks.ts:811`, refreshes the providers listing and the
      local settings together) in `hooks.ts`;
  - `UI/help/glossary.ts`: **append** one entry at the end of `GLOSSARY`: `{ id: "local-model", term: "Local model",
    meaning: "An AI that runs on this Mac (Ollama or LM Studio), so your files stay on this computer", cpaWord: "local
    LLM" }`.
- Test: `UI-T/ai-providers.test.tsx` (a new `describe("On this computer")`).

- [ ] **Step 1: Write the failing tests.** Fixture: a `local` listing (kind `"local"`, `pdfText: true`, models
  `["llama3.1:8b", "qwen2.5vl:7b"]`) beside today's.
  - `it("shows the local model with Files stay on this computer")`.
  - `it("Use Ollama saves the preset and doesn't check it")`: the calls are one `PUT /api/ai/local` with
    `{ preset: "ollama" }`, no `POST …/check`.
  - `it("a typed address off this computer shows the reason")`: a 422 answer's message is shown.
  - `it("choosing models saves textModel and photoModel")`.
  - `it("Use stays off until a text model is chosen")`.
  - `it("Not running says how to start it")`: state `serverNotRunning` shows "Not running" and the sign-in hint.
  - `it("the local key dialog doesn't call it an API key")`: opening the key dialog on the local row shows the title
    "Add a key for the local model (only if LM Studio asks for one)"; no text on the local row contains "Local API".
    An API provider's dialog still reads "Add OpenAI API key".
  - `it("local can be chosen for statements, receipts and suggestions")`: with `local` on, each of the three task
    selects has an enabled option "Local model (Ollama or LM Studio)…", and with no photo model the receipts option
    says "PDF receipts only until you choose a photo model".
  - `it("the local section speaks plainly")`: `findRetiredWords` (`UI/help/retired.ts`) over the rendered section's
    text is `[]`.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w @maslow/books-ui -- test/ai-providers.test.tsx`.
  Expected: FAIL.
- [ ] **Step 3: Implement.** Use the existing Coach classes (`mb-ai__*`, `mb-settings__*`, `mb-field`); no new
  colours; nothing under `UI/theme/maslow/`.
- [ ] **Step 4: Run** `npm test -w @maslow/books-ui -- test/ai-providers.test.tsx test/plain-words.test.tsx test/settings.test.tsx && npm run typecheck`.
  Expected: PASS. If a Help test counts glossary entries, update its count by one and name it in the report.
- [ ] **Step 5: Commit.** `git add packages/books-ui/src/screens/settings/ai packages/books-ui/src/api/client.ts packages/books-ui/src/api/hooks.ts packages/books-ui/src/help/glossary.ts packages/books-ui/test/ai-providers.test.tsx`

  ```
  feat(ui): choose a local model in Settings, for every AI task

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 9: e2e: set up a local model and read two receipts with it

**Files:**
- Modify: `E2E/fixtures.ts`:
  - `BASE_PORT` (`:15`) reads `BOOKS_E2E_BASE_PORT`, default 5199, and `SHARED_BASE_PORT` (`:167`) reads
    `BOOKS_E2E_SHARED_BASE_PORT`, default `BASE_PORT + 100` (R16). Each must be an integer 1024–65000; a range
    (base … base + 3) that includes 5180 throws before any server starts;
  - a new option `localAi: boolean` (default false). When true, the fixture starts `startOpenAiStyleMock()` from
    `../../../packages/books-core/test/support/mock-server.ts` before the server, sets `BOOKS_AI_LOCAL: "on"` beside
    `BOOKS_AI_PROVIDERS: "fake"` (`:60-62`), exposes the mock as a `localAiMock` fixture, and closes it after the test.
- Create: `E2E/local-ai.spec.ts`, with `test.use({ localAi: true })` and the default seed (the mini fixture, as
  `E2E/receipts.spec.ts`).

- [ ] **Step 1: Write the test** `"6. a local model reads a receipt photo and a PDF receipt; files stay on this computer"`:
  1. The mock answers `GET /v1/models` with `modelList(["llama3.1:8b", "qwen2.5vl:7b"])`. For
     `POST /v1/chat/completions` it answers by the request body: a body with `image_url` →
     `chatAnswer(JSON.stringify(receiptJson(PHOTO)))`, otherwise `receiptJson(KIOSK)`. Use the same `PHOTO` and
     `KIOSK` receipts and files as `E2E/receipts.spec.ts:8-10, 30-31`.
  2. Open Settings › AI providers (`openAiSettings`, `E2E/setup.ts:121`). The "Local model (Ollama or LM Studio)"
     group shows "Files stay on this computer".
  3. **Type** `localAiMock.baseUrl` in "Address" and save. Never click a preset first (Review Focus 2). Click "Check
     again" → "Connected".
  4. Choose "llama3.1:8b" for text and "qwen2.5vl:7b" for receipt photos. Turn "Use" on, and choose it as the
     default provider.
  5. Upload both receipts (as `E2E/receipts.spec.ts` does after its setup). Both cards show their merchant and total.
  6. The mock saw exactly two chat requests: the photo's `model` is `qwen2.5vl:7b` with one `image_url`; the PDF's
     `model` is `llama3.1:8b`, with no `image_url` and "The file is not attached" in its text.
  7. Settings' usage (behind "Usage details") shows the local model with 2 runs and "$0.00".
- [ ] **Step 2: Run from a copy** (the e2e fails from a worktree path with a dot-folder; copy anyway, as CLAUDE.md
  says). With the Bash sandbox off:

  ```sh
  rsync -a --delete --exclude .data --exclude .env --exclude '.env.*' /Users/kesh/Documents/maslow-books-wt/local-ai/ $HOME/local-ai-e2e/
  cd $HOME/local-ai-e2e && (test -d node_modules || npm ci) && BOOKS_E2E_BASE_PORT=5210 BOOKS_E2E_SHARED_BASE_PORT=5215 npm run e2e -- local-ai.spec.ts
  ```

  Expected: PASS on ports 5210–5213. Then run the whole suite there:
  `BOOKS_E2E_BASE_PORT=5210 BOOKS_E2E_SHARED_BASE_PORT=5215 npm run e2e` (shared servers on 5215–5218). Expected:
  about 127 + 1 (re-take the baseline after a rebase). A timeout counts only if it also fails when re-run alone.
  Delete `$HOME/local-ai-e2e` afterwards. Never point rsync at a worktree as its destination.
- [ ] **Step 3: Commit** (from the worktree). `git add apps/books-local/e2e/fixtures.ts apps/books-local/e2e/local-ai.spec.ts`

  ```
  test(e2e): read receipts with a local model through Settings

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 10: Docs

**Files:**
- Modify:
  - `README.md`, "AI providers" (`:91-105`): **append** one bullet after the existing provider bullets: "**Local model
    (Ollama or LM Studio)** runs on this Mac, so files stay on this computer and there is nothing to pay. Choose
    Ollama or LM Studio (or type an address on this computer), click Check again, then pick a model for text and,
    for receipt photos, one that reads images (for example `qwen2.5vl` or `gemma3`). Statements and PDF receipts are
    sent as their text; a scanned PDF needs another provider. Runs can take a few minutes." In "Known limitations"
    (`:263+`), append: "A local model can't read scanned PDFs, and long statements may need a bigger context length
    in Ollama or LM Studio."
  - `docs/project-history.md`: **append** a Timeline line and a "What each milestone gave the owner" line for the
    local models. Add a "Test suite growth" row `| Local models | core | ui | local | e2e |`; Task 11 fills in the
    counts. Append only; other branches edit the same file.
  - `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md`: next to the bring-your-own AI key lines
    (`:162`, `:211`), append R13's sentence.
  - `docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md`: one line under the §3 heading (`:66`):
    "Corrected by the plan `2026-12-19-local-ai-models.md`, rulings R4, R7, R8 and R10; the plan wins where they
    differ."
- Create: `docs/superpowers/plans/2026-12-19-local-ai-models-outcome.md` as a placeholder with `## What shipped`,
  `## Rulings` (R1–R18 copied from this plan, plus any added during the build as R19+), `## Owner steps`,
  `## How to walk through it on a copy`, `## Backlog` and `## Test counts`. Seed the backlog with:
  - reading scanned PDFs locally (OCR, or a vision model on page images);
  - detecting a photo model from Ollama's `/api/show` or LM Studio's `/api/v0/models`, instead of asking;
  - a per-model context-length setting;
  - streaming progress for long local runs;
  - an address on another computer on the owner's network (refused by R2), if the owner ever asks;
  - keep a batch's original `imageOnly` when an AI reading fails, so the review says why before offering the local
    model (R18);
  - move the sync's AI categorize step out of the sync's single-flight lock if slow local runs hold it too long (R8);
  - note for owners: going back to a build from before this branch after choosing the local model resets the AI
    choices to "nothing on" (R5).

- [ ] **Step 1:** Make the edits.
- [ ] **Step 2:** Run `npx biome check packages apps scripts biome.json package.json` (docs aren't linted, but the
  task must leave it green).
- [ ] **Step 3: Commit.** `git add README.md docs/project-history.md docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md docs/superpowers/plans/2026-12-19-local-ai-models-outcome.md`

  ```
  docs: record the local-model provider and keep it off hosted

  Authored-By: Rakesh David <rakesh@maslow.ai>
  ```

### Task 11: Close: full checks, walkthrough on a copy, outcome doc, owner steps

- [ ] **Step 1: Full checks.** Run: `npm test && npm run typecheck && npx biome check packages apps scripts
  biome.json package.json && npm run test:pg -w @maslow/books-core`. Record the counts per suite (core, ui, local)
  against the baseline on `main` today: core 1400 (+2 skipped), ui 1101, local 431, e2e 127. Re-take it from `main`
  after the rebases (Step 6). Run e2e from a copy as in Task 9 and record its count. Confirm
  `git status --porcelain packages/books-core/drizzle` prints nothing (R1), and that `git grep -n "11434\|:1234"`
  outside `CORE/ai/local-address.ts`, the help text, docs and tests that assert the presets is empty.
- [ ] **Step 2: Final whole-branch review** (a reviewer subagent over `git diff docs/local-ai-and-quickbooks...feature/local-ai-models`),
  focused on the Review Focus list. Fix its findings with tests.
- [ ] **Step 3: Owner step: walkthrough on a copy.** Agents never copy `.data`. Use the recipe in the OFX plan's Task 15
  Step 3 (`docs/superpowers/plans/2026-12-19-bank-file-import-ofx.md`), with `local-ai-walkthrough-*` folder names
  and port **5191** (or the next free one in 5191+, never 5180). For this walkthrough leave `BOOKS_AI_PROVIDERS`
  **unset**, so the real local provider is registered. With no Ollama or LM Studio running, the owner checks the
  words, the presets, "Not running", the address refusal, and that "Use" stays off. The owner checks with a real model
  in Step 4.
- [ ] **Step 4: Owner step: a live run on the owner's own Ollama or LM Studio, on the COPY** (spec §7; needs the
  owner's consent). Agents never start the owner's model server or call it.
  1. The owner installs Ollama or LM Studio and pulls a text model (for example `qwen2.5`) and a photo model (for
     example `qwen2.5vl`).
  2. On the copy from Step 3, the owner turns on the local model and chooses it for all three tasks.
  3. The owner runs "Test a run", reads one text-PDF statement with "Read with Local model", one receipt photo, one PDF
     receipt and one Sync categorize (noting how long the categorize step took, R8).
  4. The owner pastes back, per task: the model, whether it worked, the time taken, and the code of any failure.
     Never the file, the answer or any figure.
  5. The agent records the results in the outcome doc. A photo model that doesn't follow the schema, or a context
     limit that cut a statement, goes in as a ruling (R19+) or a backlog line.
- [ ] **Step 5: Outcome doc.**
  - Fill in `docs/superpowers/plans/2026-12-19-local-ai-models-outcome.md`:
    - what shipped;
    - every ruling (R1–R18 plus R19+ from the build, each with why);
    - the owner-step results;
    - the walkthrough recipe;
    - the backlog;
    - the test counts.
  - Fill in the project-history lines and the "Test suite growth" row with Step 1's counts.
  - `git add docs/superpowers/plans/2026-12-19-local-ai-models-outcome.md docs/project-history.md`

    ```
    docs: outcome of the local-model provider

    Authored-By: Rakesh David <rakesh@maslow.ai>
    ```
- [ ] **Step 6: Rebase notes (merge order: H2a, then OFX, then this branch).** Agents never push or merge; the
  owner's OK is needed for each merge. Write this list into the outcome doc and the PR body, if a PR is opened later.
  - **After H2a lands**, expect conflicts in:
    - `CORE/ai/run.ts`: H2a swaps `loadWritableCompany` for `assertWritableCompany` in `testProviderRun`. Keep H2a's
      call; this branch's edits are `STATE_CODES`, `inputRefusal` and `runOnProvider`;
    - `CORE/settings/app-settings.ts`: H2a locks the `ai` row (`insert … onConflictDoNothing`, then `select … for
      update`) in `updateAiSettings`. Give `updateLocalModelSettings` the same lock on the `ai.local` row, with a test
      in H2a's `write-lock.test.ts` style;
    - `SRV/app.ts`, `SRV/errors.ts`, `SRV/routes/ai.ts` (H2a reshapes all three; keep H2a's shape and re-add the
      local registration, the 422 mapping, `SERVER_NOT_RUNNING` in `AI_REFUSALS`, and the `/local` routes);
    - `SRV-T/ai.test.ts`, `SRV-T/errors.test.ts`, `SRV-T/helpers.ts` (`SRV/main.ts` too, for the one
      `loadLocalModelSettings` call);
    - `CORE-T/receipts.test.ts`: H2a rewrites `CORE/receipts/receipts.ts` (a company lock and `stillOurs` around the
      read); Task 5's two local-receipt tests must still pass on its shape;
    - `E2E/fixtures.ts` if H2a changed it (this branch makes its ports configurable, Task 9);
    - `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md` (H2a may edit it; Task 10 appends R13's
      sentence next to the bring-your-own-key lines; keep both sides);
    - **books-cloud (mandatory, R13):** run `CORE-T/ai-local-hosted.test.ts` again and confirm it now scans real
      files under `apps/books-cloud` (it must find at least one file, or say why). Confirm books-cloud still
      registers no AI provider; if it now builds a registry, add a books-cloud test that it holds no provider of kind
      `"local"`. Record the result in the outcome doc.
  - **After the OFX import lands**, expect conflicts in:
    - `CORE/import/review.ts` (OFX edits next to `aiOfferFor`, `:470`);
    - `CORE/import/ai/statement.ts` (OFX's format check at `:178`; this branch doesn't edit the file, so it should
      apply cleanly);
    - `CORE/index.ts` (both branches append exports), `UI/api/client.ts` (both append methods), and, if OFX touched
      them, `UI/api/types.ts` and `apps/books-local/contract/api-contract.ts`. Keep both sides' appended lines;
    - `UI/help/glossary.ts`, `README.md`, `docs/project-history.md`. Keep both sides' appended entries, OFX's first.
      (This branch doesn't edit either shared plain-words guard file.)
  - **Whichever lands last re-takes the count baselines from `main`** before writing counts into the outcome doc,
    project history and CLAUDE.md.

## Review notes (2026-12-19, plan review; each finding checked against the code)

Fixed:
- **`LocalModelSettingsError` and `SRV-T/errors.test.ts:360-375`.** Confirmed: the test fails for any exported
  `Error` class with no case. The mapping (422) and its `codedCases()` entry moved into Task 2, with the server test in
  its run and commit; Task 7 no longer touches `SRV/errors.ts`.
- **`main.test.ts` with `BOOKS_AI_LOCAL=on`.** Confirmed: `start()` spawns with `...process.env`, so the child
  inherits `VITEST` and `apiFetch` throws while the provider is built. The case is dropped; `loadLocalModelSettings`
  is tested in core (Task 4); `main.test.ts` is run unchanged (R14, Task 7). Two findings said the same; both fixed.
- **`auditEach` hard-codes `entityId: AI_KEY`, and `auditCompanies` throws `AiSettingsError`.** Confirmed
  (`app-settings.ts:65-77`). `auditEach` gains an `entityId`; the audit row's `"ai.local"` is tested; no business is
  the existing `AiSettingsError("NO_BUSINESS")` (R5, Task 2).
- **A scan after a failed AI reading.** Confirmed (`failedReading`, `statement.ts:167-171`). Accepted and pinned:
  ruling R18, a Task 6 test, and a backlog line. `readOutcome` rethrows refusals (`statement.ts:189-196`), so the
  batch is unchanged. Two findings said the same.
- **Empty `?` or `#` in the address.** The saved address is built from its parts; both cases are pinned (R2, Task 2).
- **Client and hook names.** Confirmed: `client.ts` is a flat object and hooks use `useAiWrite`. Renamed to
  `localModelSettings` / `updateLocalModelSettings` and `useLocalModelSettings` / `useUpdateLocalModelSettings`
  (Task 8).
- **"Add Local API key".** Confirmed (`apiName`, `ProviderRow.tsx:35`; `KeyDialog.tsx:55`). Task 8 gives the local
  dialog its own title and pins it.
- **Line references.** `readPdfText` is `extract.ts:38` and `toLines` `:85`; fixed in the Architecture and Task 5.
- **A stray `models.local`.** Confirmed (`run.ts:111`; `models` keyed by every provider id). Enforced twice: the
  patch schema refuses it, and the adapter always runs on its own models (R5, Tasks 2, 4, 7).
- **Unbounded reads and untrusted model ids.** The body is read as a stream with a byte counter for chat completions
  and `/models`; ids are filtered to 1–200 characters, at most 500; `textModel`/`photoModel` get `.max(200)`
  (R5, R12, R15, Tasks 2–4).
- **`localhost` and `AggregateError`.** Added the `localhost` closed-port case and the `errors[]` walk (R12, Task 4).
- **The photo-receipt message with no photo model.** Confirmed (`inputRefusal` answers first). `inputRefusal` now
  points to the photo model for a `pdfText` provider without `image` (R7, Task 5).
- **Hosted guard only optional.** A guard test now runs on this branch (Task 4) and the rebase step is mandatory
  (R13, Task 11 Step 6).
- **Rebase lists.** Added `CORE/index.ts`, `UI/api/client.ts` (and `UI/api/types.ts`, the contract) to the OFX list,
  and the hosted design spec to the H2a list.
- **The sync's categorize step under the lock.** Recorded in R8, the owner's live check and the backlog.
- **R5's rationale.** Rephrased: the separate row keeps the `ai` schema small; a downgrade after choosing local resets
  AI choices to "nothing on", which is harmless and noted.

Rejected:
- **`STALE_READ_MS` at `receipts.ts:36`.** It is at `:35` (`const STALE_READ_MS = 5 * 60_000;`), as the plan says;
  the reference is kept.
