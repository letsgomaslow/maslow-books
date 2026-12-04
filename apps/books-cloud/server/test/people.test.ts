import { listMembers, type MemberView, type Role, revokeMember } from "@maslow/books-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  auditOf,
  business,
  captureConsole,
  type ErrorBody,
  emailOf,
  type Hosted,
  joins,
  memberIdOf,
  person,
  startHosted,
} from "./helpers.ts";

type Sent = MemberView & { sent: boolean };

let h: Hosted;
let a: string;
beforeEach(async () => {
  h = await startHosted([person("olive"), person("pat"), person("vic"), person("other")]);
  a = await business(h.db, "A", "olive");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await h.close();
});

const call = <T = ErrorBody>(as: string, method: string, path: string, body?: unknown) =>
  h.call<T>(method, `/api/companies/${a}/people${path}`, { as, body });
const invite = (body: unknown = { email: emailOf("pat"), role: "bookkeeper" }, as = "olive") =>
  call<Sent & ErrorBody>(as, "POST", "/invites", body);
const statusOf = async (id: string) => (await listMembers(h.db, a)).find((m) => m.id === id)?.status;
const code = (r: { status: number; body: ErrorBody }) => [r.status, r.body.error.code];

describe("inviting", () => {
  it("stores the invite, then sends it, and records that it went out", async () => {
    let stored: MemberView | undefined;
    h.inviter.send.mockImplementationOnce(async ({ memberId }) => {
      stored = (await listMembers(h.db, a)).find((m) => m.id === memberId);
      return { invitationId: "inv_first" };
    });
    const r = await invite({ email: " Pat@Example.com ", role: "bookkeeper" });
    expect(r).toMatchObject({ status: 201, body: { email: emailOf("pat"), status: "invited", sent: true } });
    expect(r.body.inviteSentAt).not.toBeNull();
    expect(stored).toMatchObject({ status: "invited", inviteSentAt: null });
    const sent = { companyId: a, memberId: r.body.id, email: emailOf("pat"), role: "bookkeeper" };
    expect(h.inviter.send.mock.calls).toEqual([[sent]]);
    expect(await auditOf(h.db, a, "member.invite")).toMatchObject([{ actor: "olive", actorRole: "owner" }]);
  });

  it("answers 201 with sent false when sending fails, and sending again works", async () => {
    const printed = captureConsole();
    h.inviter.send.mockRejectedValueOnce(new Error("token-123 refused pat@example.com"));
    const r = await invite();
    expect(r).toMatchObject({ status: 201, body: { status: "invited", inviteSentAt: null, sent: false } });
    expect(JSON.stringify(r.body)).not.toContain("token-123");
    expect(printed()).toContain("/people/invites");
    expect(printed()).not.toMatch(/token-123|pat@example/);

    const again = await call<Sent>("olive", "POST", `/${r.body.id}/resend`);
    expect(again).toMatchObject({ status: 200, body: { id: r.body.id, status: "invited", sent: true } });
    expect(h.inviter.send).toHaveBeenCalledTimes(2);
    expect(h.inviter.withdraw).not.toHaveBeenCalled();
  });

  it("sending again withdraws the invitation that went out before, and goes on when that fails", async () => {
    const { id } = (await invite()).body;
    await call("olive", "POST", `/${id}/resend`);
    expect(h.inviter.withdraw.mock.calls).toEqual([[{ companyId: a, invitationId: "inv_1" }]]);
    captureConsole();
    h.inviter.withdraw.mockRejectedValueOnce(new Error("gone"));
    expect((await call<Sent>("olive", "POST", `/${id}/resend`)).body.sent).toBe(true);
    expect(h.inviter.send).toHaveBeenCalledTimes(3);
  });

  it("removed while it is being sent is withdrawn, and the answer says it wasn't sent", async () => {
    const removed = async ({ memberId }: { memberId: string }) => {
      await revokeMember(h.db, a, memberId, "olive#owner");
      return { invitationId: "inv_late" };
    };
    h.inviter.send.mockImplementationOnce(removed);
    const r = await invite();
    expect(r).toMatchObject({ status: 201, body: { status: "revoked", sent: false } });
    expect(h.inviter.withdraw.mock.calls).toEqual([[{ companyId: a, invitationId: "inv_late" }]]);

    const printed = captureConsole();
    h.inviter.send.mockImplementationOnce(removed);
    h.inviter.withdraw.mockRejectedValueOnce(new Error("token-123"));
    expect(await invite()).toMatchObject({ status: 201, body: { status: "revoked", sent: false } });
    expect(printed()).toContain("/people/invites");
    expect(printed()).not.toContain("token-123");
  });

  it.each([
    [{ email: "pat", role: "viewer" }, "email"],
    [{ email: "pat@example.com, eve@example.com", role: "viewer" }, "email"],
    [{ email: "", role: "viewer" }, "email"],
    [{ role: "viewer" }, "email"],
    [{ email: "pat@example.com" }, "role"],
    [{ email: "pat@example.com", role: "admin" }, "role"],
    [{ email: "pat@example.com", role: "org:admin" }, "role"],
  ])("refuses %j before anything is stored or sent", async (body, field) => {
    const r = await invite(body);
    expect(code(r)).toEqual([400, "VALIDATION_ERROR"]);
    expect(r.body.error.details).toMatchObject({ issues: [{ path: field }] });
    expect(await listMembers(h.db, a)).toHaveLength(1);
    expect(h.inviter.send).not.toHaveBeenCalled();
  });

  it("calls nobody when core refuses", async () => {
    await joins(h.db, a, "pat", "viewer");
    expect(code(await invite())).toEqual([409, "ALREADY_MEMBER"]);
    expect(code(await call("olive", "POST", `/${await memberIdOf(h.db, a, "pat")}/resend`))).toEqual([
      409,
      "ALREADY_MEMBER",
    ]);
    expect(h.inviter.send).not.toHaveBeenCalled();
    expect(h.inviter.withdraw).not.toHaveBeenCalled();
  });
});

