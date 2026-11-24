import { type ReactNode, useId } from "react";

/**
 * A Settings section: a region named by its h2. With an `id`, other screens can link to it (`/settings#id`, see
 * `useHashTarget`), and its heading takes focus when they do.
 */
export function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section id={id} className="mb-settings__section" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-settings__title" tabIndex={id ? -1 : undefined}>
        {title}
      </h2>
      {children}
    </section>
  );
}
