# Running the investor demo on another computer

This branch (`demo/investor`) puts five pieces of work together for showing them. They are **not merged into `main`**:

- bank files (`.qbo`, `.qfx`, `.ofx`);
- a local AI model through Ollama instead of a cloud AI subscription;
- files for QuickBooks (Desktop `.iif` and Online CSVs);
- AI categorizing after a file is added;
- a second look, **Classic**, for accounting firms: the original Mercury-style layout, with a flat sidebar, light
  dense tables and a Cash / Expenses / Revenue dashboard on Home. **Coach** stays the default for owners.

Everything in the demo is made up: the business is "Riverbend Studio (Demo)", and the sample bank files and receipt
come from a fictional bank and shop. No real books, no Mercury connection and no cloud AI are needed.

## Quick start (three commands)

On a Mac with git, open Terminal and run:

```sh
git clone -b demo/investor https://github.com/letsgomaslow/maslow-books.git
cd maslow-books
./scripts/demo/setup.sh
```

The repository is private: if git asks you to sign in, use your GitHub account (or run `gh auth login` first).

`setup.sh` does the one-time work and is safe to run again:

1. checks Node.js 24.2 or later, offering to install it with Homebrew if it's missing;
2. installs the packages and builds the app;
3. checks Ollama (offering to install it with Homebrew), starts it, and downloads a model sized to the computer's
   memory: `qwen2.5:3b` under 16 GB, `qwen2.5:7b` from 16 GB, `qwen2.5:14b` from 32 GB. To choose one yourself, run
   `./scripts/demo/setup.sh qwen2.5:14b`.

Then, every time:

```sh
./scripts/demo/start.sh
```

It starts the demo on <http://127.0.0.1:5191> with its own data folder (`~/maslow-demo-data`) and opens the browser.
Ctrl+C stops it. `./scripts/demo/start.sh 5195` uses another port; it refuses 5180, the real app's port. Then go to
step 4 below.

To start over with a fresh demo business, stop the demo and delete `~/maslow-demo-data`.

## Doing it by hand

Steps 1 to 3 are what the two scripts do.

## 1. Get the code

Needs Node.js 24.2 or later (the app was built on Node 26) and git.

```sh
git clone https://github.com/letsgomaslow/maslow-books.git
cd maslow-books
git checkout demo/investor
npm ci
npm run build
```

## 2. Install a local model

1. Install Ollama from <https://ollama.com/download> and start it (the app, or `ollama serve`).
2. Pull a model. On a laptop we used `qwen2.5:3b` (about 2 GB). A computer with more memory can run a larger one,
   which reads receipts and picks categories more reliably:

   ```sh
   ollama pull qwen2.5:14b
   ```

   Any model in the Ollama library that supports JSON output works; see <https://ollama.com/library>. As a rough guide,
   a model needs about its download size in free memory.

The app talks to Ollama at `http://127.0.0.1:11434` on the same computer. Nothing leaves the machine.

## 3. Start the demo

Use a separate data folder, never a real books folder, and any free port except 5180:

```sh
mkdir -p ~/maslow-demo-data
cd apps/books-local
NODE_ENV=production BOOKS_PORT=5191 BOOKS_DATA_DIR=$HOME/maslow-demo-data/books.db \
  BOOKS_SECRET_STORE=memory BOOKS_MERCURY_ENV_FILE=$HOME/maslow-demo-data/no-env BOOKS_MERCURY_SCHEDULER=off \
  BOOKS_AI_PROVIDERS=fake BOOKS_AI_LOCAL=on node server/main.ts
```

Open <http://127.0.0.1:5191>.

- `BOOKS_AI_LOCAL=on` turns on the "On this computer" AI provider.
- `BOOKS_AI_PROVIDERS=fake` registers no cloud AI.
- `BOOKS_SECRET_STORE=memory` and the empty `BOOKS_MERCURY_ENV_FILE` keep any Mercury token out.

## 4. Walk through it

1. **Make the demo business.** On the first screen, choose **Explore the demo business**.
2. **Pick the model.** Settings › Connections › AI providers, then under **On this computer**:
   1. Select **Use Ollama**, then **Save address**.
   2. Select **Check again**. The row should say **Connected**. If it doesn't, check that Ollama is running.
   3. Under **Model for text**, choose your model (for example `qwen2.5:14b`), then tick **Use**.
   4. Under **Which provider does what**, set **Default provider** to **Local model (Ollama or LM Studio)**.
3. **Add a bank file.** Money › Transactions › Add transactions (in Classic: **Import** in the sidebar). Choose
   **Bank account statement**, then **Everyday Checking**, and upload
   `docs/demo/samples/sample-bank-checking-dec-2026.qbo`. The review should say **Matches your statement**. Under
   **Check this file**, select **Acknowledge** (the file's account number ends in 1111, like Everyday Checking). Then
   select **Add 16 transactions**. The app then suggests categories ("Suggesting categories…"); they wait for your OK in
   Questions. Do the same for the card: **Credit card statement**, **Summit Rewards Card**, `sample-bank-card-dec-2026.qfx`.
   - The `.ofx` copies have the same rows. Uploading a second copy shows that each row is added only once.
4. **Approve the suggestions.** Questions shows them as "waiting for your OK". **Suggest categories** there runs the
   same step again for anything still uncategorized.
5. **Read a receipt.** Upload `docs/demo/samples/sample-receipt-bluebird.pdf` in Questions › Receipts. The local model
   reads it (Bluebird Office Supply, Dec 8, $468.63), and the app suggests the matching card charge.
6. **Make files for QuickBooks.** Money › For your accountant › Files for QuickBooks. Download the zip. It holds:
   - the Desktop `.iif` file;
   - Online journal-entry CSVs, one per month;
   - the chart of accounts;
   - a README for the accountant.
7. **Switch to Classic.** Settings › Look › Classic, or add `?style=classic` to any address (`?style=coach` switches
   back). The choice is kept in this browser. Things to check:
   - the sidebar lists every page in one flat list, with Reports and Taxes always open;
   - Home shows the dashboard (Cash, Expenses, Revenue) for the period chosen in the bar at the top;
   - Reports › **Files for QuickBooks** is the same download as in step 6;
   - the **Coach view** button at the bottom of the sidebar switches back.

## Rebuilding the samples

The sample files are generated and checked against the demo books, with no network:

```sh
node scripts/demo/make-samples.ts docs/demo/samples
node scripts/demo/make-receipt.ts docs/demo/samples/sample-receipt-bluebird.pdf
```

## Known limits

- **Classic** is only a different look over the same screens and data. Switching never changes the books.

- **Desktop account names** are cut at 31 characters, a QuickBooks Desktop limit; for example "Opening Balance
  Retained Earnin".
- **Opening balances** go out as ordinary journal entries.
- **Real QuickBooks import** hasn't been tried in an actual QuickBooks company yet. That is the accountant's check.
- **Small local models** are slower and less sure than large ones. Every AI choice waits for your OK.
