# Local AI models and QuickBooks files: gap analysis and draft design

Status: **DIRECTION CHOSEN 2026-12-19.** Written 2026-12-19 on branch `docs/local-ai-and-quickbooks`. No code yet.

**Owner decision (2026-12-19):** "Both, import first". Build all three, in the order of section 8. The bank-file
import (section 4) is planned first, in `docs/superpowers/plans/2026-12-19-bank-file-import-ofx.md`.

**Defaults taken for the other questions** (reversible; the owner can change them before each plan):

- Q2, QuickBooks Online or Desktop: **build both files** (IIF and the journal-entry CSV), about one task more.
  Revisit when the accountant answers.
- Q3, Ollama or LM Studio: **support both** through the two address presets. The models are the owner's choice in
  Settings; the live check (section 7) uses whatever the owner has installed.
- Q4, order: **open; the owner answers before the build starts.** Build now, alongside the hosted work. The import
  can't keep off H2a's files (`createBatch`, `schema.ts`, `imports.ts` and others), so the owner picks which branch
  merges first and the other rebases. See the plan's "Owner questions", Q4. The plan cuts `feature/ofx-import`
  from `docs/local-ai-and-quickbooks`, so the spec and plan travel with it.

## 1. What the owner asked

1. Run AI on local models through **Ollama** or **LM Studio**, so the local app works without a cloud AI account.
2. Bank imports beyond CSV. An accountant the owner spoke with is used to the **file a bank gives you for
   QuickBooks**, and to files he can import **into QuickBooks** himself.
3. Both must keep working in the **local** app while the hosted work (H1–H5) goes on.

## 2. Where things stand today (checked in the code on `main`, 161ddb6)

### AI providers

- Six real providers plus a fake one (`packages/books-core/src/ai/types.ts`, `PROVIDER_IDS`):
  - subscription CLIs: Claude Code, Codex, Gemini CLI (`ai/cli/`);
  - API keys: Anthropic, OpenAI, Gemini (`ai/api/`).
- AI tasks: `statement` (read a PDF statement), `receipt` (read a receipt PDF or image), `categorySuggestion` (text
  only).
- The OpenAI adapter (`ai/api/openai.ts`) uses the **Responses API** and pins its host to `api.openai.com` on purpose
  (final review B I1), so it can't simply be pointed at a local server.
- **There is no local-model provider.** Nothing mentions Ollama or LM Studio.
- Provider ids are plain text in the database (`ai_runs.provider_id`, the AI settings JSON), with no check
  constraint, so a new id should need **no migration**.

### Bank file imports

- The import route accepts only **PDF and CSV** (`apps/books-local/server/routes/imports.ts:57-58`).
  - PDF: local text extraction (`import/pdf/`), with AI as the fallback for statements it can't read.
  - CSV: header detection and saved layouts per bank (`import/csv/`).
- Mercury comes in through the live sync and the Mercury export.
- **OFX / QFX / QBO import is missing.** It has been deferred twice:
  - the local design (2026-11-21) listed CSV/OFX/QFX;
  - the Plan 3 spec (§9.3) deferred OFX/QFX;
  - the hosted design puts "a new OFX/QFX importer" in **H5**.

### Exports for an accountant

- **CPA package** (`routes/cpa-package.ts`): one zip per tax year with the reports, tax summary, ledger, 1099
  contractors, corrections and receipts.
- XLSX and CSV downloads on the report screens and Transactions.
- **Nothing is in a format QuickBooks imports.** The accountant would have to retype or re-categorize everything.

### The hosted work

- H1 (Postgres) is merged. H2a (Clerk sign-in, businesses, roles) is being built on `feature/hosted-h2a-identity` and
  is waiting on the owner's Clerk steps (Task 7).
- H4 is "Mercury + bring-your-own AI key"; H5 is "OFX, backups, legal".
- `books-core` is shared by the local and hosted apps, so anything built there serves both.

## 3. Gap 1: local models (Ollama, LM Studio)

Corrected by the plan `2026-12-19-local-ai-models.md`, rulings R4, R7, R8 and R10; the plan wins where they differ.

### Facts this rests on

- Both serve an **OpenAI-style chat API** on this computer:
  - Ollama at `http://localhost:11434/v1`;
  - LM Studio at `http://localhost:1234/v1`.
- Both take a JSON schema through `/v1/chat/completions` with `response_format: { type: "json_schema", … }`.
  - LM Studio returns the answer as a string in `choices[0].message.content`, so it must be parsed and checked.
  - How well a schema is followed **depends on the model**. Small models may fail it.
- Both can read **images** with a vision model. **Neither reads PDF files.**
- Nobody documents **image plus JSON schema in one request** working together. Treat it as unproven until the owner's
  own check (section 7).

### Proposed design

