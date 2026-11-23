# Plan 3 accuracy report

Measured 2026-11-23 on branch `feature/plan-3-onboarding-import`, against the synthetic generators (`packages/books-core/src/synth/`), with the production readers. No real data, no AI provider and no network were involved.

**Result:** the plan's "Done when" accuracy targets are met.

| Target (Plan 3, Done when) | Measured | Met |
|---|---|---|
| CSV canonical layouts: 100% tie out | 210/210 tie out and match the truth (7 layouts × 30 statements); 0 wrong rows tied out | Yes |
| PDF noisy variants: ≥ 98% tie out and match the truth | 200/200 (100.0%) | Yes |
| PDF: 0 wrong rows tied out | 0 | Yes |
| Scans detected 100% | 30/30 (100.0%); 0 of 200 text PDFs taken for a scan | Yes |

## How to reproduce

```sh
npm run accuracy -w @maslow/books-core               # the whole report (scripts/accuracy-report.ts); exits 1 on a miss
npm test -w packages/books-core -- pdf-accuracy      # prints "PDF accuracy: 200/200"
npm test -w packages/books-core -- csv-fixtures      # the 7 canonical CSV layouts, one statement each
```

## CSV

Each layout renders 30 statements (seeds 1–30; a card statement for `card-positive`, days ≤ 12 for `ambiguous-ddmm`). The file is read along the CSV extractor's path for a file no saved profile covers: a confident guess reads it, otherwise the review's mapping step asks the owner first and the owner answers as the statement prints it. `card-positive` has no balance column, so the owner types the statement's balances, as the review asks.

| CSV layout | Ties out and matches the truth | Asked the owner first | Wrong rows tied out |
|---|---|---|---|
| `chase-like` | 30/30 | 0 | 0 |
| `debit-credit` | 30/30 | 0 | 0 |
| `card-positive` | 30/30 | 3 | 0 |
| `preamble` | 30/30 | 0 | 0 |
| `windows-1252` | 30/30 | 0 | 0 |
| `ddmm` | 30/30 | 0 | 0 |
| `ambiguous-ddmm` | 30/30 | 30 | 0 |

**Total: 210/210 (100.0%).**

The questions were asked by design:
- `ambiguous-ddmm`: every date reads both as month/day and as day/month, so the owner chooses.
- `card-positive`, seeds 16, 17 and 28: more than 20% of the non-payment rows are refunds, which print with the payment's sign. The sign detector calls the pattern mixed and asks the owner to confirm the sign, rather than guess.

None of these files was read on a guess. With the owner's answer, every one ties out.

## PDF

The 200 noisy variants are `noisyVariants(42, 200)`, the set the `pdf-accuracy` test uses. They randomize the four text layouts (Ledgerline, Harbor Point, Summit, and Prairie with both negative styles) as follows:
- month lengths;
- 5–120 rows;
- description lengths and wrapping;
- page breaks at random rows;
- ±2 pt jitter.

Each variant is read by the local extractor (`localPdfExtractor`, pdf.js). A variant passes only when it both ties out and its rows equal the generator's truth.

- PDF accuracy: **200/200 (100.0%)**.
- Wrong rows tied out: **0**.
- Text PDFs taken for a scan: **0**.

## Scans

Thirty checking statements (seeds 1–30) were rendered in layout 5: a raster image with no text layer. Each was read by the local extractor.

- Detected as `imageOnly`: **30/30**.

In the app, such a file shows "This PDF looks like a scan: it has no text this computer can read." It then offers **Read with** the provider that is on. The scanned-statement e2e (spec 4) covers that path end to end with the fake provider.
