import { type ReactNode, type Ref, useId } from "react";

interface CardProps {
  title: string;
  wide?: boolean;
  /** An extra class for a card that is restyled on its own (the Coach "Needs you"). */
  className?: string;
  /** The h2, made focusable by script (not by Tab), for a card that moves focus to its heading. */
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}

/** A Home card (`mb-home-card`): a region named by its h2; `wide` spans the grid. */
export function Card({ title, wide, className, headingRef, children }: CardProps) {
  const id = useId();
  return (
    <section
      className={`mb-home-card${wide ? " mb-home-card--wide" : ""}${className ? ` ${className}` : ""}`}
      aria-labelledby={id}
    >
      <h2 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="mb-home-card__title">
        {title}
      </h2>
      {children}
    </section>
  );
}
