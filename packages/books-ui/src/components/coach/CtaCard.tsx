import { Link } from "react-router";

export interface CtaCardProps {
  to: string;
  title: string;
  text: string;
  /** The navy pill's word, such as "Start" or "Open". */
  go: string;
}

/** A whole card that is one link (spec §8.4). */
export function CtaCard({ to, title, text, go }: CtaCardProps) {
  return (
    <Link to={to} className="mb-cta mb-lift">
      <span className="mb-cta__body">
        <span className="mb-cta__title">{title}</span>
        <span className="mb-cta__text">{text}</span>
      </span>
      <span className="mb-cta__go mb-lift__arrow" aria-hidden="true">
        {go}
      </span>
    </Link>
  );
}
