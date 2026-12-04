// What the hosted app says about an error it didn't expect: enough to find it, and nothing of the books. Database errors
// quote values, so the tests use a number that must never be printed.
import { readFile } from "node:fs/promises";
import { inspect } from "node:util";
import { approveCreator, listJournalEntries, schema } from "@maslow/books-core";
import type { RequestHandler } from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  business,
  captureConsole,
  type ErrorBody,
  emailOf,
  type Hosted,
  ledgerIdOf,
  person,
  startHosted,
} from "./helpers.ts";

const SECRET = "123-45-6789";
const URL_TOKEN = "url-token";

/** Thrown by the stub webhook, which stands for any route. */
let thrown: unknown;
const webhook: RequestHandler[] = [
  () => {
    throw thrown;
  },
];

let h: Hosted;
let a: string;
beforeAll(async () => {
  h = await startHosted([person("olive")], { webhook });
  a = await business(h.db, "A", "olive");
  // For a trigger: a write that fails as a database does, quoting a value.
  await h.db.execute(`create function refuse() returns trigger language plpgsql as
    $$ begin raise exception 'bad ${SECRET}' using detail = 'ssn ${SECRET}'; end $$`);
});
afterAll(async () => {
  await h.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});

interface Line {
  requestId: string;
  method: string;
  route: string;
  error: string;
  code: string | null;
  frames: string[];
}

/** The answer to a request whose route throws `error`, what was printed, and the one log line in it. */
async function answerTo(error: unknown) {
  thrown = error;
  const printed = captureConsole();
  const r = await h.call<ErrorBody>("POST", `/api/webhooks/clerk?t=${URL_TOKEN}`, { body: { ssn: SECRET } });
  return { r, text: printed(), line: lineIn(printed()) };
}

function lineIn(text: string): Line {
  expect(text.split("\n")).toHaveLength(1);
  return JSON.parse(text.slice(text.indexOf("{"))) as Line;
}

/** A real failed query, whose parameters and cause hold the number. */
async function failedQuery(): Promise<Error & { cause: Error }> {
  const error = await h.db
    .insert(schema.companies)
    .values({ id: "x", name: "X", booksStartDate: SECRET })
    .then(
      () => new Error("The insert should have failed"),
      (e: Error) => e,
    );
  const cause = Object.assign(error.cause as Error, { detail: `Key (ssn)=(${SECRET}) already exists.` });
  expect(inspect((error as unknown as { params: unknown }).params)).toContain(SECRET);
  expect(error.message).toContain(SECRET);
  expect(error.stack).toContain(SECRET);
  expect(cause.message).toContain(SECRET);
  return error as Error & { cause: Error };
}

describe("an unknown error", () => {
  it("from the database is a 500 with a request id, and the log names only where it was", async () => {
    const { r, text, line } = await answerTo(await failedQuery());
    expect(r.status).toBe(500);
    const { requestId } = r.body.error.details as { requestId: string };
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    const error = { code: "INTERNAL_ERROR", message: "Internal server error", details: { requestId } };
    expect(r.body).toEqual({ error });
    expect(line).toMatchObject({ requestId, method: "POST", route: "/api/webhooks/clerk", code: "22008" });
    expect(line.error).toBe("DrizzleQueryError");
    expect(line.frames.length).toBeGreaterThan(0);
    for (const no of [SECRET, URL_TOKEN, "insert into", "params", "already exists"]) expect(text).not.toContain(no);
  });

  it("of our own is logged with its class and a frame", async () => {
    const { text, line } = await answerTo(new TypeError(`Cannot read ${SECRET}`));
    expect(line).toMatchObject({ error: "TypeError", code: null });
    expect(line.frames[0]).toMatch(/errors\.test\.ts:\d+:\d+/);
    expect(text).not.toContain(SECRET);
  });

  it("never prints a message, however it is written", async () => {
    const asFrame = new Error(`one\n    at ${SECRET} (/a.ts:1:1)\n    at two (/b.ts:2:2)`);
    const changed = new Error(`first ${SECRET}\n    at ${SECRET} (/a.ts:1:1)`);
    changed.message = "second";
    /** An error whose message was changed after its stack was read. */
    const retold = (from: string, to: string) => {
      const error = new Error(from);
      expect(error.stack).toContain(SECRET);
      error.message = to;
      return error;
    };
    const fake = `at ${SECRET} (/a:1:1)`;
    const cut = [
      retold(`first\n    ${fake}`, "first"),
      retold(`first\n    ${fake}`, ""),
      retold(`\n    ${fake}`, ""),
      retold(`first\n    at one (/${SECRET}.ts:1:1)`, "first"),
      retold(`first\n    at one (/${SECRET}.ts:1:1)`, ""),
      retold(`first\n    at ${SECRET} (${import.meta.filename}:1:1)`, "first"),
    ];
    const coded = Object.assign(new Error("x"), {
      code: SECRET,
      cause: { code: "123456789", cause: { code: "ECONNRESET" } },
    });
    const loop: Error & { cause?: unknown } = new Error(SECRET);
    loop.cause = loop;
    for (const error of [
      ...cut,
      asFrame,
      changed,
      coded,
      loop,
      SECRET,
      { message: SECRET, stack: `E\n    at ${SECRET}` },
    ]) {
      const { r, text } = await answerTo(error);
      expect(r.status).toBe(500);
      expect(JSON.stringify(r.body)).not.toContain(SECRET);
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("123456789");
      vi.restoreAllMocks();
    }
    expect((await answerTo(coded)).line.code).toBe("ECONNRESET");
    vi.restoreAllMocks();
    expect((await answerTo(retold(`first ${SECRET}`, "second"))).line.frames).toEqual([]);
  });

  it("gets its own id each time", async () => {
    const first = await answerTo(new Error("x"));
    vi.restoreAllMocks();
    expect(first.line.requestId).not.toBe((await answerTo(new Error("x"))).line.requestId);
  });

  it("in a business's route is logged by the route's pattern, never its address", async () => {
    await h.db.execute("create trigger refuse before update on companies execute function refuse()");
    const printed = captureConsole();
    const r = await h.call("PUT", `/api/companies/${a}/name`, { as: "olive", body: { name: SECRET } });
    expect(r.status).toBe(500);
    expect(lineIn(printed())).toMatchObject({ method: "PUT", route: "/name", code: "P0001" });
    for (const no of [SECRET, a, "olive"]) expect(printed()).not.toContain(no);
    await h.db.execute("drop trigger refuse on companies");
  });
});