1. **One new provider, `local`, labelled "Local model (Ollama or LM Studio)".**
   - New file `ai/api/local-openai.ts`, using **chat completions**, not the Responses API.
   - The owner sets the **server address** and picks a **model** in Settings › AI.
     - Two presets fill the address: Ollama (11434) and LM Studio (1234).
     - The model list comes from `/v1/models`.
   - No key by default. An optional key field covers LM Studio with authentication turned on.
   - Data note: **"Files stay on this computer."** That is a real selling point and Settings should say it.
   - Cost: none. `prices.ts` records $0 and `reportsCost: false`.
2. **Only loopback addresses.** The address must be `localhost`, `127.0.0.1` or `[::1]`. Anything else is refused,
   so the setting can't be used to send the owner's files to another machine by mistake.
3. **A "server not running" state.** `ProviderState` gains `serverNotRunning` ("Start Ollama or LM Studio, then Check
   again"), and the descriptor's `vendor` union gains `"Local"`.
4. **What each task does with a local model:**
   - `categorySuggestion` (text only): works as is.
   - `statement` (PDF): send the **text the local PDF reader already pulled out** (`readPdfText` / `toLines` in
     `import/pdf/extract.ts`) in the prompt, rather than the file. This works with any text model and needs no
     vision model.
   - `receipt`: an **image** receipt goes to a vision model when the chosen model has vision. A **PDF** receipt uses
     its text, as for statements. A scanned PDF with no text can't be read locally in this version; the app says so
     and offers another provider.
   - Capabilities: `pdf: false`; `image` set from the chosen model; a new internal flag says "takes extracted PDF
     text instead".
5. **Generous time limits.** Local models are slow on big statements. The run timeout is longer than the cloud's 120 s
   (proposed: 5 minutes, shown as "This can take a few minutes on a local model").
6. **Hosted app: off.** A server on Vercel can't reach the owner's `localhost`, and a user-set address on a server is
   a request-forgery hole. `books-cloud` never registers the `local` provider, and the hosted design (H4) should say
   so.

### Tests

- Unit and route tests use the **mock server** in `test/support/mock-server.ts`, playing Ollama and LM Studio
  answers: a good answer, broken JSON, a schema mismatch, a refused connection, a slow answer, and a model list.
- The `apiFetch` guard stays: a test can't reach a real server.
- A real run against the owner's Ollama or LM Studio is an **owner step** (section 7), never part of the suite.

### Size

About 6–8 tasks: adapter, settings and status, statement-text path, receipt path, Settings UI, the hosted refusal,
docs. No migration expected (to be confirmed in the plan).

## 4. Gap 2: importing the bank's QuickBooks file (`.qbo`, `.qfx`, `.ofx`)

Corrected by the plan `2026-12-19-bank-file-import-ofx.md`, rulings R4, R5, R8, R10 and R17; the plan wins where they
differ.

### Facts this rests on

- **`.qbo` (QuickBooks Web Connect), `.qfx` (Quicken) and `.ofx` are one format: OFX.** It is either OFX 1.x (SGML,
  tags often left unclosed) or OFX 2.x (XML). The Intuit versions add an `INTU.BID` bank id.
- Most US banks, Mercury included, offer a QuickBooks download. Intuit itself tells QuickBooks Online users to pick
  the QBO file when the bank offers one, and to use CSV only as a fallback.
- Each transaction has a bank id (`FITID`), a date, an amount, a name and memo, and often a check number. The file
  also carries the account type and the **ending balance with its date** (`LEDGERBAL`).

### Proposed design

1. **One parser for all three extensions**, in `packages/books-core/src/import/ofx/`:
   - sniff: a file starting with `OFXHEADER:` (1.x) or `<?xml … <?OFX` (2.x);
   - read: the bank and card statement blocks (`STMTRS`, `CCSTMTRS`), several accounts in one file, and the dates
     with and without times and time zones;
   - map each row to `NormalizedRow`:
     - `FITID` becomes `bankRef`, which makes re-imports safe (dedupe);
     - the name and memo become the description;
     - `CHECKNUM` is kept;
   - map `LEDGERBAL` to `StatementBalances.endingCents` with `source: "file"`, so reconciliation gets the bank's own
     ending balance for free;
   - signs: OFX amounts are already money in (+) or out (−) for the account. A card file is turned into the app's
     card convention.
2. **Wiring:**
   - `ImportFormat` gains `"ofx"`, and `Extractor` gains `"ofx"` (`import/types.ts`);
   - the upload sniff accepts it (`routes/imports.ts`);
   - the import chooser lists "Bank's QuickBooks or Quicken file (.qbo, .qfx, .ofx)".
3. **Account matching:** the file names the account by its last digits (`ACCTID`). The importer suggests the matching
   account; the owner confirms it the first time, and the choice is remembered, like a saved CSV layout.
4. **Build it once, in `books-core`, now.** The local app gets it at once, and the hosted H5 points at it instead of
   building its own.

### Tests

- Fixture files, all made up: 1.x SGML, 2.x XML, a card file, a two-account file, a file with a byte-order mark, one
  with Windows line endings, and a bad file. Re-importing the same file must add nothing.
- An e2e test uploads a `.qbo` through the import screen.

### Size

About 5–6 tasks. Likely no migration: the format is stored as text. To be confirmed in the plan.

## 5. Gap 3: a file the accountant can import into QuickBooks

Planned in `docs/superpowers/plans/2026-12-19-quickbooks-export.md`. Its rulings R4–R7 add the account-name, type and
journal-number rules this section leaves open; the plan wins where they differ.

The accountant's books and the owner's books must agree. A file of **raw bank rows** would make him categorize
everything again. The useful file carries **the categories already done in Maslow Books**, as **journal entries**.
Which file depends on the QuickBooks he uses:

| Accountant uses | File | What it holds | Limits to plan for |
| --- | --- | --- | --- |
| **QuickBooks Desktop** | **IIF** (tab-separated text) | Journal entries (`TRNS`/`SPL`/`ENDTRNS`), plus `!ACCNT` rows so missing accounts are created | Intuit's own import kit; transactions are not linked to bank feeds |
| **QuickBooks Online** | **Journal entry CSV** (Settings › Import data › Journal entries) | Journal no., date, account name, description, debits, credits | Under 1,000 rows per file (split by month); accounts must exist first (offer a chart-of-accounts CSV too); sub-accounts written `Parent:Child`; columns vary by region, so match Intuit's US sample |

### Proposed design

- New core module `packages/books-core/src/export/quickbooks/`:
  - `iif.ts`: journal entries plus the account list;
  - `qbo-journal-csv.ts`: journal entries split into files under 1,000 rows, plus a chart-of-accounts CSV;
  - one entry per posted transaction, balanced, with the app's account names, using the accounting names (not the
    plain-word labels) since the accountant reads them;
  - a date range, by default the tax year.
