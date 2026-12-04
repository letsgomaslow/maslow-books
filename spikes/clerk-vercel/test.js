// Local test. Every key is generated here, and any request that leaves this machine is recorded and refused.
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer } from "node:http";
import { after, afterEach, beforeEach, test } from "node:test";

// Clerk keeps its own reference to fetch when it loads, so the block goes in before anything imports it.
const realFetch = globalThis.fetch;
const outbound = [];
// The one outside address with a made-up answer: Clerk's public settings for the application.
const FRONTEND_API = "fake-app.clerk.accounts.dev";
let environment;
let devBrowser;
let selfReachable;
const versions = [];
const devToken = `dvb_${randomBytes(16).toString("hex")}`;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "127.0.0.1" && selfReachable) return realFetch(input, init);
  if (url.hostname === "127.0.0.1") throw new Error("can't call itself");
  if (url.hostname === FRONTEND_API) versions.push(url.searchParams.get("__clerk_api_version"));
  if (url.hostname === FRONTEND_API && url.pathname === "/v1/dev_browser" && init.method === "POST") {
    return devBrowser(init);
  }
  if (url.hostname === FRONTEND_API && url.pathname === "/v1/environment" && init.method === "GET") {
    // As Clerk's API description says: a Development instance refuses everything without the token.
    if (url.searchParams.get("__clerk_db_jwt") === devToken) return environment(init);
    return Response.json({ errors: [{ code: "dev_browser_unauthenticated" }] }, { status: 401 });
  }
  outbound.push(url.hostname);
  throw new Error("the network is blocked in this test");
};
const { createClerkClient } = await import("@clerk/express");
const { ClerkAPIResponseError } = await import("@clerk/shared/error");
const { SUPPORTED_FAPI_VERSION } = await import("@clerk/shared/internal/clerk-js/constants");
const { createApp, MARK } = await import("./src/index.js");

// Everything printed is kept, so the last test can look for secrets in it.
const printed = [];
for (const name of ["log", "info", "warn", "error", "debug"]) {
  console[name] = (...args) => printed.push(args.map(String).join(" "));
}

const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const ours = pair();
const theirs = pair();
const pem = ours.publicKey.export({ type: "spki", format: "pem" });
const secretKey = `sk_${"test"}_${randomBytes(24).toString("hex")}`;
const webhookSecret = `whsec_${randomBytes(24).toString("base64")}`;
const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const publishableKey = `pk_${"test"}_${Buffer.from(`${FRONTEND_API}$`).toString("base64")}`;
const OWNER = "user_owner";
const NEW_EMAIL = "new.person@example.com";
const secrets = [devToken, secretKey, webhookSecret, webhookSecret.slice(6), NEW_EMAIL, "someone.else@example.com"];

let handler;
const server = createServer((req, res) => handler(req, res));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const env = {
  APP_ORIGINS: origin,
  CLERK_PUBLISHABLE_KEY: publishableKey,
  CLERK_SECRET_KEY: secretKey,
  CLERK_JWT_KEY: pem,
  CLERK_WEBHOOK_SIGNING_SECRET: webhookSecret,
};

function token({ key = ours.privateKey, ...claims } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: "ins_test", cat: "cl_B7d4PD111AAA" };
  const payload = {
    sub: OWNER,
    sid: "sess_test",
    azp: origin,
    iss: "https://fake-app.clerk.accounts.dev",
    iat: now,
    nbf: now - 5,
    exp: now + 60,
    v: 2,
    sts: "active",
    ...claims,
  };
  const body = `${b64(header)}.${b64(payload)}`;
  const jwt = `${body}.${sign("sha256", Buffer.from(body), key).toString("base64url")}`;
  secrets.push(jwt);
  return jwt;
}