describe("removing", () => {
  it("revokes the row first, then tells the sign-in service", async () => {
    const id = await joins(h.db, a, "pat", "bookkeeper");
    let during: string | undefined;
    h.inviter.remove.mockImplementationOnce(async () => {
      during = await statusOf(id);
    });
    expect(await call("olive", "DELETE", `/${id}`)).toEqual({ status: 204, body: null });
    expect(during).toBe("revoked");
    expect(h.inviter.remove.mock.calls).toEqual([[{ companyId: a, userId: "pat" }]]);
    expect((await call("pat", "GET", "")).status).toBe(404);
  });

  it("stands when the sign-in service fails", async () => {
    const id = await joins(h.db, a, "pat", "bookkeeper");
    const printed = captureConsole();
    h.inviter.remove.mockRejectedValueOnce(new Error("token-123"));
    expect((await call("olive", "DELETE", `/${id}`)).status).toBe(204);
    expect(await statusOf(id)).toBe("revoked");
    expect((await call("pat", "GET", "")).status).toBe(404);
    expect(printed()).toContain("/people/:memberId");
    expect(printed()).not.toContain("token-123");
  });

  it("withdraws an invitation that went out; one that never did needs no call", async () => {
    const sent = (await invite()).body.id;
    expect((await call("olive", "DELETE", `/${sent}`)).status).toBe(204);
    expect(h.inviter.withdraw.mock.calls).toEqual([[{ companyId: a, invitationId: "inv_1" }]]);
    captureConsole();
    h.inviter.send.mockRejectedValueOnce(new Error("down"));
    expect((await call("olive", "DELETE", `/${(await invite()).body.id}`)).status).toBe(204);
    expect(h.inviter.withdraw).toHaveBeenCalledTimes(1);
    expect(h.inviter.remove).not.toHaveBeenCalled();
    // The withdrawn invites give nothing to the person they were for.
    expect((await h.call("GET", "/api/companies", { as: "pat" })).body).toEqual([]);
  });

  it("the last owner can't leave or step down; with another owner they can", async () => {
    const olive = await memberIdOf(h.db, a, "olive");
    expect(code(await call("olive", "DELETE", `/${olive}`))).toEqual([409, "LAST_OWNER"]);
    expect(code(await call("olive", "PUT", `/${olive}/role`, { role: "viewer" }))).toEqual([409, "LAST_OWNER"]);
    expect(h.inviter.remove).not.toHaveBeenCalled();
    await joins(h.db, a, "pat", "owner");
    expect((await call("olive", "PUT", `/${olive}/role`, { role: "accountant" })).status).toBe(200);
    expect((await call("pat", "DELETE", `/${olive}`)).status).toBe(204);
  });
});

describe("who may do what", () => {
  it("everyone in the business can list the people, and only owners can change them", async () => {
    const pat = (await invite()).body.id;
    for (const role of ["viewer", "bookkeeper", "accountant"] as const) {
      const me = await joins(h.db, a, "vic", role);
      const people = await call<MemberView[]>("vic", "GET", "");
      expect(people.status).toBe(200);
      expect(people.body.map((m) => [m.email, m.role]).slice(0, 2)).toEqual([
        [emailOf("olive"), "owner"],
        [emailOf("pat"), "bookkeeper"],
      ]);
      const refused = [
        await invite({ email: "eve@example.com", role: "owner" }, "vic"),
        await call("vic", "POST", `/${pat}/resend`),
        await call("vic", "PUT", `/${me}/role`, { role: "owner" }),
        await call("vic", "DELETE", `/${pat}`),
      ];
      expect(refused.map(code), role).toEqual(refused.map(() => [403, "ROLE_NOT_ALLOWED"]));
      await revokeMember(h.db, a, me, "olive#owner");
    }
    expect(h.inviter.send).toHaveBeenCalledTimes(1);
  });

  it("an owner changes someone's role, and it holds from their next request", async () => {
    const id = await joins(h.db, a, "pat", "viewer");
    expect(code(await invite({ email: "eve@example.com", role: "viewer" }, "pat"))).toEqual([403, "ROLE_NOT_ALLOWED"]);
    const r = await call<MemberView>("olive", "PUT", `/${id}/role`, { role: "owner" });
    expect(r).toMatchObject({ status: 200, body: { id, role: "owner", status: "active" } });
    expect((await invite({ email: "eve@example.com", role: "viewer" }, "pat")).status).toBe(201);
    expect((await call("olive", "PUT", `/${id}/role`, { role: "org:admin" })).status).toBe(400);
  });

  it("a member of another business is the same 404 as one who doesn't exist, and nobody is told", async () => {
    const theirs = await joins(h.db, await business(h.db, "B", "other"), "pat", "viewer");
    const each = async (id: string) => [
      await call("olive", "POST", `/${id}/resend`),
      await call("olive", "PUT", `/${id}/role`, { role: "owner" satisfies Role }),
      await call("olive", "DELETE", `/${id}`),
    ];
    const unknown = await each("no-such-member");
    expect(unknown.map(code)).toEqual(unknown.map(() => [404, "NOT_FOUND"]));
    expect(await each(theirs)).toEqual(unknown);
    for (const fn of [h.inviter.send, h.inviter.withdraw, h.inviter.remove]) expect(fn).not.toHaveBeenCalled();
  });
});
