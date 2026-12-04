// Throwaway test app: does Clerk work with Express 5 on Vercel? Deleted once the report is written.
// It is public, so: nothing secret is returned or logged, and every change in Clerk needs a signed-in person and an
// organization that this app made for that same person.
import { createHmac, createPublicKey } from "node:crypto";
import { clerkMiddleware, createClerkClient, getAuth } from "@clerk/express";
import { verifyWebhook } from "@clerk/express/webhooks";
import express from "express";

export const MARK = "clerk-vercel-spike";
const MEMBER = "org:member";

const isOrigin = (value) => {
  try {
    const url = new URL(value);
    return url.origin === value && (url.protocol === "https:" || url.hostname === "127.0.0.1");
  } catch {
    return false;
  }
};
// Clerk's own address for this application is written into the publishable key.
const clerkAddress = (publishableKey) =>
  Buffer.from(publishableKey.split("_")[2] ?? "", "base64")
    .toString()
    .replace(/\$$/, "");
const isPublicKey = (value) => {
  const der = Buffer.from(value.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, "").replace(/\\n|\s/g, ""), "base64");
  try {
    return createPublicKey({ key: der, format: "der", type: "spki" }).asymmetricKeyType === "rsa";
  } catch {
    return false;
  }
};
const listOf = (value) =>
  value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

// Each variable and the shape it must have. The shape stops a secret pasted in the wrong box from being published.
const VARIABLES = {
  APP_ORIGINS: (value) => listOf(value).every(isOrigin),
  CLERK_PUBLISHABLE_KEY: (value) => /^pk_test_/.test(value) && /^[a-z0-9.-]+\.accounts\.dev$/.test(clerkAddress(value)),
  CLERK_SECRET_KEY: (value) => /^sk_test_\w+$/.test(value),
  CLERK_JWT_KEY: isPublicKey,
  CLERK_WEBHOOK_SIGNING_SECRET: (value) => /^whsec_[\w=+/-]+$/.test(value),
};

const deny = (res, status, code, extra = {}) => res.status(status).json({ error: { code, ...extra } });
const plain = (value, pattern) => (typeof value === "string" && pattern.test(value) ? value : "unknown");

function signWebhook(secret, body) {
  const id = `msg_selfcheck${Date.now()}`;
  const at = String(Math.floor(Date.now() / 1000));
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const signature = createHmac("sha256", key).update(`${id}.${at}.${body}`).digest("base64");
  return { "svix-id": id, "svix-timestamp": at, "svix-signature": `v1,${signature}` };
}

function webhookRoute(signingSecret) {
  return async (req, res) => {
    let event;
    try {
      event = await verifyWebhook(req, { signingSecret });
    } catch {
      return deny(res, 400, "BAD_SIGNATURE");
    }
    const type = plain(event.type, /^[\w.]{1,80}$/);
    const id = plain(req.get("svix-id"), /^\w{1,80}$/);
    const happened = Number.isFinite(event.timestamp) ? new Date(event.timestamp).toISOString() : "unknown";
    console.log(`webhook event=${type} id=${id} received=${new Date().toISOString()} happened=${happened}`);
    res.json({ ok: true });
  };
}

// Nothing gets past here without a listed origin (when the browser sends one) and a session token in the header.
function originAndBearer(origins) {
  return (req, res, next) => {
    if (req.headers.origin && !origins.includes(req.headers.origin)) return deny(res, 403, "FORBIDDEN_ORIGIN");
    if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(req.headers.authorization ?? "")) return deny(res, 401, "NO_TOKEN");
    delete req.headers.cookie; // Clerk also accepts its cookie, and it must never be what lets a request in.
    next();
  };
}

function signedIn(req, res, next) {
  const reason = res.getHeader("x-clerk-auth-reason");
  for (const name of res.getHeaderNames()) if (name.startsWith("x-clerk-")) res.removeHeader(name);
  req.userId = getAuth(req).userId;
  if (!req.userId) return deny(res, 401, "BAD_TOKEN", { reason: plain(reason, /^[\w-]{1,80}$/) });
  next();
}

