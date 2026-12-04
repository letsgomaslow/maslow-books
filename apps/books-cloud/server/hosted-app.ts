import type { BooksDb, FileStore, SecretStore } from "@maslow/books-core";
import { createApp, type RouteGroup } from "@maslow/books-local/server/app.ts";
import { access } from "@maslow/books-local/server/scope.ts";
import type { Express, RequestHandler } from "express";
import { hostedGuard } from "./guard.ts";
import { type IdentitySource, type Inviter, signIn } from "./identity.ts";
import { logFailure } from "./log.ts";
import { noFiles } from "./no-files.ts";
import { myCompanyRoutes } from "./routes/companies.ts";
import { meRoutes } from "./routes/me.ts";
import { peopleRoutes } from "./routes/people.ts";
import { memberScope } from "./scope.ts";

/** The groups the hosted app can mount. The local one is never among them. */
export type HostedGroup = Exclude<RouteGroup, "local">;

export interface HostedOptions {
  /** The addresses our own pages are served from, as a browser sends them in `Origin`. */
  origins: string[];
  identity: IdentitySource;
  inviter: Inviter;
  /** The sign-in service's webhook. It checks its own signature and reads its own body. */
  webhook?: RequestHandler[];
  /** Default `core` only. */
  groups?: ReadonlySet<HostedGroup>;
  /** Default one that refuses every file. */
  store?: FileStore;
  secrets?: SecretStore;
  /** Needed by the `mercury` group, so that nothing reaches the real Mercury unless it was told to. */
  mercury?: { baseUrl: string; fetch?: typeof fetch };
}

function checkedGroups({ groups, mercury }: HostedOptions): ReadonlySet<RouteGroup> {
  const wanted: ReadonlySet<RouteGroup> = groups ?? new Set<RouteGroup>(["core"]);
  if (wanted.has("local")) throw new Error("The hosted app never mounts the local group");
  if (wanted.has("mercury") && !mercury) throw new Error("The mercury group needs the mercury option");
  return wanted;
}

/**
 * The local app's routes for signed-in people, each in the businesses they belong to. The order is: webhook, guard,
 * identity, JSON body, routes, 404, errors. The local app's own list of businesses, demo, AI and data location are
 * replaced by `unscoped`, and it gets no `.env` path and no AI provider.
 */
export function createHostedApp(db: BooksDb, o: HostedOptions): Express {
  const { identity, inviter, webhook } = o;
  return createApp(db, {
    beforeBody: (app) => {
      if (webhook) app.post("/api/webhooks/clerk", access("webhook"), ...webhook);
    },
    guard: [hostedGuard(o.origins), ...identity.middleware, signIn(identity)],
    unscoped: (d) => [
      ["/api", meRoutes()],
      ["/api", myCompanyRoutes(d, identity)],
    ],
    scope: memberScope,
    scopedExtras: (d) => [peopleRoutes(d, inviter)],
    groups: checkedGroups(o),
    store: o.store ?? noFiles,
    secrets: o.secrets,
    mercury: o.mercury && { baseUrl: o.mercury.baseUrl, fetch: o.mercury.fetch },
    logError: logFailure,
  });
}
