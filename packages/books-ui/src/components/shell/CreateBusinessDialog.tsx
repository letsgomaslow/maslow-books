import { type FormEvent, useId, useState } from "react";
import { useNavigate } from "react-router";
import { useCreateCompany } from "../../api/hooks";
import { isIsoDate, todayIso } from "../../format/date";
import { Button } from "../Button";
import { DateField } from "../DateField";
import { Dialog } from "../Dialog";
import { ErrorAlert } from "../ErrorAlert";
import { useSwitchCompany } from "./companySwitch";

/** Jan 1 of the current (local) year: where a new business's books usually start. */
export const defaultBooksStart = (today: string = todayIso()): string => `${today.slice(0, 4)}-01-01`;

/** The name a business may have: 1–120 characters once trimmed; returns the problem, or null. */
export function businessNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "Enter a business name";
  if (trimmed.length > 120) return "Use at most 120 characters";
  return null;
}

/** Labelled business-name field with its problem shown under it once the user has tried to save. */
export function BusinessNameField(props: { value: string; onChange: (v: string) => void; problem: string | null }) {
  const id = useId();
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        Business name
      </label>
      <input
        id={id}
        className="mb-input"
        value={props.value}
        maxLength={200}
        data-autofocus
        aria-invalid={props.problem ? true : undefined}
        aria-describedby={props.problem ? `${id}-problem` : undefined}
        onChange={(e) => props.onChange(e.target.value)}
      />
      {props.problem ? (
        <p id={`${id}-problem`} className="mb-field__problem">
          {props.problem}
        </p>
      ) : null}
    </div>
  );
}

/** Name and books start date; on success the app switches to the new business and starts its onboarding. */
export function CreateBusinessDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [start, setStart] = useState(defaultBooksStart);
  const [tried, setTried] = useState(false);
  const create = useCreateCompany();
  const switchCompany = useSwitchCompany();
  const navigate = useNavigate();
  const formId = useId();
  const problem = businessNameProblem(name);
  const dateProblem = isIsoDate(start) ? null : "Choose the date your books start";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problem || dateProblem) return;
    const company = await create.mutateAsync({ name: name.trim(), booksStartDate: start }).catch(() => null);
    if (!company) return;
    onClose();
    switchCompany(company.id, () => navigate("/onboarding/details"));
  };
  // While the request is out, the dialog stays: closing it would hide the result (and any error) of the create.
  const close = () => {
    if (!create.isPending) onClose();
  };
  const footer = (
    <>
      <Button onClick={close} disabled={create.isPending}>
        Cancel
      </Button>
      <Button variant="primary" type="submit" form={formId} disabled={create.isPending}>
        {create.isPending ? "Creating…" : "Create business"}
      </Button>
    </>
  );
  return (
    <Dialog
      open
      onClose={close}
      size="sm"
      title="Create a business"
      description="It starts with a standard chart of accounts; you can change it later."
      footer={footer}
    >
      <form id={formId} onSubmit={(e) => void submit(e)}>
        <BusinessNameField value={name} onChange={setName} problem={tried ? problem : null} />
        <DateField label="Books start date" value={start} onChange={setStart} problem={tried ? dateProblem : null} />
        <ErrorAlert message={create.error ? `Could not create the business: ${create.error.message}` : null} />
      </form>
    </Dialog>
  );
}
