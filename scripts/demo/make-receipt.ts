// Writes the sample receipt (synthetic): node scripts/demo/make-receipt.ts docs/demo/samples/sample-receipt-bluebird.pdf
import { writeFile } from "node:fs/promises";
const { renderReceipt } = await import(new URL("../../packages/books-core/src/synth/receipts.ts", import.meta.url).pathname);
const r = { merchant: "Bluebird Office Supply", date: "2026-12-08", lineItems: [
  { label: "Ergonomic desk chair", amountCents: 38900n }, { label: "Printer paper, 5 reams", amountCents: 4499n } ], taxCents: 3464n, totalCents: 46863n };
await writeFile(process.argv[2], await renderReceipt(r, "pdf"));
