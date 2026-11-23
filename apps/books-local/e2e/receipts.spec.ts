import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { openAiSettings, useTestProvider } from "./setup.ts";
import { receiptFile, receiptFor, writeFakeAnswers } from "./synth-files.ts";

// The mini fixture's working books (default seed): E6 "Placeholder Software" −20.00 on Jan 15, 2026 (card) and
// E8 "Unknown Merchant" −7.50 on Feb 10, 2026 (checking) are the purchases the two generated receipts are for.
const PHOTO = receiptFor("Placeholder Software", "2026-01-15", 2_000n);
/** A kiosk's own name, two days before the bank line: a possible match, never a clear one. */
const KIOSK = receiptFor("Corner Kiosk", "2026-02-08", 750n);

/** The receipt's card in the inbox, by its merchant (the card's heading). */
const card = (page: Page, merchant: string): Locator => page.getByRole("article", { name: merchant });

/** Opens the entry a receipt is attached to (its "Attached to" link), and returns its Receipts section. */
async function entryReceipts(page: Page, merchant: string, description: string): Promise<Locator> {
  await page.getByRole("tab", { name: /^Matched/ }).click();
  await card(page, merchant)
    .getByRole("link", { name: new RegExp(`^${description}`) })
    .click();
  const panel = page.getByRole("dialog", { name: new RegExp(description) });
  await expect(panel).toBeVisible();
  return panel.getByRole("region", { name: "Receipts" });
}

test("5. receipts: a photo matches on its own, a PDF is attached from its candidates, and both show on entries", async ({
  page,
  app,
}) => {
  const photo = await receiptFile(PHOTO, "png", "placeholder-software.png");
  const pdf = await receiptFile(KIOSK, "pdf", "corner-kiosk.pdf");
  await writeFakeAnswers(app.aiDir, [
    { file: photo, receipt: PHOTO },
    { file: pdf, receipt: KIOSK },
  ]);
  await page.goto("/");
  await useTestProvider(await openAiSettings(page));

  await page
    .getByRole("navigation", { name: "Books" })
    .getByRole("link", { name: /^Receipts/ })
    .click();
  await page.getByRole("button", { name: "Upload receipts" }).click();
  await page.getByLabel("Choose receipts (PNG, JPEG, WebP, GIF or PDF)").setInputFiles([photo, pdf]);
  const uploads = page.getByRole("list", { name: "Uploads" });
  await expect(uploads.getByRole("listitem").filter({ hasText: photo.name })).toContainText(
    "Matched to Placeholder Software · Jan 15 · 20.00",
  );
  await expect(uploads.getByRole("listitem").filter({ hasText: pdf.name })).toContainText("Needs a match");

  await page.getByRole("link", { name: "Receipts inbox" }).click();
  const kiosk = card(page, "Corner Kiosk");
  const candidates = kiosk.getByRole("list", { name: "Possible matches" });
  await candidates.getByRole("button", { name: /^Attach to .*Unknown Merchant · Feb 10 · 7\.50$/ }).click();
  await expect(kiosk).toHaveCount(0);

  const photoEntry = await entryReceipts(page, "Placeholder Software", "Placeholder Software");
  await expect(photoEntry.getByText(photo.name)).toBeVisible();
  await page.goBack();
  const kioskEntry = await entryReceipts(page, "Corner Kiosk", "Unknown Merchant");
  await expect(kioskEntry.getByText(pdf.name)).toBeVisible();
});
