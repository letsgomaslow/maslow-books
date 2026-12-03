import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { STARTER_CHART } from "../chart/starter.ts";
import type { BooksDb } from "../db/client.ts";
import { companies, companyMembers, ledgers } from "../db/schema.ts";
import { normalizeEmail } from "../members/email.ts";
import type { Role } from "../members/roles.ts";
import { type DbOrTx, type Tx, withRole, writeAudit } from "./audit.ts";
import { loadWritableCompany } from "./company-state.ts";
import { NotFoundError } from "./errors.ts";

/** The two equity ledgers every balance sheet needs; Mercury's chart carries the same purposes. */
const EARNINGS_LEDGERS = [
  { sortCode: "80200", name: "Retained Earnings", requiredPurpose: "retainedEarnings" },
  { sortCode: "80300", name: "Current Year Earnings", requiredPurpose: "currentYearEarnings" },
] as const;

export interface CreateCompanyInput {
  name: string;
  booksStartDate: string;
  kind?: "working" | "mirror";
  /**
   * `system` (default; the Mercury importer and CLI): only the two earnings ledgers, which the importer adopts.
   * `starter`: the starter chart for a new business (`STARTER_CHART`).
   */
  chart?: "starter" | "system";
  isDemo?: boolean;
  /** Set by the CLI on the companies it imports Mercury exports into, so it finds them after a rename. */
  mercuryRole?: "working" | "mirror";
  /** The signed-in person who creates it (hosted only): its first owner. The local app has no members. */
  owner?: { userId: string; email: string; displayName: string | null };
}

type Owner = NonNullable<CreateCompanyInput["owner"]>;

/** The new business's owner, who has joined already; audited `member.join`. */
async function insertOwner(tx: Tx, companyId: string, { userId, displayName, ...owner }: Owner): Promise<void> {
  const id = crypto.randomUUID();
  const email = normalizeEmail(owner.email);
  const joined = { clerkUserId: userId, joinedAt: sql`now()` };
  await tx.insert(companyMembers).values({ id, companyId, email, displayName, role: "owner", ...joined });
  await writeAudit(tx, companyId, {
    actor: withRole(userId, "owner"),
    action: "member.join",
    entityType: "member",
    entityId: id,
    after: { email, role: "owner" },
  });
}

async function seedSystemChart(tx: Tx, companyId: string): Promise<void> {
  await tx.insert(ledgers).values(
    EARNINGS_LEDGERS.map((l) => ({
      ...l,
      id: crypto.randomUUID(),
      companyId,
      type: "equity" as const,
      subType: "retainedEarnings",
      normalSide: "credit" as const,
      isRequired: true,
    })),
  );
}

/** Inserts the starter chart; parents (by code) are set once every row exists. */
async function seedStarterChart(tx: Tx, companyId: string): Promise<void> {
  const ids = new Map(STARTER_CHART.map((l) => [l.sortCode, crypto.randomUUID()]));
  await tx.insert(ledgers).values(
    STARTER_CHART.map(({ parentCode: _parent, ...l }) => ({
      ...l,
      id: ids.get(l.sortCode) ?? crypto.randomUUID(),
      companyId,
      isRequired: l.isRequired ?? false,
      reportCashFlow: l.reportCashFlow ?? false,
    })),
  );
  for (const l of STARTER_CHART) {
    if (!l.parentCode) continue;
    await tx
      .update(ledgers)
      .set({ parentId: ids.get(l.parentCode) })
      .where(eq(ledgers.id, ids.get(l.sortCode) ?? ""));
  }
}

/**
 * Create a company and seed its chart in one transaction, audited `company.create` by `actor`. The default
 * `system` chart holds only the retained-earnings and current-year-earnings ledgers (the balance sheet throws
 * without them; the importer adopts these instead of adding duplicates); `starter` seeds `STARTER_CHART`. With an
 * `owner`, their member row is written with it, so a hosted business never exists without one.
 */
export async function createCompany(db: BooksDb, input: CreateCompanyInput, actor = "system"): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  const kind = input.kind ?? "working";
  const chart = input.chart ?? "system";
  await db.transaction(async (tx) => {
    await tx.insert(companies).values({
      id,
      name: input.name,
      booksStartDate: input.booksStartDate,
      kind,
      isDemo: input.isDemo ?? false,
      mercuryRole: input.mercuryRole ?? null,
      // The Mercury companies (CLI, imports) are set up already: they never go through the onboarding wizard.
      onboardedAt: input.mercuryRole ? new Date() : null,
    });
    await (chart === "starter" ? seedStarterChart(tx, id) : seedSystemChart(tx, id));
    await writeAudit(tx, id, {
      actor,
      action: "company.create",
      entityType: "company",
      entityId: id,
      after: { name: input.name, booksStartDate: input.booksStartDate, kind, chart, isDemo: input.isDemo ?? false },
    });
    if (input.owner) await insertOwner(tx, id, input.owner);
  });
  return { id };
}

