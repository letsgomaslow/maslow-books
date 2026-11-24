import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { isIsoDate } from "../dates.ts";
import { payeeAliases, payees } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { loadCompany, loadWritableCompany } from "../ledger/company-state.ts";
import { NotFoundError } from "../ledger/errors.ts";
import { rethrowWithoutParams } from "../ledger/scrub.ts";
import { US_STATES, type UsState } from "../profile/fields.ts";
import { payeeKey } from "../rules/suggest.ts";
import { type PayeeField, PayeeFieldError } from "./errors.ts";
import { ENTITY_TYPES, type EntityType, maskTin, normalizeTin, TIN_TYPES, type TinType } from "./tin.ts";

/** A payee as it leaves the engine: the TIN only masked (`revealTin` is the one way to read it). */
export interface PayeeView {
  id: string;
  name: string;
  is1099: boolean;
  entityType: EntityType | null;
  legalServices: boolean;
  tinType: TinType | null;
  tinMasked: string | null;
  w9ReceivedOn: string | null;
  addressStreet: string | null;
  addressCity: string | null;
  addressState: UsState | null;
  addressZip: string | null;
  email: string | null;
  archived: boolean;
  /** The payee keys (`payeeKey` of a bank row's text) whose payments are this payee's. */
  aliasKeys: string[];
}

/**
 * A payee to create (no `id`) or update. Optional fields left out keep their value (on create: null, or false for
 * `legalServices` and `archived`; ruling F16). `tin`: undefined keeps it, null clears it. `aliasKeys` replaces the set.
 */
export interface PayeeInput {
  id?: string;
  name: string;
  is1099: boolean;
  entityType?: EntityType | null;
  legalServices?: boolean;
  tinType?: TinType | null;
  tin?: string | null;
  w9ReceivedOn?: string | null;
  addressStreet?: string | null;
  addressCity?: string | null;
  addressState?: string | null;
  addressZip?: string | null;
  email?: string | null;
  archived?: boolean;
  aliasKeys: string[];
}

type PayeeRow = typeof payees.$inferSelect;
type PayeeValues = Omit<PayeeRow, "id" | "companyId" | "createdAt">;

const EMPTY: PayeeValues = {
  name: "",
  is1099: false,
  entityType: null,
  legalServices: false,
  tinType: null,
  tin: null,
  w9ReceivedOn: null,
  addressStreet: null,
  addressCity: null,
  addressState: null,
  addressZip: null,
  email: null,
  archived: false,
};

const toView = (row: Pick<PayeeRow, "id"> & PayeeValues, aliasKeys: string[]): PayeeView => ({
  id: row.id,
  name: row.name,
  is1099: row.is1099,
  entityType: row.entityType,
  legalServices: row.legalServices,
  tinType: row.tinType,
  tinMasked: maskTin(row.tin, row.tinType),
  w9ReceivedOn: row.w9ReceivedOn,
  addressStreet: row.addressStreet,
  addressCity: row.addressCity,
  addressState: row.addressState,
  addressZip: row.addressZip,
  email: row.email,
  archived: row.archived,
  aliasKeys,
});

/** Every payee's alias keys, sorted, by payee id. */
export async function aliasesByPayee(db: DbOrTx, companyId: string): Promise<Map<string, string[]>> {
  const rows = await db
    .select({ payeeId: payeeAliases.payeeId, key: payeeAliases.aliasKey })
    .from(payeeAliases)
    .where(eq(payeeAliases.companyId, companyId))
    .orderBy(asc(payeeAliases.aliasKey));
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.payeeId, [...(out.get(r.payeeId) ?? []), r.key]);
  return out;
}

/** The company's payees (archived included), by name; TINs masked. */
export async function listPayees(db: DbOrTx, companyId: string): Promise<PayeeView[]> {
  await loadCompany(db, companyId);
  const rows = await db
    .select()
    .from(payees)
    .where(eq(payees.companyId, companyId))
    .orderBy(asc(payees.name), asc(payees.id));
  const aliases = await aliasesByPayee(db, companyId);
  return rows.map((r) => toView(r, aliases.get(r.id) ?? []));
}

