import type { Locator, Page } from "@playwright/test";
import { receiptJson } from "../../../packages/books-core/src/synth/variants.ts";
import {
  chatAnswer,
  modelList,
  type OpenAiStyleMock,
  type OpenAiStyleRequest,
} from "../../../packages/books-core/test/support/mock-server.ts";
import { expect, test } from "./fixtures.ts";
import { openAiSettings, openQuestion } from "./setup.ts";
import { receiptFile, receiptFor } from "./synth-files.ts";

// The same two receipts as receipts.spec.ts: the mini fixture's E6 "Placeholder Software" −20.00 on Jan 15, 2026
// (a photo) and a kiosk two days before E8 "Unknown Merchant" −7.50 (a PDF).
const PHOTO = receiptFor("Placeholder Software", "2026-01-15", 2_000n);
const KIOSK = receiptFor("Corner Kiosk", "2026-02-08", 750n);

const LOCAL = "Local model (Ollama or LM Studio)";
const TEXT_MODEL = "llama3.1:8b";
const PHOTO_MODEL = "qwen2.5vl:7b";

test.use({ localAi: true });

/** A chat request's body, as the mock recorded it. */
interface ChatBody {
  model: string;
  messages: { content: string | { type: string; text?: string }[] }[];
}

const chatBody = (r: OpenAiStyleRequest): ChatBody => JSON.parse(r.body) as ChatBody;
const parts = (b: ChatBody) =>
  b.messages.flatMap((m) => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content));
const imageCount = (b: ChatBody): number => parts(b).filter((p) => p.type === "image_url").length;
const textOf = (b: ChatBody): string =>
  parts(b)
    .map((p) => p.text ?? "")
    .join("\n");

/** The mock Ollama: two models, and each receipt's reading, told apart by whether the request carries a photo. */
function serveModels(mock: OpenAiStyleMock): void {
  mock.on("GET", "/v1/models", { body: modelList([TEXT_MODEL, PHOTO_MODEL]) });
  mock.on("POST", "/v1/chat/completions", (req) => {
    const receipt = req.body.includes("image_url") ? PHOTO : KIOSK;
    return { body: chatAnswer(JSON.stringify(receiptJson(receipt))) };
  });
}

/** The local row: type the mock's address, check it, choose both models, turn it on and make it the default. */
async function setUpLocalModel(section: Locator, address: string): Promise<void> {
  const row = section.getByRole("group", { name: LOCAL });
  await expect(row).toContainText("Files stay on this computer");
  // Typed, never a preset: a preset points at a real Ollama or LM Studio port (Review Focus 2).
  await row.getByLabel("Address").fill(address);
  await row.getByRole("button", { name: "Save address" }).click();
  await expect(row.getByLabel("Address")).toHaveValue(address);
  await row.getByRole("button", { name: "Check again" }).click();
  await expect(row).toContainText("Connected");
  await row.getByLabel("Model for text").selectOption(TEXT_MODEL);
  await expect(row.getByLabel("Model for text")).toHaveValue(TEXT_MODEL);
  await row.getByLabel("Model for receipt photos (optional)").selectOption(PHOTO_MODEL);
  await expect(row.getByLabel("Model for receipt photos (optional)")).toHaveValue(PHOTO_MODEL);
  const toggle = row.getByRole("switch", { name: `Use ${LOCAL}` });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await section.getByLabel("Default provider").selectOption({ label: LOCAL });
  await expect(section.getByLabel("Default provider")).toHaveValue("local");
}

/** The receipt's card in the inbox (a heading of its merchant), read by the local model, with its total. */
async function expectCard(page: Page, merchant: string, total: string): Promise<void> {
  const card = page.getByRole("article", { name: merchant });
  await expect(card).toContainText(`Read by ${LOCAL}`);
  await expect(card.getByLabel("Total")).toHaveValue(total);
}

test("6. a local model reads a receipt photo and a PDF receipt; files stay on this computer", async ({
  page,
  localAiMock,
}) => {
  if (!localAiMock) throw new Error("the local model's mock didn't start");
  serveModels(localAiMock);
  const photo = await receiptFile(PHOTO, "png", "placeholder-software.png");
  const pdf = await receiptFile(KIOSK, "pdf", "corner-kiosk.pdf");
  await page.goto("/");
  await setUpLocalModel(await openAiSettings(page), localAiMock.baseUrl);

  await openQuestion(page, "Receipts to match");
  await page.getByRole("button", { name: "Upload receipts" }).click();
  await page.getByLabel("Choose receipts (PNG, JPEG, WebP, GIF or PDF)").setInputFiles([photo, pdf]);
  const uploads = page.getByRole("list", { name: "Uploads" });
  await expect(uploads.getByRole("listitem").filter({ hasText: photo.name })).toContainText(
    "Matched to Placeholder Software · Jan 15 · 20.00",
  );
  await expect(uploads.getByRole("listitem").filter({ hasText: pdf.name })).toContainText("Needs a match");
  await page.getByRole("link", { name: "Receipts inbox" }).click();
  await expectCard(page, "Corner Kiosk", "7.50");
  await page.getByRole("tab", { name: /^Matched/ }).click();
  await expectCard(page, "Placeholder Software", "20.00");

  // Exactly two runs, each on its own model: the photo as an image, the PDF as its text read on this computer.
  const chats = localAiMock.requests.filter((r) => r.method === "POST" && r.path === "/v1/chat/completions");
  expect(chats).toHaveLength(2);
  const bodies = chats.map(chatBody);
  const photoRun = bodies.find((b) => imageCount(b) > 0);
  const pdfRun = bodies.find((b) => imageCount(b) === 0);
  expect(photoRun?.model).toBe(PHOTO_MODEL);
  expect(photoRun && imageCount(photoRun)).toBe(1);
  expect(pdfRun?.model).toBe(TEXT_MODEL);
  expect(pdfRun && textOf(pdfRun)).toContain("The file is not attached");

  // Usage: the local model's two runs, at no cost.
  const section = await openAiSettings(page);
  await section.getByText("Usage details").click();
  const usage = section.getByRole("table", { name: "AI usage, last 30 days" });
  const localUsage = usage.getByRole("row", { name: new RegExp(`^${LOCAL.replace(/[()]/g, "\\$&")}`) });
  await expect(localUsage.getByRole("cell").first()).toHaveText("2");
  await expect(localUsage.getByRole("cell").last()).toHaveText("$0.00");
});