// Real requests through Vercel to this app's own address: a browser can't send a false Origin, and only the server
// can sign a webhook body with odd spacing.
function selfCheckRoute(appOrigin, signingSecret) {
  const ask = async (path, init) => {
    try {
      const res = await fetch(appOrigin + path, { redirect: "manual", signal: AbortSignal.timeout(10_000), ...init });
      const json = await res.json().catch(() => ({ error: { code: "NOT_OUR_JSON" } }));
      return { status: res.status, code: json.error?.code ?? null };
    } catch {
      return { status: null, code: "UNREACHABLE" };
    }
  };
  return async (req, res) => {
    const me = (origin) => ask("/api/me", { headers: { origin, authorization: req.headers.authorization } });
    const body = `{ "type" :"spike.odd_spacing",\n\t"data":  {"n": 1.0},"timestamp":${Date.now()} }`;
    const headers = { "content-type": "application/json", ...signWebhook(signingSecret, body) };
    const hook = (sent) => ask("/api/webhooks/clerk", { method: "POST", headers, body: sent });
    res.json({
      listedOrigin: await me(appOrigin),
      unlistedOrigin: await me("https://not-listed.example"),
      oddSpacing: await hook(body),
      changedByte: await hook(body.replace("1.0", "1.1")),
    });
  };
}

// One request to Clerk, described in words that are safe to show: the status and Clerk's error code, or how it failed.
async function askClerk(url, method, waitMs) {
  let status;
  let text;
  try {
    const res = await fetch(url, { method, redirect: "manual", signal: AbortSignal.timeout(waitMs) });
    status = res.status;
    text = await res.text();
  } catch (err) {
    const how = err?.name === "TimeoutError" ? "timed out" : "no answer";
    return { answer: status ? `${status}, then ${how}` : how };
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    // Left undefined, and reported by readField.
  }
  if (status === 200) return { answer: "200", ok: true, json };
  const code = plain(json?.errors?.[0]?.code, /^[a-z_]{1,60}$/);
  return { answer: code === "unknown" ? String(status) : `${status} ${code}` };
}

// A field from a reply, or a problem that names the field and never repeats what was in it.
function readField(reply, json, path, type) {
  if (json === undefined) return { problem: `${reply}: not JSON` };
  let value = json;
  let soFar = "";
  for (const key of path.split(".")) {
    value = value?.[key];
    soFar += soFar ? `.${key}` : key;
    if (value === undefined) return { problem: `${reply}: ${soFar} is missing` };
    if (value === null) return { problem: `${reply}: ${soFar} is null` };
    if (value === "") return { problem: `${reply}: ${soFar} is empty` };
  }
  const found = Array.isArray(value) ? "list" : typeof value;
  return found === type ? { value } : { problem: `${reply}: ${path} is a ${found}, not a ${type}` };
}

// Two switches in Clerk decide what checks 8 and 9 mean, and keep strangers out of this public app. The server reads
// them from Clerk itself each time, the way Clerk's own browser code does: a Development instance first hands out a
// token to anyone who asks, and then answers. Anything unreadable counts as wrong. `youCanCreate` is only for the
// record: it can be an exception made for one person.
function settingsReader(publishableKey, users, waitMs) {
  const base = `https://${clerkAddress(publishableKey)}/v1`;
  const version = "__clerk_api_version=2026-11-18"; // what the installed @clerk/shared uses
  return async (userId) => {
    const tokenReply = await askClerk(`${base}/dev_browser?${version}`, "POST", waitMs);
    const id = tokenReply.ok ? readField("token reply", tokenReply.json, "id", "string") : {};
    const url = `${base}/environment?${version}&__clerk_db_jwt=${encodeURIComponent(id.value)}`;
    const reply = id.value ? await askClerk(url, "GET", waitMs) : { answer: "not sent" };
    const field = (path, type) =>
      reply.ok ? readField("settings reply", reply.json, `user_settings.${path}`, type) : {};
    const mode = field("sign_up.mode", "string");
    if (mode.value && !["public", "restricted", "waitlist"].includes(mode.value)) {
      mode.problem = "settings reply: user_settings.sign_up.mode has a value we don't know";
      mode.value = undefined;
    }
    const creation = field("actions.create_organization", "boolean");
    return {
      ok: mode.value === "restricted" && creation.value === false,
      signUpMode: mode.value ?? "unknown",
      peopleCanCreate: creation.value ?? "unknown",
      youCanCreate: (await users.getUser(userId)).createOrganizationEnabled ?? "unknown",
      tokenRequest: tokenReply.answer,
      settingsRequest: reply.answer,
      problems: [...new Set([id, mode, creation].map(({ problem }) => problem).filter(Boolean))],
    };
  };
}

