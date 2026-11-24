import { type ReactNode, useId } from "react";

/** A Settings section: a region named by its h2; `id` lets other screens link to it (`/settings#id`). */
export function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section id={id} className="mb-settings__section" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-settings__title">
        {title}
      </h2>
      {children}
    </section>
  );
}
