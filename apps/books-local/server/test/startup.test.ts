import {
  type BooksDb,
  createAiRegistry,
  createCompany,
  createLocalModelProvider,
  createMemorySecretStore,
  importMercuryExport,
  listTasks,
  schema,
  setTaskStatus,
  updateLocalModelSettings,
} from "@maslow/books-core";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { guardedFetch } from "../../../../packages/books-core/test/support/mock-server.ts";
import { loadLocalModel, refreshOpenTaskTitles } from "../main.ts";
import { call, FIXTURE, type Harness, startHarness } from "./helpers.ts";

/** Detection fails for the company named here (and only that one), so a failure can be told apart from the rest. */
const control = vi.hoisted(() => ({ failFor: null as string | null }));
vi.mock("@maslow/books-core", async (importOriginal) => {
  const real = await importOriginal<typeof import("@maslow/books-core")>();
  return {
    ...real,
    detectCleanupTasks: (...args: Parameters<typeof real.detectCleanupTasks>) =>
      args[1] === control.failFor ? Promise.reject(new Error("detection broke")) : real.detectCleanupTasks(...args),
  };
});

/** Start-up refreshes the titles of open tasks (spec §5.3, "Text core has already saved"); history keeps its words. */
const OLD_TITLE = "Clearing balance not zero: Transfers";

let h: Harness;
let db: BooksDb;
beforeAll(async () => {
  h = await startHarness();
  db = h.db;
  // Raises the mini export's tasks (an equity entry the sync categorized), as of a date the fixture has data for.
  expect((await call(h, "POST", `/api/companies/${h.workingId}/tasks/refresh`, { asOf: "2026-03-31" })).status).toBe(
    200,
  );
});
afterAll(async () => {
  await h.close();
});
afterEach(() => {
  control.failFor = null;
  vi.restoreAllMocks();
});

const taskOf = async (companyId: string, status: "open" | "dismissed") => {
  const [task] = await listTasks(db, companyId, { status });
  if (!task) throw new Error(`no ${status} task`);
  return task;
};
const setTitle = (id: string, title: string) =>
  db
    .update(schema.tasks)
    .set({ title })
    .where(eq(schema.tasks.id, id))
    .then(() => undefined);
const titleOf = async (id: string): Promise<string | undefined> =>
  (await db.select({ title: schema.tasks.title }).from(schema.tasks).where(eq(schema.tasks.id, id)))[0]?.title;

describe("refreshOpenTaskTitles at start-up", () => {
  it("gives an open task with an old title its new title", async () => {
    const task = await taskOf(h.workingId, "open");
    const current = task.title;
    await setTitle(task.id, OLD_TITLE);
    await refreshOpenTaskTitles(db);
    expect(await titleOf(task.id)).toBe(current);
  });

  it("leaves the mirror alone", async () => {
    expect(await listTasks(db, h.mirrorId)).toEqual([]);
    await refreshOpenTaskTitles(db);
    expect(await listTasks(db, h.mirrorId)).toEqual([]);
  });

  it("logs a detection failure and carries on with the next business", async () => {
    const other = (await createCompany(db, { name: "Second working", booksStartDate: "2025-01-01" }, "test")).id;
    await importMercuryExport(db, { exportDir: FIXTURE, companyId: other, mode: "working", actor: "test" });
    await call(h, "POST", `/api/companies/${other}/tasks/refresh`, { asOf: "2026-03-31" });
    const first = await taskOf(h.workingId, "open");
    const second = await taskOf(other, "open");
    await setTitle(first.id, OLD_TITLE);
    await setTitle(second.id, OLD_TITLE);
    control.failFor = h.workingId;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(refreshOpenTaskTitles(db)).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledWith(expect.stringContaining("task-title refresh failed"));
    expect(await titleOf(first.id)).toBe(OLD_TITLE);
    expect(await titleOf(second.id)).not.toBe(OLD_TITLE);
  });

  it("keeps a dismissed task's old title: history is not rewritten", async () => {
    const task = await taskOf(h.workingId, "open");
    await setTaskStatus(db, h.workingId, task.id, "dismissed", "test");
    await setTitle(task.id, OLD_TITLE);
    await refreshOpenTaskTitles(db);
    expect(await titleOf(task.id)).toBe(OLD_TITLE);
    expect((await taskOf(h.workingId, "dismissed")).id).toBe(task.id);
  });
});

describe("loadLocalModel at start-up", () => {
  afterEach(async () => {
    await db.execute(sql`delete from app_settings where key = 'ai.local'`);
  });

  it("gives the local model its saved address and models before the server listens", async () => {
    const net = guardedFetch();
    const local = createLocalModelProvider({ secrets: createMemorySecretStore(), fetch: net });
    // Port 9 on this computer: never contacted here (loading the settings contacts nobody).
    await updateLocalModelSettings(db, { address: "http://127.0.0.1:9/v1", textModel: "qwen2.5:7b" }, "test");
    await updateLocalModelSettings(db, { photoModel: "qwen2.5vl:7b" }, "test");
    expect(local.descriptor.defaultModel).toBeNull();
    await loadLocalModel(db, createAiRegistry([local]));
    expect(local.descriptor.defaultModel).toBe("qwen2.5:7b");
    expect(local.descriptor.capabilities.image).toBe(true);
    expect(net.strays).toEqual([]);
    await expect(loadLocalModel(db, undefined)).resolves.toBeUndefined();
  });

  it("logs only the code of a failure, and never stops the start", async () => {
    const broken = Object.assign(new Error("leaky details"), { code: "SETTINGS_BROKEN" });
    const registry = {
      ...createAiRegistry([]),
      get: () => {
        throw broken;
      },
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(loadLocalModel(db, registry)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("local-model settings: SETTINGS_BROKEN");
  });
});