function orgRoutes({ organizations, users }, appOrigin, readSettings) {
  const router = express.Router();
  const create = (userId) =>
    organizations.createOrganization({
      name: `Maslow spike ${new Date().toISOString()}`,
      privateMetadata: { spike: MARK, startedBy: userId },
    });
  const membersOf = async (organizationId) =>
    (await organizations.getOrganizationMembershipList({ organizationId, limit: 20 })).data;

  // Nothing is made and nobody is invited or added while either switch is wrong. Deleting stays possible.
  router.use(["/create", "/invite", "/join", "/copy"], async (req, res, next) => {
    const settings = await readSettings(req.userId);
    if (!settings.ok) return deny(res, 409, "WRONG_SETTINGS", { settings });
    next();
  });

  router.post("/create", async (req, res) => {
    const org = await create(req.userId);
    res.json({ ok: true, orgId: org.id });
  });

  // Everything below acts on one organization, and only on one this app made for the person asking.
  router.use(async (req, res, next) => {
    const orgId = req.body?.orgId;
    if (typeof orgId !== "string" || !/^org_\w+$/.test(orgId)) return deny(res, 403, "NOT_A_SPIKE_ORG");
    const org = await organizations.getOrganization({ organizationId: orgId }).catch((err) => {
      if (err.status === 404) return null;
      throw err;
    });
    const { spike, startedBy } = org?.privateMetadata ?? {};
    if (spike !== MARK || startedBy !== req.userId) return deny(res, 403, "NOT_A_SPIKE_ORG");
    req.orgId = org.id;
    next();
  });

  router.post("/invite", async (req, res) => {
    const { email, hosted } = req.body;
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return deny(res, 400, "BAD_EMAIL");
    const invitation = await organizations.createOrganizationInvitation({
      organizationId: req.orgId,
      emailAddress: email,
      role: MEMBER,
      ...(hosted === true ? {} : { redirectUrl: `${appOrigin}/index.html` }),
    });
    res.json({ ok: true, status: invitation.status });
  });

  router.post("/report", async (req, res) => {
    const members = await membersOf(req.orgId);
    const { data: invitations } = await organizations.getOrganizationInvitationList({
      organizationId: req.orgId,
      status: ["pending", "accepted", "revoked", "expired"], // the docs don't say what leaving this out returns
      limit: 20,
    });
    const joined = [];
    for (const { publicUserData } of members) {
      const user = await users.getUser(publicUserData.userId);
      for (const invitation of invitations.filter(({ status }) => status === "accepted")) {
        const wanted = invitation.emailAddress.toLowerCase();
        const address = user.emailAddresses.find(({ emailAddress }) => emailAddress.toLowerCase() === wanted);
        if (!address) continue;
        joined.push({
          newAccount: user.createdAt > invitation.createdAt,
          addressVerified: address.verification?.status === "verified",
        });
      }
    }
    res.json({
      settings: await readSettings(req.userId),
      roles: members.map(({ role }) => role),
      invitations: invitations.map(({ status }) => status),
      joined,
    });
  });

  router.post("/join", async (req, res) => {
    const members = await membersOf(req.orgId);
    const already = members.some(({ publicUserData }) => publicUserData.userId === req.userId);
    if (!already) {
      await organizations.createOrganizationMembership({
        organizationId: req.orgId,
        userId: req.userId,
        role: MEMBER,
      });
    }
    res.json({ ok: true, members: members.length + (already ? 0 : 1) });
  });

  router.post("/copy", async (req, res) => {
    const members = await membersOf(req.orgId);
    const org = await create(req.userId);
    for (const { publicUserData } of members) {
      await organizations.createOrganizationMembership({
        organizationId: org.id,
        userId: publicUserData.userId,
        role: MEMBER,
      });
    }
    res.json({ ok: true, orgId: org.id, members: members.length });
  });

  router.post("/delete", async (req, res) => {
    const at = Date.now();
    await organizations.deleteOrganization(req.orgId);
    res.json({ ok: true, at });
  });
  return router;
}