- Where the owner finds it: **Money › For your accountant**, "Files for QuickBooks", and inside the **CPA package**
  zip as a `quickbooks/` folder.
- Tax IDs stay masked, as in the CPA package.

### Not proposed: a `.qbo` file made by Maslow Books

QuickBooks checks `INTU.BID` against a list of real banks. A made-up file has to borrow a real bank's id, which is
fragile and pretends to be that bank. It would also carry no categories. Not recommended.

### Tests

- Golden-file tests for both formats from the demo business ("Riverbend Studio (Demo)"): every entry balances, and the
  totals by account equal the trial balance for the same dates.
- An owner step: the accountant imports one month into a **test** QuickBooks company and reports what broke.

### Size

About 5–7 tasks; no migration.

## 6. Questions for the owner

1. **Which way does the accountant's file go?**
   - (a) He wants Maslow Books to **take in** the bank's QuickBooks download (section 4);
   - (b) he wants Maslow Books to **give him** a file for his QuickBooks (section 5);
   - (c) both.
   The recommendation is **(c), with (a) first**: it is smaller, it closes the import gap the owner named, and Mercury
   offers the file today.
2. **QuickBooks Online or Desktop?** This decides IIF or the journal-entry CSV. Building both costs about one task
   more.
3. **Local models: which app does the owner use, and which models?** For example `llama3.1` or `qwen2.5` for text and
   `qwen2.5vl` or `gemma3` for receipts. This sets the defaults and the owner's live check.
4. **Order against the hosted work.** Proposed: build these on their own branches from `main` while H2a waits on the
   Clerk steps. Both are mostly in `books-core` and `books-local` and avoid H2a's files (`books-cloud`, the
   tenancy code). The cost is a rebase of whichever lands second.

## 7. Owner steps (need consent; not run by agents)

- A live run of each AI task on the owner's own Ollama or LM Studio, on a **copy** of the books, including whether a
  vision model follows the schema with an image.
- Download a real `.qbo` from Mercury and import it into a **copy** of the books; compare with the same month from the
  sync.
- The accountant imports the export into a test QuickBooks company.

## 8. Proposed order

1. **OFX / QFX / QBO import** (section 4): the smallest, and it closes the gap the owner named.
2. **Local models** (section 3).
3. **QuickBooks export** (section 5), once question 2 is answered.

Each follows the project's process: this spec approved, then a plan, then a subagent-driven build with a review per
task, then an outcome doc and the owner's walkthrough on a copy.

## Sources

- Ollama: [OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility),
  [structured outputs](https://docs.ollama.com/capabilities/structured-outputs).
- LM Studio: [structured output](https://lmstudio.ai/docs/developer/openai-compat/structured-output).
- QuickBooks Online: [manually upload bank transactions](https://quickbooks.intuit.com/learn-support/en-us/banking/manually-upload-transactions-into-quickbooks-online/00/262542),
  [import journal entries](https://quickbooks.intuit.com/learn-support/en-us/help-article/import-export-data-files/import-journal-entries-quickbooks-online/L4tQBwbs7_US_en_US).
- QuickBooks Desktop: [IIF overview and import kit](https://quickbooks.intuit.com/learn-support/en-us/help-articles/iif-overview-import-kit-sample-files-and-headers/00/262115).
