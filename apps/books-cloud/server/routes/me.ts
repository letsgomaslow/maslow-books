import { sendJson } from "@maslow/books-local/server/json.ts";
import { access } from "@maslow/books-local/server/scope.ts";
import { Router } from "express";
import { identityOf, requireSignedIn } from "../identity.ts";

/** `GET /me`: who the token belongs to. */
export function meRoutes(): Router {
  const router = Router();
  router.get("/me", access("signedIn"), requireSignedIn, (_req, res) => {
    sendJson(res, { userId: identityOf(res).userId });
  });
  return router;
}
