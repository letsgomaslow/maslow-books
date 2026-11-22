import { type ReactNode, useId } from "react";

/** A Settings section: a region named by its h2. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="mb-settings__section" aria-labelledby={id}>
      <h2 id={id} className="mb-settings__title">
        {title}
      </h2>
      {children}
    </section>
  );
}