describe("a sign-in service that refuses us", () => {
  it.each([401, 429])("with %i is our failure, not the caller's", async (status) => {
    const refused = Object.assign(new Error(`key ${SECRET}`), { status });
    const unknown = async (hosted: Hosted, method: string) => {
      const printed = captureConsole();
      const r = await hosted.call<ErrorBody>(method, "/api/companies", { as: "olive", body: {} });
      const { requestId } = lineIn(printed());
      const error = { code: "INTERNAL_ERROR", message: "Internal server error", details: { requestId } };
      expect(r).toEqual({ status: 500, body: { error } });
      expect(printed()).not.toContain(SECRET);
      vi.restoreAllMocks();
    };
    h.profile.mockRejectedValueOnce(refused);
    await unknown(h, "POST");
    const { r, text, line } = await answerTo(refused); // from the webhook
    expect([r.status, r.body.error.details]).toEqual([500, { requestId: line.requestId }]);
    expect(text).not.toContain(SECRET);
    vi.restoreAllMocks();
    const middleware: RequestHandler[] = [(_req, _res, next) => next(refused)];
    const other = await startHosted([person("olive")], {}, middleware);
    await unknown(other, "GET");
    await other.close();
  });
});

describe("the frames of an ordinary error", () => {
  it("include the ones of async functions with no name, as our routes are", async () => {
    // As Node writes them: vitest writes its own stacks, without `async`.
    const here = import.meta.url;
    const error = new Error("x");
    error.stack = `Error: x\n    at later (${here}:4:28)\n    at async ${here}:5:3\n    at async ${import.meta.filename}:6:3\n    at async file:///${SECRET}.ts:7:3`;
    const { line, text } = await answerTo(error);
    expect(line.frames).toEqual(["4:28", "5:3", "6:3"].map((at) => `${import.meta.filename}:${at}`));
    expect(text).not.toContain(SECRET);
  });

  it("are logged, whenever its name was set", async () => {
    class Named extends Error {
      override name = "Named";
    }
    class Late extends Error {
      constructor(message: string) {
        super(message);
        this.name = "Late";
      }
    }
    const ours = [new Named("x"), new Late("two\nlines"), new Error(""), new Error("x", { cause: 1 })];
    const coded = await readFile("/no/such/file", { encoding: "nope" as BufferEncoding }).catch((e: Error) => e);
    for (const error of [...ours, await failedQuery()]) {
      const { line } = await answerTo(error);
      expect(line.frames.join("\n"), line.error).toMatch(/\.ts:\d+:\d+/);
      vi.restoreAllMocks();
    }
    const { line } = await answerTo(coded);
    expect(line).toMatchObject({ error: "TypeError", code: "ERR_INVALID_ARG_VALUE" });
    expect(line.frames[0]).toMatch(/^node:/);
  });
});

describe("a failure after the write", () => {
  it("in redetect leaves the write alone and is logged the same way", async () => {
    await h.db.execute("create trigger refuse before update on tasks execute function refuse()");
    const printed = captureConsole();
    const lines = [
      { ledgerId: await ledgerIdOf(h.db, a, "19000"), amountCents: "100", memo: SECRET },
      { ledgerId: await ledgerIdOf(h.db, a, "55500"), amountCents: "-100" },
    ];
    const body = { date: "2026-01-02", description: SECRET, lines };
    const r = await h.call("POST", `/api/companies/${a}/journal-entries`, { as: "olive", body });
    expect(r.status).toBe(201);
    expect((await listJournalEntries(h.db, a, {})).rows).toHaveLength(1);
    expect(lineIn(printed())).toMatchObject({ method: "POST", route: "/journal-entries", code: "P0001" });
    for (const no of [SECRET, a]) expect(printed()).not.toContain(no);
    await h.db.execute("drop trigger refuse on tasks");
  });
});

describe("an error the app knows", () => {
  it("is answered as the local app answers it, and isn't logged", async () => {
    const printed = captureConsole();
    const conflict = Object.assign(new Error("deadlock"), { cause: { code: "40P01" } });
    thrown = conflict;
    const busy = { code: "BUSY", message: "Someone else is changing these books. Try again." };
    expect(await h.call("POST", "/api/webhooks/clerk")).toEqual({ status: 409, body: { error: busy } });
    const broken = await h.call<ErrorBody>("POST", "/api/companies", { as: "olive", body: `{"ssn": ${SECRET}` });
    expect([broken.status, broken.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    expect(JSON.stringify(broken.body)).not.toContain(SECRET);
    expect(printed()).toBe("");
  });

  it("and a profile that can't be read is an unknown one", async () => {
    await approveCreator(h.db, emailOf("olive"));
    const printed = captureConsole();
    h.profile.mockRejectedValueOnce(new Error(SECRET));
    expect((await h.call("POST", "/api/companies", { as: "olive", body: {} })).status).toBe(500);
    expect(lineIn(printed())).toMatchObject({ method: "POST", route: "/companies", error: "Error" });
    expect(printed()).not.toContain(SECRET);
  });
});
