// Shared steps for the specs that use the local mock Mercury (`test.use({ mercury: true })`): connecting a token, which
// starts the first sync. Never the real API: the server's BOOKS_MERCURY_BASE_URL is the mock, the token a fake.
import type { Locator, Page } from "@playwright/test";
import type { MercuryMock } from "../../../packages/books-core/test/support/mock-server.ts";
import { expect } from "./fixtures.ts";
import { type MercuryWorld, ORG_NAME } from "./mock-mercury.ts";

/** Fake, and only ever sent to the mock. */
const TOKEN = "secret-token:e2e-not-real-0000abcd";

export function mock(m: MercuryMock | null): MercuryMock {
  if (!m) throw new Error("this spec needs the mock Mercury (test.use({ mercury: true }))");
  return m;
}

export const mercurySection = (page: Page): Locator => page.getByRole("region", { name: "Mercury connection" });

/**
 * Settings → Mercury connection: paste the token, which starts the first sync (it lists Mercury's accounts, maps
 * Checking by its overlap with the export, and brings in what's new), then Test connection reads the organization.
 * The mock answers the look back over the export whatever its dates during that first sync (the fixture's dates are
 * fixed; the look back moves with today). Resolves with the section once the first sync has said what it brought.
 */
export async function connect(page: Page, world: MercuryWorld): Promise<Locator> {
  await page.goto("/settings");
  const section = mercurySection(page);
  await section.getByRole("button", { name: "Add token" }).click();
  const dialog = page.getByRole("dialog", { name: "Connect Mercury" });
  await dialog.getByLabel("Mercury API token").fill(TOKEN);
  world.ignoreDates = true;
  await dialog.getByRole("button", { name: "Save token" }).click();
  await expect(section).toContainText("Token saved · token ••••abcd");
  await expect(section.getByRole("status").filter({ hasText: /^Connected\./ })).toBeVisible();
  world.ignoreDates = false;
  await section.getByRole("button", { name: "Test connection" }).click();
  await expect(section).toContainText(`Connected to ${ORG_NAME} · token ••••abcd`);
  return section;
}
