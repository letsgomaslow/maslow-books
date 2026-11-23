import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

interface Status {
  booksStartDate: string;
  changeable: boolean;
  reason: string | null;
}

describe("/books-start-date", () => {
  it("changes a new business's start date while it has no entries", async () => {
    const created = await call<{ id: string }>(h, "POST", "/api/companies", {
      name: "Fresh Studio",
      booksStartDate: "2026-01-01",
    });
    const path = `/api/companies/${created.body.id}/books-start-date`;
    expect((await call<Status>(h, "GET", path)).body).toEqual({
      booksStartDate: "2026-01-01",
      changeable: true,
      reason: null,
    });
    const put = await call<Status>(h, "PUT", path, { date: "2025-10-01" });
    expect(put.status).toBe(200);
    expect(put.body.booksStartDate).toBe("2025-10-01");
    const list = await call<{ id: string; booksStartDate: string }[]>(h, "GET", "/api/companies");
    expect(list.body.find((c) => c.id === created.body.id)?.booksStartDate).toBe("2025-10-01");
    const bad = await call<ErrorBody>(h, "PUT", path, { date: "2025-13-01" });
    expect(bad.status).toBe(400);
  });

  it("refuses once entries exist (409 HAS_ENTRIES) and on the mirror (409 READ_ONLY_COMPANY)", async () => {
    const working = `/api/companies/${h.workingId}/books-start-date`;
    const status = await call<Status>(h, "GET", working);
    expect(status.body).toMatchObject({
      changeable: false,
      reason: "The start date can't change once transactions are in the books.",
    });
    const refused = await call<ErrorBody>(h, "PUT", working, { date: "2024-01-01" });
    expect([refused.status, refused.body.error.code]).toEqual([409, "HAS_ENTRIES"]);
    const mirror = await call<ErrorBody>(h, "PUT", `/api/companies/${h.mirrorId}/books-start-date`, {
      date: "2024-01-01",
    });
    expect([mirror.status, mirror.body.error.code]).toEqual([409, "READ_ONLY_COMPANY"]);
  });
});
