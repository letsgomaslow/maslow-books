import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useRef, useState } from "react";
import { useBooksStartDate, useBusinessProfile, useCreateCompany } from "../../api/hooks";
import { queryKeys } from "../../api/keys";
import { useBooksApi, useCompany } from "../../api/provider";
import type {
  BooksStartDateStatus,
  BusinessProfile,
  BusinessProfilePatch,
  Company,
  TaxClassification,
} from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { ErrorAlert } from "../../components/ErrorAlert";
import { BusinessNameField, businessNameProblem, defaultBooksStart } from "../../components/shell/CreateBusinessDialog";
import { useSwitchCompany } from "../../components/shell/companySwitch";
import { isIsoDate } from "../../format/date";
import { TAX_CLASSIFICATION_LABELS } from "../settings/businessProfile";
import { StepFooter, StepHeading, useGoToStep } from "./parts";

/** The profile's options, with "Not sure" spelled as an answer you can give now. */
const TAX_OPTIONS = (Object.entries(TAX_CLASSIFICATION_LABELS) as [TaxClassification, string][]).map(
  ([value, label]): [TaxClassification, string] => [value, value === "unknown" ? "Not sure yet" : label],
);

const START_HINT = "The first day you want in your books. Usually Jan 1 of the year you're working on.";

interface Draft {
  name: string;
  start: string;
  tax: TaxClassification | null;
}

type Problems = Partial<Record<keyof Draft, string>>;

function problemsOf(d: Draft): Problems {
  const p: Problems = {};
  const name = businessNameProblem(d.name);
  if (name) p.name = name;
  if (!isIsoDate(d.start)) p.start = "Choose the first day these books cover";
  if (d.tax === null) p.tax = "Choose one, or Not sure yet";
  return p;
}

/** The profile fields step 1 sets: the classification, and the legal name while it is unset or still the old name. */
function profilePatch(d: Draft, profile: BusinessProfile | null, oldName: string | null): BusinessProfilePatch {
  const patch: BusinessProfilePatch = { taxClassification: d.tax };
  const legal = profile?.legalName ?? null;
  if (legal === null || legal === oldName) patch.legalName = d.name.trim();
  return patch;
}

/**
 * Creates the business (first time), or renames it and moves its start date (only while that may change), then saves
 * its legal name and classification. The calls take the
 * business's id explicitly: the switch to a new business lands after this resolves.
 */
function useSaveBusiness(company: Company | null, profile: BusinessProfile | null, start: BooksStartDateStatus | null) {
  const api = useBooksApi();
  const qc = useQueryClient();
  const create = useCreateCompany();
  const switchCompany = useSwitchCompany();
  const go = useGoToStep();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // A business created by an attempt whose profile save then failed: a retry updates it, never creates another.
  const created = useRef<Company | null>(null);
  const run = async (d: Draft) => {
    const name = d.name.trim();
    const existing = company ?? created.current;
    let target = existing;
    if (target === null) {
      target = await create.mutateAsync({ name, booksStartDate: d.start });
      created.current = target;
    } else {
      if (target.name !== name) await api.renameCompany(target.id, name);
      if (start?.changeable && start.booksStartDate !== d.start) await api.setBooksStartDate(target.id, d.start);
    }
    await api.updateBusinessProfile(target.id, profilePatch(d, profile, existing?.name ?? null));
    await Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.company(target.id) }),
      qc.invalidateQueries({ queryKey: queryKeys.companies() }),
    ]);
    return target;
  };
  const save = async (d: Draft) => {
    setError(null);
    setPending(true);
    const saved = await run(d).catch((e: unknown) => {
      setError(e instanceof Error ? e.message : "Unknown error");
      return null;
    });
    setPending(false);
    if (!saved) return;
    if (company?.id === saved.id) go("details");
    else switchCompany(saved.id, () => go("details"));
  };
  return { save, error, pending };
}

function TaxChoice(props: {
  value: TaxClassification | null;
  problem?: string;
  onChange: (v: TaxClassification) => void;
}) {
  const id = useId();
  return (
    <fieldset
      className="mb-field mb-onboarding__choices"
      aria-describedby={props.problem ? `${id}-problem` : undefined}
    >
      <legend className="mb-field__label">Tax classification</legend>
      <div className="mb-accounts__kind-list">
        {TAX_OPTIONS.map(([value, label]) => (
          <label key={value} className="mb-accounts__kind">
            <input
              type="radio"
              name={id}
              checked={props.value === value}
              aria-invalid={props.problem ? true : undefined}
              onChange={() => props.onChange(value)}
            />
            {label}
          </label>
        ))}
      </div>
      {props.problem ? (
        <p id={`${id}-problem`} className="mb-field__problem">
          {props.problem}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * The business step 1 edits: the open one only while it is the untouched first-run business (a working business, not
 * the demo, whose setup hasn't finished). Otherwise, e.g. `/welcome` typed with the real books open, setup creates a
 * new business and leaves the open one alone (final review C I1, ruling FC-1).
 */
export function setupTarget(company: Company | null): Company | null {
  if (company?.kind !== "working" || company.isDemo || company.onboardedAt !== null) return null;
  return company;
}

/** Step 1: the business's name, the first day its books cover and how it files taxes. */
export function StepBusiness() {
  const target = setupTarget(useCompany().company);
  const profile = useBusinessProfile().data ?? null;
  const start = useBooksStartDate().data ?? null;
  return (
    <BusinessForm
      key={target?.id ?? "new"}
      company={target}
      profile={target ? profile : null}
      start={target ? start : null}
    />
  );
}

function BusinessForm(props: {
  company: Company | null;
  profile: BusinessProfile | null;
  start: BooksStartDateStatus | null;
}) {
  const { company, profile, start } = props;
  const [draft, setDraft] = useState<Draft>(() => ({
    name: company?.name ?? "",
    start: company?.booksStartDate ?? defaultBooksStart(),
    tax: null,
  }));
  const [tried, setTried] = useState(false);
  const saver = useSaveBusiness(company, profile, start);
  const tax = draft.tax ?? profile?.taxClassification ?? null;
  const problems = tried ? problemsOf({ ...draft, tax }) : {};
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.keys(problemsOf({ ...draft, tax })).length > 0 || saver.pending) return;
    void saver.save({ ...draft, tax });
  };
  return (
    <form className="mb-onboarding__form" onSubmit={submit} noValidate>
      <StepHeading
        title="Your business"
        lead="Three things to start the books. You can change them later in Settings."
      />
      <BusinessNameField
        value={draft.name}
        onChange={(name) => setDraft((d) => ({ ...d, name }))}
        problem={problems.name ?? null}
      />
      <DateField
        label="Books start date"
        value={draft.start}
        disabled={company !== null && start?.changeable !== true}
        hint={company && start?.reason ? start.reason : START_HINT}
        problem={problems.start ?? null}
        onChange={(start) => setDraft((d) => ({ ...d, start }))}
      />
      <TaxChoice value={tax} problem={problems.tax} onChange={(t) => setDraft((d) => ({ ...d, tax: t }))} />
      <ErrorAlert message={saver.error ? `Could not save the business: ${saver.error}` : null} />
      <StepFooter>
        <Button type="submit" variant="primary" size="lg" disabled={saver.pending}>
          {saver.pending ? "Saving…" : "Continue"}
        </Button>
      </StepFooter>
    </form>
  );
}
