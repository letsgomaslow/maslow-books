import { useId, useRef, useState } from "react";
import { useSetTaxLine, useTaxCatalog, useTaxMapping } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { IsoDate, TaxForm, TaxLine, TaxMapping, TaxMappingRow, TaxMappingSource } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { LoadFailureAlert, useLoadFailure } from "../../components/LoadFailure";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatCents } from "../../format/money";
import { lineText, NoTaxClassification, SECTION_TITLES, useTaxForm } from "./common";
import { Disclaimer } from "./Disclaimer";
import { TaxYearPicker, useTaxYear } from "./TaxYearPicker";

const SOURCE_TEXT: Record<TaxMappingSource, string> = {
  user: "You chose",
  suggested: "Suggested",
  default: "No suggestion",
};

/**
 * Each ledger's line on the business's tax form for a year: the suggested line (from its tax category) or the
 * owner's choice. A change is saved for that year only or for every year. Read-only on the Mercury mirror.
 */
export function TaxMappingScreen({ today }: { today?: IsoDate }) {
  const { year, setYear, years } = useTaxYear(today);
  const { form, pending, error } = useTaxForm();
  const params = form ? { form, year } : null;
  const mapping = useTaxMapping(params);
  const catalog = useTaxCatalog(params);
  // Without the lines no ledger can be remapped: say why, with Try again.
  const linesFailure = useLoadFailure([catalog]);
  const mappingFailure = useLoadFailure([mapping]);
  const data = mapping.isPlaceholderData ? undefined : mapping.data;
  const formName = catalog.data?.catalog.formName;
  return (
    <div className="mb-report mb-tax">
      <PageHeader
        title="Tax mapping"
        classicTitle="Tax categories"
        subtitle="Which tax category each category goes to. For your accountant."
        meta={formName ? `${formName}, ${year}` : undefined}
      />
      <div className="mb-report__controls">
        <TaxYearPicker years={years} value={year} onChange={setYear} />
      </div>
      {error ? <ErrorAlert message={`Could not load the business details: ${error.message}`} /> : null}
      {pending ? <p className="mb-report__loading">Loading…</p> : null}
      {!pending && !error && !form ? <NoTaxClassification /> : null}
      <LoadFailureAlert what="Could not load the tax mapping" failure={mappingFailure} />
      <LoadFailureAlert what="Could not load the form's lines" failure={linesFailure} />
      {form && !mappingFailure && !data ? <p className="mb-report__loading">Loading tax mapping…</p> : null}
      {data && form ? <MappingBody mapping={data} lines={catalog.data?.catalog.lines ?? null} form={form} /> : null}
    </div>
  );
}

interface BodyProps {
  mapping: TaxMapping;
  /** The year's catalog lines (null while they load). */
  lines: TaxLine[] | null;
  form: TaxForm;
}

const HEADERS = ["Code", "Name", "Activity this year", "Tax line", "Source", "Change"] as const;

function MappingBody({ mapping, lines, form }: BodyProps) {
  return (
    <>
      <Disclaimer text={mapping.disclaimer} caveat={mapping.caveat} />
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard-scrollable (WCAG 2.1.1) */}
      <section className="mb-report__scroll" aria-label="Tax mapping, scrollable" tabIndex={0}>
        <StackTable className="mb-report-table mb-tax__table mb-stack" aria-label="Tax mapping">
          <StackHead>
            <StackRow>
              {HEADERS.map((h) => (
                <StackTh key={h} scope="col" className="mb-report-cell mb-report-cell--head">
                  {h}
                </StackTh>
              ))}
            </StackRow>
          </StackHead>
          <StackBody>
            {mapping.ledgers.map((row) => (
              <MappingRow
                key={`${mapping.taxYear}-${row.ledgerId}`}
                row={row}
                lines={lines}
                form={form}
                year={mapping.taxYear}
              />
            ))}
          </StackBody>
        </StackTable>
      </section>
    </>
  );
}

