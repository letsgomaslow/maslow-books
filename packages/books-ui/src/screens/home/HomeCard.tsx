import { type ReactNode, useId } from "react";

/** A Home card (`mb-home-card`): a region named by its h2; `wide` spans the grid. */
export function Card({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <section className={`mb-home-card${wide ? " mb-home-card--wide" : ""}`} aria-labelledby={id}>
      <h2 id={id} className="mb-home-card__title">
        {title}
      </h2>
      {children}
    </section>
  );
}