// A stand-in for Clerk's backend client, holding one spike organization and one that belongs to somebody else.
function fakeClerk() {
  const calls = [];
  const orgs = new Map([
    ["org_real", { id: "org_real", name: "Maslow spike lookalike", privateMetadata: {} }],
    ["org_theirs", { id: "org_theirs", name: "x", privateMetadata: { spike: MARK, startedBy: "user_other" } }],
  ]);
  const members = new Map();
  const invitations = [];
  const record = (name, fn) => async (params) => {
    calls.push([name, params]);
    return fn(params);
  };
  const fail = (status, code) => {
    throw new ClerkAPIResponseError(`about ${NEW_EMAIL}`, {
      status,
      data: [{ code, message: `about ${NEW_EMAIL}`, long_message: `about ${NEW_EMAIL}` }],
    });
  };
  const organizations = {
    createOrganization: record("createOrganization", (params) => {
      const org = { id: `org_spike${orgs.size}`, ...params };
      orgs.set(org.id, org);
      members.set(org.id, []);
      return org;
    }),
    getOrganization: record("getOrganization", (p) => orgs.get(p.organizationId) ?? fail(404, "resource_not_found")),
    createOrganizationInvitation: record("createOrganizationInvitation", (params) => {
      if (invitations.some((i) => i.emailAddress === params.emailAddress && i.status === "pending")) {
        fail(400, "duplicate_record");
      }
      const invitation = { ...params, status: "pending", createdAt: 1000, url: `https://x/?ticket=${webhookSecret}` };
      invitations.push(invitation);
      return invitation;
    }),
    getOrganizationInvitationList: record("getOrganizationInvitationList", (p) => ({
      data: invitations.filter((i) => i.organizationId === p.organizationId && p.status.includes(i.status)),
    })),
    getOrganizationMembershipList: record("getOrganizationMembershipList", (p) => ({
      data: members.get(p.organizationId).map((m) => ({ role: m.role, publicUserData: { userId: m.userId } })),
    })),
    createOrganizationMembership: record("createOrganizationMembership", (p) => {
      members.get(p.organizationId).push(p);
    }),
    deleteOrganization: record("deleteOrganization", (id) => orgs.delete(id)),
  };
  const users = {
    getUser: record("getUser", (id) => ({
      id,
      createdAt: 2000,
      createOrganizationEnabled: false,
      emailAddresses: [{ emailAddress: "New.Person@example.com", verification: { status: "verified" } }],
    })),
  };
  return { calls, orgs, members, invitations, organizations, users };
}