/** The year's lines grouped by section, as `<optgroup>`s; just the current line while the catalog loads. */
function LineOptions({ lines, current }: { lines: TaxLine[] | null; current: TaxLine }) {
  if (!lines) return <option value={current.key}>{lineText(current)}</option>;
  const sections = [...new Set(lines.map((l) => l.section))];
  return (
    <>
      {sections.map((section) => (
        <optgroup key={section} label={SECTION_TITLES[section]}>
          {lines
            .filter((l) => l.section === section)
            .map((l) => (
              <option key={l.key} value={l.key}>
                {lineText(l)}
              </option>
            ))}
        </optgroup>
      ))}
    </>
  );
}

interface RowProps {
  row: TaxMappingRow;
  lines: TaxLine[] | null;
  form: TaxForm;
  year: number;
}

function MappingRow({ row, lines, form, year }: RowProps) {
  const { readOnly } = useCompany();
  const [chosen, setChosen] = useState<string | null>(null);
  const select = useRef<HTMLSelectElement>(null);
  const name = `${row.code} ${row.name}`;
  // Saved or cancelled: the choice closes and focus goes back to the line's select.
  const done = () => {
    setChosen(null);
    select.current?.focus();
  };
  return (
    <StackRow className="mb-report-table__row">
      <StackCell className="mb-report-cell mb-report-cell--code" data-label="Code">
        {row.code}
      </StackCell>
      <StackTh scope="row" className="mb-report-cell mb-tax__label mb-stack__lead">
        {row.name}
        {row.note ? <span className="mb-tax__line-note">{row.note}</span> : null}
      </StackTh>
      <StackCell className="mb-report-cell mb-num mb-stack__end">{formatCents(row.activityCents)}</StackCell>
      <StackCell className="mb-report-cell mb-stack__below">
        <select
          ref={select}
          className="mb-select"
          aria-label={`Tax line for ${name}`}
          value={chosen ?? row.line.key}
          disabled={readOnly}
          onChange={(e) => setChosen(e.target.value === row.line.key ? null : e.target.value)}
        >
          <LineOptions lines={lines} current={row.line} />
        </select>
      </StackCell>
      <StackCell className="mb-report-cell" data-label="Source">
        {SOURCE_TEXT[row.source]}
      </StackCell>
      <StackCell className="mb-report-cell mb-stack__below">
        {chosen ? (
          <SaveChoice
            name={name}
            year={year}
            choice={{ ledgerId: row.ledgerId, form, lineKey: chosen }}
            onDone={done}
          />
        ) : null}
      </StackCell>
    </StackRow>
  );
}

interface SaveProps {
  name: string;
  year: number;
  choice: { ledgerId: string; form: TaxForm; lineKey: string };
  onDone: () => void;
}

/** For a pending change: this year only (the default) or every year, then Save or Cancel. */
function SaveChoice({ name, year, choice, onDone }: SaveProps) {
  const [scope, setScope] = useState<"year" | "every">("year");
  const save = useSetTaxLine();
  const group = useId();
  const submit = () => save.mutate({ ...choice, taxYear: scope === "year" ? year : null }, { onSuccess: onDone });
  return (
    <div className="mb-tax__change">
      <fieldset className="mb-tax__scope">
        <legend className="mb-sr-only">{`Apply the change to ${name}`}</legend>
        {(["year", "every"] as const).map((value) => (
          <label key={value} className="mb-tax__scope-option">
            <input type="radio" name={group} value={value} checked={scope === value} onChange={() => setScope(value)} />
            {value === "year" ? `This year only (${year})` : "Every year"}
          </label>
        ))}
      </fieldset>
      <Button size="sm" onClick={submit} disabled={save.isPending} aria-label={`Save line for ${name}`}>
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={onDone} aria-label={`Cancel change for ${name}`}>
        Cancel
      </Button>
      <ErrorAlert message={save.error ? `Could not save: ${save.error.message}` : null} />
    </div>
  );
}