async function loadPayee(db: DbOrTx, companyId: string, id: string): Promise<PayeeRow> {
  const [row] = await db
    .select()
    .from(payees)
    .where(and(eq(payees.companyId, companyId), eq(payees.id, id)));
  if (!row) throw new NotFoundError(`Payee ${id} not found`);
  return row;
}

const MAX_TEXT = 200;
const blank = (v: string | null | undefined): string | null => (v == null || v.trim() === "" ? null : v.trim());

function invalid(field: PayeeField, message: string): never {
  throw new PayeeFieldError(field, "INVALID_FIELD", message);
}

function text(field: PayeeField, v: string | null): string | null {
  if (v !== null && v.length > MAX_TEXT) invalid(field, `Must be ${MAX_TEXT} characters or fewer`);
  return v;
}

function oneOf<T extends string>(field: PayeeField, list: readonly T[], v: string | null, message: string): T | null {
  if (v === null) return null;
  if (!(list as readonly string[]).includes(v)) invalid(field, message);
  return v as T;
}

/** The checked value of each optional text field the input names (undefined = not named: keep). */
function patchFields(input: PayeeInput): Partial<PayeeValues> {
  const out: Partial<PayeeValues> = {};
  const has = <K extends keyof PayeeInput>(k: K): boolean => input[k] !== undefined;
  if (has("entityType"))
    out.entityType = oneOf("entityType", ENTITY_TYPES, blank(input.entityType), "Choose an entity type");
  if (has("tinType")) out.tinType = oneOf("tinType", TIN_TYPES, blank(input.tinType), "Choose SSN or EIN");
  if (has("w9ReceivedOn")) {
    const d = blank(input.w9ReceivedOn);
    if (d !== null && !isIsoDate(d)) invalid("w9ReceivedOn", "Enter a real date as YYYY-MM-DD");
    out.w9ReceivedOn = d;
  }
  if (has("addressStreet")) out.addressStreet = text("addressStreet", blank(input.addressStreet));
  if (has("addressCity")) out.addressCity = text("addressCity", blank(input.addressCity));
  if (has("addressState")) {
    out.addressState = oneOf(
      "addressState",
      US_STATES,
      blank(input.addressState)?.toUpperCase() ?? null,
      "Choose a US state",
    );
  }
  if (has("addressZip")) {
    const zip = blank(input.addressZip);
    if (zip !== null && !/^\d{5}(-\d{4})?$/.test(zip)) invalid("addressZip", "ZIP must be 5 digits, or ZIP+4");
    out.addressZip = zip;
  }
  if (has("email")) {
    const email = text("email", blank(input.email));
    if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid("email", "Enter an email address");
    out.email = email;
  }
  return out;
}

/** A stored row's editable values. */
function valuesOf(row: PayeeRow): PayeeValues {
  const { id: _id, companyId: _company, createdAt: _created, ...values } = row;
  return values;
}

/** The next row: the current one (or the defaults) with the input's named fields, the TIN checked against its type. */
function nextValues(current: PayeeValues, input: PayeeInput): PayeeValues {
  const name = blank(input.name);
  if (name === null) invalid("name", "Enter the payee's name");
  if (name.length > MAX_TEXT) invalid("name", `Must be ${MAX_TEXT} characters or fewer`);
  const next: PayeeValues = { ...current, ...patchFields(input), name, is1099: input.is1099 };
  if (input.legalServices !== undefined) next.legalServices = input.legalServices;
  if (input.archived !== undefined) next.archived = input.archived;
  // A TIN is stored with its type: a new TIN, or a kept one under a new type, must fit that type.
  const tin = input.tin === undefined ? current.tin : blank(input.tin);
  next.tin = tin === null ? null : normalizeTin(tin, next.tinType);
  return next;
}