const seen = [];
async function call(path, { method = "GET", headers = {}, body, auth } = {}) {
  const res = await realFetch(origin + path, {
    method,
    redirect: "manual",
    headers: {
      ...(auth ? { authorization: `Bearer ${auth}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined || typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  seen.push(JSON.stringify([...res.headers]) + text);
  assert.match(res.headers.get("content-type") ?? "", /application\/json/, `${path} must answer JSON`);
  assert.equal(res.headers.get("location"), null, `${path} must not redirect`);
  assert.equal([...res.headers.keys()].filter((name) => name.startsWith("x-clerk")).length, 0);
  const json = JSON.parse(text);
  return { status: res.status, json, code: json.error?.code, reason: json.error?.reason };
}

function signedWebhook(body, secret = webhookSecret) {
  const id = "msg_test1";
  const at = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
    .update(`${id}.${at}.${body}`)
    .digest("base64");
  secrets.push(signature);
  return { "svix-id": id, "svix-timestamp": at, "svix-signature": `v1,${signature}` };
}

const settingsAnswer = (mode, createOrganization) => () =>
  Response.json({ user_settings: { sign_up: { mode }, actions: { create_organization: createOrganization } } });
const GOOD_SETTINGS = {
  ok: true,
  signUpMode: "restricted",
  peopleCanCreate: false,
  youCanCreate: false,
  tokenRequest: "200",
  settingsRequest: "200",
  problems: [],
};

let clerk;
beforeEach(() => {
  environment = settingsAnswer("restricted", false);
  devBrowser = () => Response.json({ id: devToken });
  selfReachable = true;
  clerk = fakeClerk();
  handler = createApp({ env, clerkApi: clerk });
});
afterEach(() => assert.deepEqual(outbound, [], "no request may leave this machine"));
after(() => server.close());

test("the network block is real: a Clerk call is recorded and refused", async () => {
  const client = createClerkClient({ secretKey, publishableKey, telemetry: { disabled: true } });
  await assert.rejects(client.organizations.getOrganization({ organizationId: "org_x" }));
  assert.deepEqual(outbound.splice(0), ["api.clerk.com"]);
});

test("health answers with the Node version and nothing missing", async () => {
  const { status, json } = await call("/api/health");
  assert.equal(status, 200);
  assert.equal(json.node, process.version);
  assert.deepEqual([json.missing, json.malformed], [[], []]);
});

test("with nothing set, the app starts, names what is missing, and refuses everything else", async () => {
  handler = createApp({ env: { VERCEL_PROJECT_PRODUCTION_URL: "spike.vercel.app" } });
  const health = await call("/api/health");
  assert.equal(health.json.mainAddress, "https://spike.vercel.app");
  assert.equal(health.status, 200);
  assert.deepEqual(health.json.missing, Object.keys(env));
  for (const path of ["/api/config", "/api/me", "/api/nowhere"]) {
    const res = await call(path, { auth: token() });
    assert.deepEqual([res.status, res.code], [503, "NOT_SET_UP"]);
  }
  const hook = await call("/api/webhooks/clerk", { method: "POST", body: "{}", headers: signedWebhook("{}") });
  assert.equal(hook.status, 503);
});

test("each missing or misplaced variable is named without its value, and nothing else works", async () => {
  for (const name of Object.keys(env)) {
    handler = createApp({ env: { ...env, [name]: " " } });
    assert.deepEqual((await call("/api/health")).json.missing, [name]);
    assert.equal((await call("/api/me", { auth: token() })).status, 503);
    // The dangerous mix-up: a secret key pasted where the public one goes must never be handed to the page.
    handler = createApp({ env: { ...env, [name]: secretKey.replace("test", "live") } });
    assert.deepEqual((await call("/api/health")).json.malformed, [name]);
    assert.equal((await call("/api/config")).status, 503);
  }
  secrets.push(secretKey.replace("test", "live"));
});

test("an origin with a slash on the end is reported, not silently refused later", async () => {
  handler = createApp({ env: { ...env, APP_ORIGINS: `${origin},https://spike.vercel.app/` } });
  assert.deepEqual((await call("/api/health")).json.malformed, ["APP_ORIGINS"]);
});

test("the page gets the publishable key and the two addresses", async () => {
  handler = createApp({ env: { ...env, VERCEL_URL: "spike-abc123-team.vercel.app" } });
  const { json } = await call("/api/config");
  assert.deepEqual(json, { publishableKey, appOrigin: origin, otherOrigin: "https://spike-abc123-team.vercel.app" });
});

test("no token, a garbage token and a token signed with another key are 401 JSON", async () => {
  for (const method of ["GET", "POST"]) {
    const none = await call("/api/me", { method });
    assert.deepEqual([none.status, none.code], [401, "NO_TOKEN"]);
    for (const auth of ["garbage", "ak_looks_like_an_api_key"]) {
      const res = await call("/api/me", { method, auth });
      assert.deepEqual([res.status, res.code], [401, "NO_TOKEN"]);
    }
    const shaped = await call("/api/me", { method, auth: "aaaa.bbbb.cccc" });
    assert.deepEqual([shaped.status, shaped.code], [401, "BAD_TOKEN"]);
    const other = await call("/api/me", { method, auth: token({ key: theirs.privateKey }) });
    assert.deepEqual([other.status, other.code, other.reason], [401, "BAD_TOKEN", "token-invalid-signature"]);
  }
});

test("a good token passes GET and POST, and the JSON body comes back", async () => {
  const get = await call("/api/me", { auth: token() });
  assert.deepEqual([get.status, get.json], [200, { ok: true, method: "GET", body: null }]);
  const body = { amount: "12.50", list: [1, { two: "três" }] };
  const post = await call("/api/me", { method: "POST", auth: token(), body, headers: { origin } });
  assert.deepEqual([post.status, post.json], [200, { ok: true, method: "POST", body }]);
});

test("CLERK_JWT_KEY works with real line breaks, with \\n written out, and on one line", async () => {
  for (const key of [pem, pem.replaceAll("\n", "\\n"), pem.replaceAll("\n", " ")]) {
    handler = createApp({ env: { ...env, CLERK_JWT_KEY: key } });
    assert.equal((await call("/api/me", { auth: token() })).status, 200);
  }
});

test("the cookie alone is 401, and so is a cookie beside another kind of Authorization", async () => {
  const cookie = `__session=${token()}; __client_uat=1`;
  for (const method of ["GET", "POST"]) {
    assert.equal((await call("/api/me", { method, headers: { cookie } })).code, "NO_TOKEN");
    const basic = await call("/api/me", { method, headers: { cookie, authorization: "Basic eDp5" } });
    assert.equal(basic.code, "NO_TOKEN");
  }
  const badToken = await call("/api/me", { headers: { cookie }, auth: token({ key: theirs.privateKey }) });
  assert.equal(badToken.status, 401);
});

test("a listed origin is 200, an unlisted one is 403 even with a good token", async () => {
  assert.equal((await call("/api/me", { auth: token(), headers: { origin } })).status, 200);
  for (const bad of ["https://not-listed.example", "null"]) {
    const res = await call("/api/me", { auth: token(), headers: { origin: bad } });
    assert.deepEqual([res.status, res.code], [403, "FORBIDDEN_ORIGIN"]);
  }
});

test("a token from an unlisted address, from nowhere, expired or pending is 401", async () => {
  const azp = await call("/api/me", { auth: token({ azp: "https://spike-abc123-team.vercel.app" }) });
  assert.deepEqual([azp.status, azp.code, azp.reason], [401, "BAD_TOKEN", "token-invalid-authorized-parties"]);
  assert.equal((await call("/api/me", { auth: token({ azp: undefined }) })).status, 401);
  assert.equal((await call("/api/me", { auth: token({ exp: 1000 }) })).status, 401);
  assert.equal((await call("/api/me", { auth: token({ sts: "pending" }) })).status, 401);
});

test("webhook: odd spacing passes, one changed byte fails", async () => {
  const body = '{ "type" :"user.created",\n\t"data":  {"n": 1.0},"timestamp":1700000000000 }';
  const headers = signedWebhook(body);
  const good = await call("/api/webhooks/clerk", { method: "POST", body, headers });
  assert.equal(good.status, 200);
  const changed = body.replace("1.0", "1.1");
  const bad = await call("/api/webhooks/clerk", { method: "POST", body: changed, headers });
  assert.deepEqual([bad.status, bad.code], [400, "BAD_SIGNATURE"]);
  const wrongSecret = signedWebhook(body, `whsec_${randomBytes(24).toString("base64")}`);
  assert.equal((await call("/api/webhooks/clerk", { method: "POST", body, headers: wrongSecret })).status, 400);
  assert.equal((await call("/api/webhooks/clerk", { method: "POST", body })).status, 400);
});

test("a webhook logs its type, message id and times, and nothing from the body", async () => {
  printed.length = 0;
  const data = { email_addresses: [{ email_address: NEW_EMAIL }] };
  const body = JSON.stringify({ type: "user.deleted", data, timestamp: 1700000000000 });
  await call("/api/webhooks/clerk", { method: "POST", body, headers: signedWebhook(body) });
  assert.equal(printed.length, 1);
  assert.match(
    printed[0],
    /^webhook event=user\.deleted id=msg_test1 received=\S+Z happened=2023-11-14T22:13:20\.000Z$/,
  );
});

test("the self-check calls the app's own address and reports four statuses", async () => {
  const { status, json } = await call("/api/self-check", { method: "POST", auth: token(), body: {} });
  assert.equal(status, 200);
  assert.deepEqual(json, {
    listedOrigin: { status: 200, code: null },
    unlistedOrigin: { status: 403, code: "FORBIDDEN_ORIGIN" },
    oddSpacing: { status: 200, code: null },
    changedByte: { status: 400, code: "BAD_SIGNATURE" },
  });
});

test("the self-check says UNREACHABLE on each line when the app can't call itself", async () => {
  selfReachable = false;
  const { status, json } = await call("/api/self-check", { method: "POST", auth: token(), body: {} });
  assert.equal(status, 200);
  for (const line of Object.values(json)) assert.deepEqual(line, { status: null, code: "UNREACHABLE" });
  assert.equal(Object.keys(json).length, 4);
});

const ACTIONS = ["create", "invite", "report", "join", "copy", "delete"];

test("every organization action refuses without a token and from another origin", async () => {
  for (const action of ACTIONS) {
    const body = { orgId: "org_real", email: NEW_EMAIL };
    const path = `/api/orgs/${action}`;
    assert.equal((await call(path, { method: "POST", body })).status, 401);
    assert.equal((await call(path, { method: "POST", body, headers: { cookie: `__session=${token()}` } })).status, 401);
    const headers = { origin: "https://not-listed.example" };
    assert.equal((await call(path, { method: "POST", body, auth: token(), headers })).status, 403);
  }
  assert.deepEqual(clerk.calls, []);
});

test("every organization action refuses one the spike didn't make, or that someone else started", async () => {
  const ids = ["org_real", "org_theirs", "org_unknown", "../users/user_x", "", undefined, { a: 1 }];
  for (const action of ACTIONS.slice(1)) {
    for (const orgId of ids) {
      const body = { orgId, email: NEW_EMAIL };
      const res = await call(`/api/orgs/${action}`, { method: "POST", auth: token(), body });
      assert.deepEqual([res.status, res.code], [403, "NOT_A_SPIKE_ORG"], `${action} ${orgId}`);
    }
  }
  assert.deepEqual([...new Set(clerk.calls.map(([name]) => name))].sort(), ["getOrganization", "getUser"]);
});

const act = (action, body = {}) => call(`/api/orgs/${action}`, { method: "POST", auth: token(), body });

test("the settings are read from Clerk by the server, and only for someone signed in", async () => {
  assert.equal((await call("/api/settings")).status, 401);
  assert.deepEqual((await call("/api/settings", { auth: token() })).json, GOOD_SETTINGS);
});

test("nothing is created, invited or added unless Clerk itself says both switches are right", async () => {
  const { orgId } = (await act("create")).json;
  const broken = () => {
    throw new Error("down");
  };
  const wrong = {
    "open to everyone": settingsAnswer("public", false),
    waitlist: settingsAnswer("waitlist", false),
    "people can create organizations": settingsAnswer("restricted", true),
    "mode missing": settingsAnswer(undefined, false),
    "creation missing": settingsAnswer("restricted", undefined),
    "not the shape we know": () => Response.json([]),
    "not JSON": () => new Response("<html>"),
    refused: () => Response.json({ errors: [] }, { status: 401 }),
    "no answer": broken,
  };
  for (const [name, answer] of Object.entries(wrong)) {
    environment = answer;
    clerk.calls.length = 0;
    assert.equal((await call("/api/settings", { auth: token() })).json.ok, false, name);
    for (const action of ["create", "invite", "join", "copy"]) {
      // Whatever the page claims makes no difference.
      const res = await act(action, { orgId, email: NEW_EMAIL, settings: GOOD_SETTINGS, ok: true });
      assert.deepEqual([res.status, res.code], [409, "WRONG_SETTINGS"], `${action}: ${name}`);
    }
    assert.deepEqual([...new Set(clerk.calls.map(([call]) => call))], ["getUser"], name);
    assert.equal((await act("report", { orgId })).json.settings.ok, false, name);
  }
  environment = settingsAnswer("restricted", false);
  for (const answer of [() => Response.json({}), () => Response.json({}, { status: 400 }), broken]) {
    devBrowser = answer;
    assert.equal((await act("create")).code, "WRONG_SETTINGS", "no token from Clerk");
  }
  assert.equal((await act("delete", { orgId })).status, 200, "cleaning up still works");
});

// What check 0 shows has to be enough to find the fault, without anything from Clerk's reply in it.
// A reply that repeats the token and an address everywhere it can.
const loud = { code: devToken, message: devToken, long_message: NEW_EMAIL };
const refusal = (status, code) => () => Response.json({ errors: [{ ...loud, code }] }, { status });
const good = settingsAnswer("restricted", false);
const token200 = () => Response.json({ id: devToken });
// Really waits for the app's own time limit, which is short in this test.
const hang = ({ signal }) =>
  new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
const hangHalfway = ({ signal }) =>
  new Response(new ReadableStream({ start: (s) => signal.addEventListener("abort", () => s.error(signal.reason)) }));
const down = () => {
  throw new TypeError(`fetch failed ${devToken}`);
};
const body = (value) => () => Response.json(value);
const settings = (value) => body({ user_settings: value, note: NEW_EMAIL });
const actions = { create_organization: false };
const sign_up = { mode: "restricted" };
const FAILED_READS = [
  ["first refused", refusal(400, "hostname_invalid"), good, "400 hostname_invalid", "not sent", []],
  ["first refused, odd code", refusal(403, devToken), good, "403", "not sent", []],
  ["first times out", hang, good, "timed out", "not sent", []],
  ["first no answer", down, good, "no answer", "not sent", []],
  ["first without a token", body({ token: devToken }), good, "200", "not sent", ["token reply: id is missing"]],
  ["first with an empty token", body({ id: "" }), good, "200", "not sent", ["token reply: id is empty"]],
  ["first with a number", body({ id: 7 }), good, "200", "not sent", ["token reply: id is a number, not a string"]],
  [
    "second refused",
    token200,
    refusal(401, "dev_browser_unauthenticated"),
    "200",
    "401 dev_browser_unauthenticated",
    [],
  ],
  ["second times out", token200, hang, "200", "timed out", []],
  ["second stops halfway", token200, hangHalfway, "200", "200, then timed out", []],
  ["second no answer", token200, down, "200", "no answer", []],
  ["second not JSON", token200, () => new Response(`<p>${devToken}`), "200", "200", ["settings reply: not JSON"]],
  ["all settings missing", token200, body([]), "200", "200", ["settings reply: user_settings is missing"]],
  [
    "mode missing",
    token200,
    settings({ sign_up: {}, actions }),
    "200",
    "200",
    ["settings reply: user_settings.sign_up.mode is missing"],
  ],
  [
    "mode not one we know",
    token200,
    settings({ sign_up: { mode: devToken }, actions }),
    "200",
    "200",
    ["settings reply: user_settings.sign_up.mode has a value we don't know"],
  ],
  [
    "creation is text, mode is a list",
    token200,
    settings({ sign_up: { mode: ["restricted"] }, actions: { create_organization: "false" } }),
    "200",
    "200",
    [
      "settings reply: user_settings.sign_up.mode is a list, not a string",
      "settings reply: user_settings.actions.create_organization is a string, not a boolean",
    ],
  ],
  [
    "actions null",
    token200,
    settings({ sign_up, actions: null }),
    "200",
    "200",
    ["settings reply: user_settings.actions is null"],
  ],
];
for (const [name, first, second, tokenRequest, settingsRequest, problems] of FAILED_READS) {
  test(`settings read fails: ${name}`, async () => {
    handler = createApp({ env, clerkApi: clerk, clerkWaitMs: 50 });
    devBrowser = first;
    environment = second;
    const { json } = await call("/api/settings", { auth: token() });
    assert.deepEqual(
      [json.tokenRequest, json.settingsRequest, json.problems],
      [tokenRequest, settingsRequest, problems],
    );
    assert.equal(json.ok, false);
    assert.deepEqual((await act("create")).json.error, { code: "WRONG_SETTINGS", settings: json });
  });
}

test("Clerk is asked with the API version of the installed package", async () => {
  versions.length = 0;
  await call("/api/settings", { auth: token() });
  assert.deepEqual(versions, [SUPPORTED_FAPI_VERSION, SUPPORTED_FAPI_VERSION]);
});

test("checks 9 and 8: create with no creator, invite with no inviter, then report who joined", async () => {
  const { orgId } = (await act("create")).json;
  const [, created] = clerk.calls.find(([name]) => name === "createOrganization");
  assert.equal("createdBy" in created, false);
  assert.match(created.name, /^Maslow spike /);

  assert.deepEqual((await act("invite", { orgId, email: NEW_EMAIL })).json, { ok: true, status: "pending" });
  const invite = clerk.calls.find(([name]) => name === "createOrganizationInvitation")[1];
  assert.deepEqual(invite, {
    organizationId: orgId,
    emailAddress: NEW_EMAIL,
    role: "org:member",
    redirectUrl: `${origin}/index.html`,
  });
  assert.deepEqual((await act("report", { orgId })).json, {
    settings: GOOD_SETTINGS,
    roles: [],
    invitations: ["pending"],
    joined: [],
  });

  clerk.invitations[0].status = "accepted";
  clerk.members.get(orgId).push({ userId: "user_new", role: "org:member" });
  assert.deepEqual((await act("report", { orgId })).json, {
    settings: GOOD_SETTINGS,
    roles: ["org:member"],
    invitations: ["accepted"],
    joined: [{ newAccount: true, addressVerified: true }],
  });
});

test("the report reads Clerk's real reply shapes, through Clerk's own client", async () => {
  const org = { object: "organization", id: "org_1", private_metadata: { spike: MARK, startedBy: OWNER } };
  const invitation = {
    object: "organization_invitation",
    email_address: NEW_EMAIL,
    role: "org:member",
    status: "accepted",
    created_at: 1000,
  };
  const membership = {
    object: "organization_membership",
    role: "org:member",
    organization: org,
    public_user_data: { user_id: "user_new", identifier: NEW_EMAIL },
  };
  const address = {
    object: "email_address",
    email_address: NEW_EMAIL,
    verification: { status: "verified", strategy: "ticket" },
    linked_to: [],
  };
  const replies = {
    "/v1/organizations/org_1": org,
    "/v1/organizations/org_1/invitations": { data: [invitation], total_count: 1 },
    "/v1/organizations/org_1/memberships": { data: [membership], total_count: 1 },
    [`/v1/users/${OWNER}`]: { object: "user", id: OWNER, create_organization_enabled: false },
    "/v1/users/user_new": { object: "user", id: "user_new", created_at: 2000, email_addresses: [address] },
  };
  const missing = { errors: [{ code: "resource_not_found", message: "not found" }] };
  const asked = [];
  const real = createClerkClient({ secretKey, publishableKey, apiUrl: origin, telemetry: { disabled: true } });
  const app = createApp({ env, clerkApi: real });
  handler = (req, res) => {
    if (!req.url.startsWith("/v1/")) return app(req, res);
    const url = new URL(req.url, origin);
    asked.push(url);
    const reply = replies[url.pathname];
    res.writeHead(reply ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(reply ?? missing));
  };
  assert.deepEqual((await act("report", { orgId: "org_1" })).json, {
    settings: GOOD_SETTINGS,
    roles: ["org:member"],
    invitations: ["accepted"],
    joined: [{ newAccount: true, addressVerified: true }],
  });
  const list = asked.find(({ pathname }) => pathname.endsWith("/invitations"));
  assert.deepEqual(list.searchParams.getAll("status"), ["pending", "accepted", "revoked", "expired"]);
  assert.equal((await act("report", { orgId: "org_2" })).code, "NOT_A_SPIKE_ORG");
  delete replies["/v1/users/user_new"];
  const refused = await act("report", { orgId: "org_1" });
  assert.deepEqual(refused.json.error, {
    code: "CLERK_ERROR",
    clerkStatus: 404,
    clerkCode: "resource_not_found",
  });
});

test("an invitation can fall back to Clerk's own page, and needs an address", async () => {
  const { orgId } = (await act("create")).json;
  await act("invite", { orgId, email: NEW_EMAIL, hosted: true });
  assert.equal("redirectUrl" in clerk.calls.at(-1)[1], false);
  for (const email of ["", "nope", undefined, ["a@b.co"]]) {
    assert.equal((await act("invite", { orgId, email })).code, "BAD_EMAIL");
  }
});

test("check 11: Clerk's refusal comes back as a status and a code, without the address in its message", async () => {
  const { orgId } = (await act("create")).json;
  await act("invite", { orgId, email: NEW_EMAIL });
  const again = await act("invite", { orgId, email: NEW_EMAIL });
  assert.equal(again.status, 502);
  assert.deepEqual(again.json, { error: { code: "CLERK_ERROR", clerkStatus: 400, clerkCode: "duplicate_record" } });
});

test("check 10: both people end up in two organizations, as members only, and one can be deleted", async () => {
  const { orgId } = (await act("create")).json;
  clerk.members.get(orgId).push({ userId: "user_new", role: "org:member" });
  assert.deepEqual((await act("join", { orgId })).json, { ok: true, members: 2 });
  assert.deepEqual((await act("join", { orgId })).json, { ok: true, members: 2 }, "a second click changes nothing");
  const copy = (await act("copy", { orgId })).json;
  assert.equal(copy.members, 2);
  assert.deepEqual(
    clerk.members.get(copy.orgId).map((m) => [m.userId, m.role]),
    [
      ["user_new", "org:member"],
      [OWNER, "org:member"],
    ],
  );
  assert.equal((await act("delete", { orgId })).json.ok, true);
  assert.equal(clerk.orgs.has(orgId), false);
  assert.equal(clerk.orgs.has(copy.orgId), true);
  assert.equal(JSON.stringify(clerk.calls).includes("org:admin"), false);
});

test("broken JSON, unknown paths and surprises answer JSON and print nothing about the request", async () => {
  printed.length = 0;
  const broken = await call("/api/me", { method: "POST", auth: token(), body: `{"email":"${NEW_EMAIL}"` });
  assert.deepEqual([broken.status, broken.code], [400, "BAD_REQUEST"]);
  assert.equal((await call("/api/nowhere", { auth: token() })).status, 404);
  assert.equal((await call("/nowhere")).status, 404);
  clerk.organizations.createOrganization = async () => {
    throw new Error(`boom ${secretKey}`);
  };
  const boom = await act("create");
  assert.deepEqual([boom.status, boom.json], [500, { error: { code: "UNEXPECTED" } }]);
  assert.deepEqual(printed, ["unexpected error: Error"]);
});

test("no secret, token, address or signature was in any response, header or log line", () => {
  const everything = [...seen, ...printed].join("\n");
  assert.ok(seen.length > 100 && secrets.length > 50, "the earlier tests ran");
  for (const secret of secrets) assert.equal(everything.includes(secret), false);
});
