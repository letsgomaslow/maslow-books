import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createFakeAiProvider, fakeAnswersFromDir } from "../src/ai/fake.ts";
import type { AiRequest } from "../src/ai/types.ts";

const schema = z.object({ answer: z.string() });

const request = (over: Partial<AiRequest<{ answer: string }>> = {}): AiRequest<{ answer: string }> => ({
  task: "categorySuggestion",
  file: null,
  prompt: "test prompt",
  schema,
  schemaName: "auto_categories",
  ...over,
});

describe("fakeAnswersFromDir", () => {
  let dir: string;
  let file: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "books-ai-fake-"));
    file = join(dir, "statement.pdf");
    await writeFile(file, "fake pdf bytes");
    const sha = createHash("sha256").update("fake pdf bytes").digest("hex");
    await writeFile(join(dir, `${sha}.json`), JSON.stringify({ answer: "from the file" }));
    await writeFile(join(dir, "auto_categories.json"), JSON.stringify({ answer: "from the schema name" }));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("a file-less request is answered from <schemaName>.json", async () => {
    const fake = createFakeAiProvider({ answers: fakeAnswersFromDir(dir) });
    expect(await fake.run(request())).toMatchObject({ ok: true, value: { answer: "from the schema name" } });
  });

  it("a request with a file is still answered by the file's sha256", async () => {
    const fake = createFakeAiProvider({ answers: fakeAnswersFromDir(dir) });
    const withFile = request({ file: { path: file, mediaType: "application/pdf" } });
    expect(await fake.run(withFile)).toMatchObject({ ok: true, value: { answer: "from the file" } });
  });

  it("a file-less request with no <schemaName>.json is NO_STRUCTURED_OUTPUT", async () => {
    const fake = createFakeAiProvider({ answers: fakeAnswersFromDir(dir) });
    expect(await fake.run(request({ schemaName: "receipt" }))).toMatchObject({
      ok: false,
      code: "NO_STRUCTURED_OUTPUT",
    });
  });
});
