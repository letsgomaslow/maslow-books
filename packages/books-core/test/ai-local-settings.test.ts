import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { BooksDb } from "../src/db/client.ts";
import { appSettings } from "../src/db/schema.ts";
import { createCompany } from "../src/ledger/company.ts";
import { AiSettingsError, getAiSettings, updateAiSettings } from "../src/settings/app-settings.ts";
import {
  DEFAULT_LOCAL_MODEL_SETTINGS,
  getLocalModelSettings,
  LocalModelSettingsError,
  updateLocalModelSettings,
} from "../src/settings/local-model.ts";
import { newTestDb } from "./helpers.ts";

let db: BooksDb;

async function audits(action: string): Promise<{ entity_id: string; before: unknown; after: unknown }[]> {
  const rows = await db.execute<{ entity_id: string; before: unknown; after: unknown }>(
    sql`select entity_id, before, after from audit_log where action = ${action} order by id`,
  );
  return rows.rows;
}

async function clearRows(): Promise<void> {
  await db.execute(sql`delete from app_settings where key in ('ai', 'ai.local')`);
}

beforeAll(async () => {
  db = await newTestDb();
  await createCompany(db, { name: "Acme", booksStartDate: "2025-01-01" }, "test");
  await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" }, "test");
});
beforeEach(clearRows);

