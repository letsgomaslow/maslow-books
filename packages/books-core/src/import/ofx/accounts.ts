/**
 * Which account a bank's file (OFX) belongs to, remembered in `import_profiles` under an `ofx:`-prefixed signature
 * (ruling R6). Only a hash of the statement kind and account number is stored, with the last 4; the number itself is
 * not written out. The hash is plain sha256 with no key, so it is a lookup key, not a protection: with the last 4
 * beside it, anyone with a copy of the books can recover a 10–12 digit number by guessing. Keying it (an HMAC with a
 * per-install or per-company secret) is backlog.
 */
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { importBatches, importProfiles } from "../../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "../../ledger/audit.ts";
import type { OfxAccount, StatementKind } from "../types.ts";

/** A CSV header signature is bare hex, so `findProfile` can never return one of these. */
const SIGNATURE_PREFIX = "ofx:";

/** R7: the key is the statement kind and the account id (trimmed, upper-cased), never the institution. */
export function ofxAcctKey(kind: StatementKind, acctId: string): string {
  return createHash("sha256").update(`${kind}|${acctId.trim().toUpperCase()}`).digest("hex");
}

const signatureOf = (key: string): string => `${SIGNATURE_PREFIX}${key}`;

/**
 * Upserts the "ofx:<key>" profile for (company, account); audited "importProfile.ofxAccount". Returns its id.
 * Called only from createBatch, inside its transaction (R6).
 */
export async function rememberOfxAccount(
  tx: Tx,
  companyId: string,
  sourceAccountId: string,
  account: OfxAccount,
  actor: string,
): Promise<string> {
  const headerSignature = signatureOf(account.key);
  const mapping = { kind: "ofx", last4: account.last4, acctType: account.acctType };
  const where = and(
    eq(importProfiles.companyId, companyId),
    eq(importProfiles.headerSignature, headerSignature),
    eq(importProfiles.sourceAccountId, sourceAccountId),
  );
  const [existing] = await tx.select().from(importProfiles).where(where);
  const values = { mapping, lastUsedAt: new Date() };
  const [saved] = existing
    ? await tx.update(importProfiles).set(values).where(eq(importProfiles.id, existing.id)).returning()
    : await tx
        .insert(importProfiles)
        .values({ companyId, sourceAccountId, headerSignature, ...values })
        .returning();
  if (!saved) throw new Error("bank file account was not saved");
  await writeAudit(tx, companyId, {
    actor,
    action: "importProfile.ofxAccount",
    entityType: "import_profile",
    entityId: saved.id,
    before: existing ? { mapping: existing.mapping } : null,
    after: { sourceAccountId, mapping },
  });
  return saved.id;
}

/** The account a key is confirmed for (a posted batch carries one of its profiles), or null. */
export async function confirmedAccountOf(db: DbOrTx, companyId: string, key: string): Promise<string | null> {
  const [hit] = await db
    .select({ accountId: importBatches.sourceAccountId })
    .from(importProfiles)
    .innerJoin(importBatches, eq(importBatches.profileId, importProfiles.id))
    .where(
      and(
        eq(importProfiles.companyId, companyId),
        eq(importProfiles.headerSignature, signatureOf(key)),
        eq(importBatches.companyId, companyId),
        eq(importBatches.status, "posted"),
        eq(importBatches.format, "ofx"),
      ),
    )
    .orderBy(desc(importBatches.postedAt), desc(importBatches.createdAt))
    .limit(1);
  return hit?.accountId ?? null;
}
