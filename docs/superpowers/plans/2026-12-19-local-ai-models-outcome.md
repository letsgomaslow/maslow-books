# Local models (Ollama, LM Studio): outcome

**Status:** built on `feature/local-ai-models`. **Not merged.** It waits for the owner's OK, after
`feature/hosted-h2a-identity` and the OFX import (merge order). Closed 2026-12-19 (Task 11): all checks green (counts
below). No real Ollama or LM Studio was called by any test or check; the live run on a real model is an optional
owner check, listed under Owner steps.
**Spec:** `docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md` §3
**Plan:** `docs/superpowers/plans/2026-12-19-local-ai-models.md`

The owner can run every AI task the app has (reading a statement, reading a receipt, suggesting categories) on a
model running on this Mac, through Ollama or LM Studio, instead of a Claude subscription or a cloud key. Files stay
on this computer.

## What shipped

| Task | What you get | Commits |
|---|---|---|
| 1. Room for a local provider | Provider id `local`, kind `"local"`, state "Not running", error code `SERVER_NOT_RUNNING`, capability `pdfText`. A refusal before sending is no longer recorded as a run. | `9a63e57` |
| 2. The address guard and settings | Addresses on this computer only (`localhost`, `127.0.0.1`, `[::1]`); the `ai.local` settings row, audited; `models.local` refused. | `c7010f6`, `8989a2c` |
| 3. A stand-in server | A mock Ollama / LM Studio for tests. No test calls a real one. | `6aa0572` |
| 4. The adapter: status, models, text | Chat completions with a JSON schema, plain `fetch`, no redirects, 4-minute limit, 2 MB answer limit, $0 cost; a guard that books-cloud never registers it. | `68f7430`, `f829ccd` |
| 5. Statements and receipts | PDFs read as text on this computer (scans refused before sending); receipt photos on the photo model. | `1722e0b` |
| 6. The import review | "Read with Local model" offered; a scan says why another provider is needed. | `d6c646d` |
| 7. Server | The provider registered, `GET`/`PUT /api/ai/local`, its optional key, settings loaded at start. | `4199b9c` |
| 8. Settings › AI providers | An "On this computer" group: Use Ollama, Use LM Studio or a typed address; Check again; a model for text and one for receipt photos; "Files stay on this computer"; local selectable for every task. | `6e94998` |
| 9. e2e | Set up a local model through Settings and read two receipts with it (mock server; e2e ports 5210–5218). | `3aa519a` |
| 10. Docs | README, project history, the hosted design's "never in books-cloud" line, this file. | `8948993` |
| Review fixes | Check again counts only a model list as running (R20); an empty list says to download a model; the real provider list and loading the settings at start are tested; every local-model test's fetch refuses Ollama's and LM Studio's own ports; the hosted guard forbids more names. | `d69935c`, `856853f`, `25fb06f`, `01dd8d3`, `b66221f` |
| 11. Close | Full checks and counts, notes from the build, the demo walkthrough, owner steps and rebase notes in this file. | `docs: outcome of the local-model provider` |

No migration was added (R1).

