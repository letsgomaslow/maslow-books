import type { Response } from "express";

/** JSON replacer: bigint cents become integer strings (JSON has no bigint, and numbers lose exactness past 2^53). */
export const bigintToString = (_key: string, value: unknown): unknown =>
  typeof value === "bigint" ? value.toString() : value;

export function sendJson(res: Response, body: unknown, status = 200): void {
  res.status(status).type("application/json").send(JSON.stringify(body, bigintToString));
}
