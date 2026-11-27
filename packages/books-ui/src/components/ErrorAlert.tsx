import { Link } from "react-router";
import type { ErrorFix } from "../format/plainError";
import { Button } from "./Button";

function FixControl({ fix }: { fix: ErrorFix }) {
  if ("to" in fix) {
    return (
      <Link className="mb-report__error-fix" to={fix.to}>
        {fix.label}
      </Link>
    );
  }
  return (
    <Button size="sm" className="mb-report__error-fix" onClick={fix.onClick}>
      {fix.label}
    </Button>
  );
}

/**
 * A failure message, announced to assistive tech (`role="alert"`); renders nothing without one. `fix` is the one
 * button or link that sorts it out (see `plainError`).
 */
export function ErrorAlert({ message, fix }: { message: string | null | undefined; fix?: ErrorFix | null }) {
  return message ? (
    <p role="alert" className="mb-report__error">
      {message}
      {fix ? (
        <>
          {" "}
          <FixControl fix={fix} />
        </>
      ) : null}
    </p>
  ) : null;
}