## Rulings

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
    `createLocalModelProvider`, `isLocalModelProvider`, `loadLocalModelSettings` or `kind: "local"`; after the
    whole-branch review, also `aiProvidersFromEnv` (books-local's list, which registers the local model) and
    `books-local/server/main` (whose start-up loads its settings). H2a's books-cloud uses none of them today. It
    passes vacuously on this branch (the folder isn't here) and starts checking the moment H2a lands. It reads source
    text only, so the behavioural test below is still needed.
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


Added during the build:

- **R19: The outcome doc lives with the plans.**
  - The plan put this file in `docs/superpowers/specs/`. Every other outcome doc in the repo, and the OFX plan's, is
    in `docs/superpowers/plans/`, so it is `docs/superpowers/plans/2026-12-19-local-ai-models-outcome.md`.
  - Cost if wrong: none; it is a file location.
- **R20: Check again counts only a model list as running** (whole-branch review; replaces R15's "any other failure
  gives `connected`").
  - Every run first asks `status({ probe: true })`. With R15 as written, a hung server, a wrong address (a 404) or
    another local service still read as "Running", and a run then waited out its 4-minute limit.
  - Now: a refused connection is "Not running"; a timeout is "Not running" with "Not answering…"; a 404, a redirect,
    a dropped connection, or an answer that isn't a model list is "Not running" with "No model server answers at this
    address…". A run is then refused at once (`SERVER_NOT_RUNNING`).
  - Still "Running" with "Couldn't list the models right now": a 5xx (the server is there and answers fast, so a run
    fails fast too) and a list over 2 MB.
  - An empty list is "Running" with no "Choose a model below."; Settings says "No models on this computer yet.
    Download one in Ollama or LM Studio (for example llama3.1), then Check again."
  - Cost if wrong: a server that answers `/models` with a 5xx but could run chat shows a problem line it doesn't need.

### Notes from the build (no ruling needed)

Each task's implementer reported these; none changes the plan's intent.

- **Task 3:** the mock records routes by their full path, `/v1` included (`mock.on("GET", "/v1/models", …)`), unlike
  the Mercury mock, which strips `/api/v1`. Routes and recorded requests last for the mock's life, so tests call
  `reset()` between cases.
- **Task 4:**
  - `loadLocalModelSettings` lives in `CORE/settings/local-model.ts` (the plan allowed it or `registry.ts`). The
    adapter keeps its own copy of the default settings, so the two files don't import each other at runtime.
  - Wording chosen: "Running", "Not running. Start Ollama or LM Studio, then Check again", "Ollama or LM Studio didn't
    accept the key", and "(Local model)" added to error messages.
  - Three planned tests could not fail as written (the mock only sees requests to its own port). The redirect test
    now redirects back to the mock, and "contacts nobody" uses a counting fetch that always fails.
  - Extra tests: the descriptor and capabilities, a new address forgetting the remembered models, an answer with no
    choices, and the 404 wording.
- **Task 5:** the receipt test checks "CORNER BISTRO" (the synthetic PDF prints it in capitals). Extra tests: a PDF
  that can't be opened, a file that is neither PDF nor image, and the adapter's own refusal of a photo with no photo
  model. The scan test proves no chat request is sent; the status probe's `GET /v1/models` still runs first (R9).
- **Task 6:** the tie-out test's second PDF is the `card` statement, because staging the same bytes twice returns the
  first batch.
- **Task 7:** `PUT /api/ai/local` answers the same body as `GET`; a save drops the last "Check again" result;
  `BOOKS_AI_LOCAL` is checked in real mode too; `/api/ai/local` is served even with no local provider registered
  (saving there is harmless). The optional `fetch` goes to the local provider only.
- **Task 8:** `UI/api/keys.ts` gained `"local"` in `queryKeys.ai` (a file outside the plan's list). The key controls
  are handed to the local row as a prop, so two files don't import each other. Help lists every glossary entry, so the
  new one appears there with no other change.
- **Task 9:** the receipt cards show totals in an input, so the test reads `getByLabel("Total")` and the "Read by
  Local model (Ollama or LM Studio)" line. The e2e copy also excludes `.git`. The worker count (4) is written into
  `E2E/fixtures.ts` as `WORKERS` to match `playwright.config.ts`; a worker count raised on the command line is not
  covered by the 5180 check.
- **Every task:** `packages/books-core/src/cli.ts` shows a mode-bit change (100644 to 100755) that was in the
  worktree before the build. It isn't ours (repo CLAUDE.md) and was never committed.

## Owner steps

None is needed to finish this branch. All of the following are optional, or wait for the merge order:

- **Merge OK** (after H2a and the OFX import land, and after the rebase steps below).
- **Optional live check on a real model** (spec §7; tests never call one). On the demo walkthrough below, or on a copy
  of the books:
  1. Install Ollama or LM Studio and pull a text model (`llama3.1` or `qwen2.5`) and, for receipt photos, one that
     reads images (`qwen2.5vl` or `gemma3`).
  2. In Settings › AI providers › On this computer: choose Ollama or LM Studio, click **Check again**, pick the
     models, turn **Use** on and choose it for each task.
  3. Run "Test a run", read one text-PDF statement with "Read with Local model", one receipt photo, one PDF receipt
     and one Sync categorize (note how long the categorize step took, R8).
  4. Per task, note the model, whether it worked, the time taken and any failure code (never the file, the answer or a
     figure). A photo model that doesn't follow the schema, or a context limit that cut a statement, becomes a ruling
     or a backlog line.
  - Already known from the orchestrator's live note (R17): Ollama with `qwen2.5:1.5b` and `:3b` follows the JSON
    schema on `/v1/chat/completions`, and picks categories well only when the prompt lists them, which the app's
    prompts do.

## How to walk through it on the demo business

No real books are used: the server starts on a new, empty data folder, and the demo business ("Riverbend Studio
(Demo)") is built offline from synthetic statements. Port **5191** (or the next free one in 5191+), never 5180.
`BOOKS_AI_PROVIDERS` stays **unset**, so the real local provider is registered; with no Ollama or LM Studio running it
contacts nothing until **Check again**.

1. Copy the branch (destination outside every worktree; never the reverse):

   ```sh
   rsync -a --delete --exclude .git --exclude .data --exclude .env --exclude '.env.*' \
     /Users/kesh/Documents/maslow-books-wt/local-ai/ "$HOME/local-ai-walkthrough-copy/"
   mkdir -p "$HOME/local-ai-walkthrough-data"
   ```

2. Start it, in one terminal, with the guard (note the PID to stop it later):

   ```sh
   cd "$HOME/local-ai-walkthrough-copy"
   export BOOKS_PORT=5191 \
     BOOKS_DATA_DIR="$HOME/local-ai-walkthrough-data/books.db" \
     BOOKS_FILES_DIR="$HOME/local-ai-walkthrough-data/files" \
     BOOKS_SECRET_STORE=memory BOOKS_MERCURY_SCHEDULER=off \
     BOOKS_MERCURY_ENV_FILE="$HOME/local-ai-walkthrough-data/no-env-file.env" \
     BOOKS_MERCURY_BASE_URL=http://127.0.0.1:9/api/v1
   unset BOOKS_AI_PROVIDERS BOOKS_AI_LOCAL
   [ "$BOOKS_PORT" = 5191 ] && [ "$BOOKS_DATA_DIR" != "${BOOKS_DATA_DIR#$HOME/local-ai-walkthrough-data/}" ] && [ "$BOOKS_FILES_DIR" != "${BOOKS_FILES_DIR#$HOME/local-ai-walkthrough-data/}" ] || { echo "refusing: point BOOKS_PORT, BOOKS_DATA_DIR and BOOKS_FILES_DIR at the walkthrough folder"; exit 1; }
   (test -d node_modules || npm ci) && npm start
   ```

3. Open `http://127.0.0.1:5191`. On **Welcome**, click **Explore the demo business**.
4. **Settings › AI providers.** Check:
   - an **On this computer** group with "Local model (Ollama or LM Studio)" and "Files stay on this computer";
   - **Use Ollama** fills `http://localhost:11434/v1`, **Use LM Studio** fills `http://localhost:1234/v1`;
   - typing `http://192.168.1.5:11434` is refused with a plain message (addresses on this computer only, R2);
   - **Check again** with nothing running shows **Not running** and how to start it (R9, R20);
   - **Use** stays off until a text model is chosen; the help text suggests `llama3.1` or `qwen2.5` for text and
     `qwen2.5vl` or `gemma3` for receipt photos, and says a local run can take a few minutes;
   - the local model is offered for each task (statements, receipts, suggesting categories).
5. With Ollama or LM Studio running (optional, the owner's live check above): Check again lists its models; choose
   them, turn Use on, and read a receipt or a demo statement with it. Usage shows the runs at $0.00.
6. Stop the server by its PID, then delete `$HOME/local-ai-walkthrough-copy` and `$HOME/local-ai-walkthrough-data`.

## Rebase notes (merge order: H2a, then the OFX import, then this branch)

Agents never push or merge; each merge needs the owner's OK. Copy this list into the PR body if one is opened.

- **After H2a lands**, expect conflicts in:
  - `CORE/ai/run.ts`: keep H2a's `assertWritableCompany` in `testProviderRun`; this branch's edits are
    `STATE_CODES`, `inputRefusal` and `runOnProvider`.
  - `CORE/settings/app-settings.ts`: H2a locks the `ai` row in `updateAiSettings`. Give `updateLocalModelSettings`
    the same lock on the `ai.local` row, with a test in H2a's `write-lock.test.ts` style.
  - `SRV/app.ts`, `SRV/errors.ts`, `SRV/routes/ai.ts`, `SRV/main.ts`: keep H2a's shape and re-add the local
    registration, the 422 mapping, `SERVER_NOT_RUNNING` in `AI_REFUSALS`, the `/local` routes and the one
    `loadLocalModelSettings` call. Also `SRV-T/ai.test.ts`, `SRV-T/errors.test.ts`, `SRV-T/helpers.ts`.
  - `CORE-T/receipts.test.ts`: the two local-receipt tests must pass on H2a's rewritten `receipts.ts`.
  - `E2E/fixtures.ts` if H2a changed it (this branch made its ports configurable).
  - `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md`: keep both sides.
  - **books-cloud (mandatory, R13):** re-run `CORE-T/ai-local-hosted.test.ts` and confirm it now scans real files
    under `apps/books-cloud` (at least one). If books-cloud builds an AI registry by then, add a books-cloud test that
    it holds no provider of kind `"local"`. Record the result here.
- **After the OFX import lands**, expect conflicts in `CORE/import/review.ts` (next to `aiOfferFor`),
  `CORE/index.ts` and `UI/api/client.ts` (both append; keep both), `UI/api/types.ts` and the API contract if OFX
  touched them, and `UI/help/glossary.ts`, `README.md`, `docs/project-history.md` (keep both sides' appended entries,
  OFX's first). `CORE/import/ai/statement.ts` is not edited here and should apply cleanly. This branch doesn't edit
  the shared plain-words guard files.
- **Whichever lands last re-takes the count baselines from `main`** before writing counts into this file, the project
  history and CLAUDE.md.

## Backlog

- Reading scanned PDFs locally (OCR, or a vision model on page images).
- Detecting a photo model from Ollama's `/api/show` or LM Studio's `/api/v0/models`, instead of asking.
- A per-model context-length setting.
- Streaming progress for long local runs.
- An address on another computer on the owner's network (refused by R2), if the owner ever asks.
- Keep a batch's original `imageOnly` when an AI reading fails, so the review says why before offering the local
  model (R18).
- Move the sync's AI categorize step out of the sync's single-flight lock if slow local runs hold it too long (R8).
- Note for owners: going back to a build from before this branch after choosing the local model resets the AI
  choices to "nothing on" (R5).

## Test counts

Taken 2026-12-19 on `feature/local-ai-models` (head `b66221f` plus this doc), against the plan's baseline on `main`
(core 1400 +2 skipped, ui 1101, local 431, e2e 127). Re-take both after the rebases.

| After | core | ui | local | e2e |
|---|---|---|---|---|
| Local models | 1514 (+2 skipped) | 1116 | 445 | 128 |

- `npm test`: core 1514 passed, 2 skipped (106 files, 1 skipped); ui 1116 (69 files); local 445 (32 files). All green.
- `npm run test:pg -w @maslow/books-core` (node-postgres over in-memory PGlite, no server needed): 1514 passed,
  2 skipped.
- `npm run typecheck`: clean. `npx biome check packages apps scripts biome.json package.json`: 762 files, clean.
- e2e, run from an rsync copy with `BOOKS_E2E_BASE_PORT=5210 BOOKS_E2E_SHARED_BASE_PORT=5215`: 128 passed (2.4 min),
  127 before plus `local-ai.spec.ts`. The copy was deleted afterwards.
- `git status --porcelain packages/books-core/drizzle` prints nothing (no migration, R1). `git grep` for `11434` and
  `:1234` finds them only in `CORE/ai/local-address.ts`, tests, e2e and docs.