describe("local model settings", () => {
  it("reads the default with no row", async () => {
    expect(DEFAULT_LOCAL_MODEL_SETTINGS).toEqual({
      preset: "ollama",
      address: "http://localhost:11434/v1",
      textModel: null,
      photoModel: null,
    });
    expect(await getLocalModelSettings(db)).toEqual(DEFAULT_LOCAL_MODEL_SETTINGS);
  });

  it("a stored row that doesn't parse reads as the default", async () => {
    await db.insert(appSettings).values({ key: "ai.local", value: { preset: "nope" } });
    expect(await getLocalModelSettings(db)).toEqual(DEFAULT_LOCAL_MODEL_SETTINGS);
  });

  it("saving a preset sets its address and audits settings.ai_local", async () => {
    const count = (await audits("settings.ai_local")).length;
    const saved = await updateLocalModelSettings(db, { preset: "lmStudio" }, "test");
    expect(saved).toEqual({ ...DEFAULT_LOCAL_MODEL_SETTINGS, preset: "lmStudio", address: "http://localhost:1234/v1" });
    expect(await getLocalModelSettings(db)).toEqual(saved);
    const rows = await audits("settings.ai_local");
    expect(rows).toHaveLength(count + 1);
    expect(rows.at(-1)).toEqual({ entity_id: "ai.local", before: DEFAULT_LOCAL_MODEL_SETTINGS, after: saved });
    const mirror = await db.execute(
      sql`select 1 from audit_log a join companies c on c.id = a.company_id
          where a.action = 'settings.ai_local' and c.kind = 'mirror'`,
    );
    expect(mirror.rows).toHaveLength(0);

    await updateAiSettings(db, { models: { anthropic: "claude-haiku-5-5" } }, "test");
    expect((await audits("settings.ai")).at(-1)?.entity_id).toBe("ai");
  });

  it("a typed address sets the preset: custom, or the preset it equals", async () => {
    const custom = await updateLocalModelSettings(db, { address: "http://127.0.0.1:8080" }, "test");
    expect(custom).toMatchObject({ preset: "custom", address: "http://127.0.0.1:8080/v1" });
    const lm = await updateLocalModelSettings(db, { address: "http://localhost:1234/v1/" }, "test");
    expect(lm).toMatchObject({ preset: "lmStudio", address: "http://localhost:1234/v1" });
  });

  it("a typed address that isn't on this computer is refused and nothing is saved", async () => {
    const count = (await audits("settings.ai_local")).length;
    const attempt = updateLocalModelSettings(db, { address: "http://192.168.1.5:11434/v1" }, "test");
    await expect(attempt).rejects.toBeInstanceOf(LocalModelSettingsError);
    await expect(
      updateLocalModelSettings(db, { address: "http://192.168.1.5:11434/v1" }, "test"),
    ).rejects.toMatchObject({
      code: "NOT_LOCAL",
      message: "Use an address on this computer: localhost, 127.0.0.1 or [::1].",
    });
    expect(await getLocalModelSettings(db)).toEqual(DEFAULT_LOCAL_MODEL_SETTINGS);
    expect(await audits("settings.ai_local")).toHaveLength(count);
  });

  it("with no business, it refuses with AiSettingsError NO_BUSINESS", async () => {
    const empty = await newTestDb();
    const attempt = updateLocalModelSettings(empty, { preset: "lmStudio" }, "test");
    await expect(attempt).rejects.toBeInstanceOf(AiSettingsError);
    await expect(updateLocalModelSettings(empty, { preset: "lmStudio" }, "test")).rejects.toMatchObject({
      code: "NO_BUSINESS",
    });
    expect(await getLocalModelSettings(empty)).toEqual(DEFAULT_LOCAL_MODEL_SETTINGS);
  });

  it("a model name over 200 characters is refused", async () => {
    await expect(updateLocalModelSettings(db, { textModel: "m".repeat(201) }, "test")).rejects.toBeInstanceOf(ZodError);
    await expect(updateLocalModelSettings(db, { photoModel: "  " }, "test")).rejects.toBeInstanceOf(ZodError);
    expect(await getLocalModelSettings(db)).toEqual(DEFAULT_LOCAL_MODEL_SETTINGS);
    const saved = await updateLocalModelSettings(db, { textModel: ` ${"m".repeat(200)} ` }, "test");
    expect(saved.textModel).toBe("m".repeat(200));
  });

  it("an unknown field is refused", async () => {
    const patch = { textModel: "llama3.1", extra: 1 } as unknown as { textModel: string };
    await expect(updateLocalModelSettings(db, patch, "test")).rejects.toBeInstanceOf(ZodError);
  });

  it("changing the address clears the models", async () => {
    await updateLocalModelSettings(db, { textModel: "llama3.1", photoModel: "qwen2.5vl" }, "test");
    expect(await getLocalModelSettings(db)).toMatchObject({ textModel: "llama3.1", photoModel: "qwen2.5vl" });
    const moved = await updateLocalModelSettings(db, { preset: "lmStudio" }, "test");
    expect(moved).toMatchObject({ address: "http://localhost:1234/v1", textModel: null, photoModel: null });
    const withModel = await updateLocalModelSettings(
      db,
      { address: "http://127.0.0.1:1234/v1", textModel: "qwen2.5" },
      "test",
    );
    expect(withModel).toMatchObject({ preset: "custom", textModel: "qwen2.5", photoModel: null });
  });

  it("preset custom keeps the address and the models", async () => {
    await updateLocalModelSettings(db, { preset: "lmStudio" }, "test");
    await updateLocalModelSettings(db, { textModel: "llama3.1", photoModel: "qwen2.5vl" }, "test");
    const custom = await updateLocalModelSettings(db, { preset: "custom" }, "test");
    expect(custom).toEqual({
      preset: "custom",
      address: "http://localhost:1234/v1",
      textModel: "llama3.1",
      photoModel: "qwen2.5vl",
    });
    expect(await getLocalModelSettings(db)).toEqual(custom);
  });

  it("the same address sent with a new model keeps the other model", async () => {
    await updateLocalModelSettings(db, { textModel: "llama3.1", photoModel: "qwen2.5vl" }, "test");
    const saved = await updateLocalModelSettings(
      db,
      { address: "http://localhost:11434/v1", textModel: "qwen2.5" },
      "test",
    );
    expect(saved).toEqual({ ...DEFAULT_LOCAL_MODEL_SETTINGS, textModel: "qwen2.5", photoModel: "qwen2.5vl" });
  });

  it("textModel: null and photoModel: null clear that model, with one audit row each", async () => {
    await updateLocalModelSettings(db, { textModel: "llama3.1", photoModel: "qwen2.5vl" }, "test");
    const count = (await audits("settings.ai_local")).length;
    const noPhoto = await updateLocalModelSettings(db, { photoModel: null }, "test");
    expect(noPhoto).toEqual({ ...DEFAULT_LOCAL_MODEL_SETTINGS, textModel: "llama3.1" });
    const noText = await updateLocalModelSettings(db, { textModel: null }, "test");
    expect(noText).toEqual(DEFAULT_LOCAL_MODEL_SETTINGS);
    expect(await getLocalModelSettings(db)).toEqual(DEFAULT_LOCAL_MODEL_SETTINGS);
    // One business that isn't the mirror (Acme): one row per change.
    const rows = await audits("settings.ai_local");
    expect(rows).toHaveLength(count + 2);
    expect(rows.slice(-2).map((r) => r.after)).toEqual([noPhoto, noText]);
  });

  it("a patch that changes nothing writes no audit row", async () => {
    await updateLocalModelSettings(db, { textModel: "llama3.1" }, "test");
    const count = (await audits("settings.ai_local")).length;
    const same = await updateLocalModelSettings(db, { preset: "ollama", textModel: "llama3.1" }, "test");
    expect(same.textModel).toBe("llama3.1");
    await updateLocalModelSettings(db, {}, "test");
    expect(await audits("settings.ai_local")).toHaveLength(count);
  });

  it("sending back the current address, as typed or normalized, writes no audit row", async () => {
    await updateLocalModelSettings(db, { textModel: "llama3.1" }, "test");
    const count = (await audits("settings.ai_local")).length;
    const same = await updateLocalModelSettings(db, { address: "http://localhost:11434/v1" }, "test");
    expect(same).toEqual({ ...DEFAULT_LOCAL_MODEL_SETTINGS, textModel: "llama3.1" });
    const bare = await updateLocalModelSettings(db, { address: "http://localhost:11434" }, "test");
    expect(bare).toEqual(same);
    await updateLocalModelSettings(db, { address: "http://localhost:11434/v1", textModel: "llama3.1" }, "test");
    expect(await audits("settings.ai_local")).toHaveLength(count);
  });

  it("the AI settings patch refuses models.local", async () => {
    const patch = { models: { local: "x" } } as unknown as Parameters<typeof updateAiSettings>[1];
    await expect(updateAiSettings(db, patch, "test")).rejects.toBeInstanceOf(ZodError);
    expect((await getAiSettings(db)).models).toEqual({});
    const saved = await updateAiSettings(db, { models: { anthropic: "claude-haiku-5-5" } }, "test");
    expect(saved.models).toEqual({ anthropic: "claude-haiku-5-5" });
  });

  it("the saved AI settings still read: today's shape, and one that names local", async () => {
    const today = {
      enabled: ["anthropic"],
      defaultProvider: "anthropic",
      overrides: {},
      models: {},
      autoCategorize: false,
    };
    await db.insert(appSettings).values({ key: "ai", value: today });
    expect(await getAiSettings(db)).toEqual(today);
    const local = { ...today, enabled: ["local"], defaultProvider: "local", overrides: { receipt: "local" } };
    await db.update(appSettings).set({ value: local }).where(sql`key = 'ai'`);
    expect(await getAiSettings(db)).toEqual(local);
  });
});