export interface CompanySummary {
  id: string;
  name: string;
  kind: "working" | "mirror";
  closeDate: string | null;
  /** Years up to this date have filed tax returns and can't be reopened; null until the owner sets it. */
  taxesFiledThrough: string | null;
  booksStartDate: string;
  /** A sample business (demo mode). */
  isDemo: boolean;
  /** When onboarding finished (an ISO timestamp in JSON); null while the business is being set up. */
  onboardedAt: Date | null;
}

const SUMMARY = {
  id: companies.id,
  name: companies.name,
  kind: companies.kind,
  closeDate: companies.closeDate,
  taxesFiledThrough: companies.taxesFiledThrough,
  booksStartDate: companies.booksStartDate,
  isDemo: companies.isDemo,
  onboardedAt: companies.onboardedAt,
};

/** Real (non-demo) working books first, then demos, then the mirror; then by name. */
const LIST_ORDER = [
  sql`case when ${companies.kind} = 'mirror' then 2 when ${companies.isDemo} then 1 else 0 end`,
  asc(companies.name),
  asc(companies.id),
];

/** Every company, whoever asks: the local app's list. The hosted app's is `listCompaniesFor`. */
export async function listCompanies(db: DbOrTx): Promise<CompanySummary[]> {
  return db
    .select(SUMMARY)
    .from(companies)
    .orderBy(...LIST_ORDER);
}

/** The businesses the person is an active member of, each with their role, in the same order. */
export async function listCompaniesFor(db: DbOrTx, userId: string): Promise<(CompanySummary & { role: Role })[]> {
  return db
    .select({ ...SUMMARY, role: companyMembers.role })
    .from(companyMembers)
    .innerJoin(companies, eq(companies.id, companyMembers.companyId))
    .where(and(eq(companyMembers.clerkUserId, userId), isNull(companyMembers.revokedAt)))
    .orderBy(...LIST_ORDER);
}

async function companySummary(db: DbOrTx, companyId: string): Promise<CompanySummary> {
  const [row] = await db.select(SUMMARY).from(companies).where(eq(companies.id, companyId));
  if (!row) throw new NotFoundError(`Company ${companyId} not found`);
  return row;
}

/** A company name as stored: trimmed, 1–120 characters. */
export class CompanyNameError extends Error {
  readonly code = "INVALID_NAME";
  constructor() {
    super("A business name must be 1–120 characters");
    this.name = "CompanyNameError";
  }
}

export function normalizeCompanyName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 120) throw new CompanyNameError();
  return trimmed;
}

/**
 * Rename a company (its display name), audited `company.rename` with the names before and after. The mirror
 * keeps Mercury's name (READ_ONLY_COMPANY). The CLI finds its companies by `mercury_role`, so it keeps working.
 */
export async function renameCompany(
  db: DbOrTx,
  companyId: string,
  name: string,
  actor: string,
): Promise<CompanySummary> {
  const next = normalizeCompanyName(name);
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const before = await companySummary(tx, companyId);
    if (before.name !== next) {
      await tx.update(companies).set({ name: next }).where(eq(companies.id, companyId));
      await writeAudit(tx, companyId, {
        actor,
        action: "company.rename",
        entityType: "company",
        entityId: companyId,
        before: { name: before.name },
        after: { name: next },
      });
    }
    return { ...before, name: next };
  });
}

/** Marks onboarding finished, once: a second call changes nothing. Audited `company.onboarded`. */
export async function completeOnboarding(db: BooksDb, companyId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const company = await companySummary(tx, companyId);
    if (company.onboardedAt !== null) return;
    const [row] = await tx
      .update(companies)
      .set({ onboardedAt: sql`now()` })
      .where(eq(companies.id, companyId))
      .returning({ onboardedAt: companies.onboardedAt });
    await writeAudit(tx, companyId, {
      actor,
      action: "company.onboarded",
      entityType: "company",
      entityId: companyId,
      after: { onboardedAt: row?.onboardedAt?.toISOString() ?? null },
    });
  });
}