/** The input's keys as stored (`payeeKey`), deduplicated and sorted; `INVALID_FIELD` for one with no words. */
function aliasKeysOf(input: PayeeInput): string[] {
  const keys = input.aliasKeys.map((k) => payeeKey(k));
  if (keys.some((k) => k === "")) invalid("aliasKeys", "A payee key needs at least one letter or number");
  return [...new Set(keys)].sort();
}

/** `ALIAS_TAKEN` when another payee of the company already has one of `keys`. */
async function assertAliasesFree(tx: Tx, companyId: string, payeeId: string, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const [taken] = await tx
    .select({ key: payeeAliases.aliasKey, name: payees.name })
    .from(payeeAliases)
    .innerJoin(payees, eq(payees.id, payeeAliases.payeeId))
    .where(
      and(
        eq(payeeAliases.companyId, companyId),
        inArray(payeeAliases.aliasKey, keys),
        ne(payeeAliases.payeeId, payeeId),
      ),
    )
    .limit(1);
  if (taken) {
    throw new PayeeFieldError("aliasKeys", "ALIAS_TAKEN", `"${taken.key}" already belongs to ${taken.name}`);
  }
}

/** The row and its aliases, written; a failed query is rethrown without its parameters (they hold the TIN). */
async function writePayee(tx: Tx, companyId: string, id: string, values: PayeeValues, keys: string[], isNew: boolean) {
  try {
    if (isNew) await tx.insert(payees).values({ id, companyId, ...values });
    else
      await tx
        .update(payees)
        .set(values)
        .where(and(eq(payees.companyId, companyId), eq(payees.id, id)));
    await tx.delete(payeeAliases).where(and(eq(payeeAliases.companyId, companyId), eq(payeeAliases.payeeId, id)));
    if (keys.length > 0) {
      await tx.insert(payeeAliases).values(keys.map((aliasKey) => ({ companyId, payeeId: id, aliasKey })));
    }
  } catch (e) {
    rethrowWithoutParams(e, "the payee");
  }
}

/**
 * Create or update a payee and its alias keys. Fields are checked first (`PayeeFieldError` naming the field;
 * `INVALID_TIN` never echoes the TIN). The mirror is read-only (`READ_ONLY_COMPANY`); closed years don't matter (a
 * payee is not journal data). One transaction, audited `payee.save` with the TIN masked. Returns the saved view.
 */
export async function savePayee(db: DbOrTx, companyId: string, input: PayeeInput, actor: string): Promise<PayeeView> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const current = input.id === undefined ? null : await loadPayee(tx, companyId, input.id);
    const values = nextValues(current ? valuesOf(current) : EMPTY, input);
    const keys = aliasKeysOf(input);
    const id = current?.id ?? crypto.randomUUID();
    await assertAliasesFree(tx, companyId, id, keys);
    const before = current ? toView(current, (await aliasesByPayee(tx, companyId)).get(id) ?? []) : null;
    await writePayee(tx, companyId, id, values, keys, current === null);
    const after = toView({ id, ...values }, keys);
    await writeAudit(tx, companyId, { actor, action: "payee.save", entityType: "payee", entityId: id, before, after });
    return after;
  });
}

/**
 * The payee's full TIN, for the owner who asked to see it (NOT_FOUND for an unknown payee or one with no TIN).
 * Audited `payee.reveal_tin`, with only the masked TIN.
 */
export async function revealTin(
  db: DbOrTx,
  companyId: string,
  payeeId: string,
  actor: string,
): Promise<{ tin: string }> {
  return db.transaction(async (tx) => {
    await loadCompany(tx, companyId);
    const row = await loadPayee(tx, companyId, payeeId);
    if (row.tin === null) throw new NotFoundError(`Payee ${payeeId} has no TIN on file`);
    await writeAudit(tx, companyId, {
      actor,
      action: "payee.reveal_tin",
      entityType: "payee",
      entityId: payeeId,
      after: { tinMasked: maskTin(row.tin, row.tinType) },
    });
    return { tin: row.tin };
  });
}
