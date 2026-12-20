import { expect, test } from "./fixtures.ts";
import { createBooks, openAiSettings, postImport, uploadStatement, useTestProvider } from "./setup.ts";
import { CHECKING_NAME, statementFiles, writeFakeAnswers } from "./synth-files.ts";

// The only AI provider in e2e is the fake ("Test provider"), answering from files in the test's temp dir.
test.use({ seedWith: "empty" });

test("4. a scanned statement is read with the test provider, ties out, posts, and the run shows in usage", async ({
  page,
  app,
}) => {
  const files = await statementFiles();
  const { checking, card, scanned } = files.truth;
  await createBooks(page.request, { checkingCents: checking.beginningCents, cardCents: card.beginningCents });
  await writeFakeAnswers(app.aiDir, [{ file: files.scannedPdf, statement: scanned }]);
  await page.goto("/");
  const ai = await openAiSettings(page);
  await useTestProvider(ai);
  // The usage table sits behind a collapsed "Usage details".
  await ai.getByText("Usage details").click();
  await expect(ai.getByText("No AI runs in the last 30 days.")).toBeVisible();

  await uploadStatement(page, "bank", CHECKING_NAME, files.scannedPdf);
  const problem = page.getByRole("region", { name: "Can't read it" });
  await expect(problem).toContainText("This PDF looks like a scan: it has no text this computer can read.");
  await problem.getByRole("button", { name: "Read with Test provider" }).click();
  await expect(page.getByRole("region", { name: "Matches your statement" })).toContainText("✓ Matches your statement");
  await postImport(page, scanned.rows.length);
  // Adding the file runs "Categorize for you", a second AI run; wait for it to finish.
  await expect(page.getByText("Suggesting categories…")).toHaveCount(0);

  const aiAgain = await openAiSettings(page);
  await aiAgain.getByText("Usage details").click();
  const usage = aiAgain.getByRole("table", { name: "AI usage, last 30 days" });
  const row = usage.getByRole("row").filter({ hasText: "Test provider" });
  // Provider, Runs, Failures, …: reading the scan, then categorizing after adding it. The test provider has no
  // category answers written for this file, so that second run counts as a failure (the rows simply stay waiting).
  await expect(row.getByRole("cell").nth(0)).toHaveText("2");
  await expect(row.getByRole("cell").nth(1)).toHaveText("1");
});
