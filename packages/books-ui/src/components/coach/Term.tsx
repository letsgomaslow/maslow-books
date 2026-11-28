/** The accounting name, set small under a plain answer (spec §7.2 `type-term`). */
export function Term({ children }: { children: string }) {
  return <span className="mb-term">{children}</span>;
}
