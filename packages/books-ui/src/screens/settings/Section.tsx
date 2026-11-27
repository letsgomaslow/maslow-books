import { type ReactNode, useId } from "react";

/**
 * A Settings section: a region named by its h2. With an `id`, other screens can link to it (`/settings#id`, see
 * `useHashTarget`), and its heading takes focus when they do.
 */
export function Section({ title, id, level = 2, children }: SectionProps) {
  const headingId = useId();
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <section id={id} className="mb-settings__section" aria-labelledby={headingId}>
      <Heading id={headingId} className="mb-settings__title" tabIndex={id ? -1 : undefined}>
        {title}
      </Heading>
      {children}
    </section>
  );
}

interface SectionProps {
  title: string;
  id?: string;
  /** 3 for a part inside another section (Connections holds Mercury and AI). */
  level?: 2 | 3;
  children: ReactNode;
}
