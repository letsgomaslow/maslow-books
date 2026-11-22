/** A failure message, announced to assistive tech (`role="alert"`); renders nothing without one. */
export function ErrorAlert({ message }: { message: string | null | undefined }) {
  return message ? (
    <p role="alert" className="mb-report__error">
      {message}
    </p>
  ) : null;
}