// Codes only. Clerk's messages can contain an email address, and a JSON error can contain the body.
function onError(err, _req, res, _next) {
  if (err.clerkError === true) {
    return deny(res, 502, "CLERK_ERROR", {
      clerkStatus: Number.isInteger(err.status) ? err.status : null,
      clerkCode: plain(err.errors?.[0]?.code, /^\w{1,80}$/),
    });
  }
  if (err.status >= 400 && err.status < 500) return deny(res, err.status, "BAD_REQUEST");
  console.error(`unexpected error: ${plain(err.name, /^\w{1,40}$/)}`);
  deny(res, 500, "UNEXPECTED");
}

export function createApp({ env = process.env, clerkApi, clerkWaitMs = 10_000 } = {}) {
  const app = express();
  app.disable("x-powered-by");
  const names = Object.keys(VARIABLES);
  const value = Object.fromEntries(names.map((name) => [name, (env[name] ?? "").trim()]));
  const missing = names.filter((name) => !value[name]);
  const malformed = names.filter((name) => value[name] && !VARIABLES[name](value[name]));

  app.get("/api/health", (_req, res) => {
    const region = env.VERCEL_REGION ?? null;
    const mainAddress = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : null;
    res.json({ ok: true, node: process.version, region, now: Date.now(), mainAddress, missing, malformed });
  });
  if (missing.length + malformed.length > 0) {
    app.use((_req, res) => deny(res, 503, "NOT_SET_UP", { missing, malformed }));
    return app;
  }

  const origins = listOf(value.APP_ORIGINS);
  const keys = {
    publishableKey: value.CLERK_PUBLISHABLE_KEY,
    secretKey: value.CLERK_SECRET_KEY,
    jwtKey: value.CLERK_JWT_KEY,
  };
  const signingSecret = value.CLERK_WEBHOOK_SIGNING_SECRET;
  const clerkClient = createClerkClient({ ...keys, telemetry: { disabled: true } });

  app.get("/api/config", (_req, res) => {
    const otherOrigin = env.VERCEL_URL ? `https://${env.VERCEL_URL}` : null;
    res.json({ publishableKey: keys.publishableKey, appOrigin: origins[0], otherOrigin });
  });
  // The order is what Task 8 will use: raw webhook, our own guard, Clerk, then JSON.
  app.post("/api/webhooks/clerk", express.raw({ type: "application/json", limit: "1mb" }), webhookRoute(signingSecret));
  app.use("/api", originAndBearer(origins));
  app.use("/api", clerkMiddleware({ ...keys, clerkClient, authorizedParties: origins }), signedIn);
  app.use("/api", express.json({ limit: "100kb" }));

  app.all("/api/me", (req, res) => res.json({ ok: true, method: req.method, body: req.body ?? null }));
  app.post("/api/self-check", selfCheckRoute(origins[0], signingSecret));
  const clerk = clerkApi ?? clerkClient;
  const readSettings = settingsReader(keys.publishableKey, clerk.users, clerkWaitMs);
  app.get("/api/settings", async (req, res) => res.json(await readSettings(req.userId)));
  app.use("/api/orgs", orgRoutes(clerk, origins[0], readSettings));
  app.use((_req, res) => deny(res, 404, "NOT_FOUND"));
  app.use(onError);
  return app;
}

export default createApp();
