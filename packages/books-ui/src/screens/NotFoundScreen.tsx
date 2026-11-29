import { Link } from "react-router";
import { PageHeader } from "../components/shell/PageHeader";

/** The `*` route: a path no screen answers (an old link or a moved page), with a way back to Home. */
export function NotFoundScreen() {
  return (
    <div className="mb-not-found">
      <PageHeader title="We can't find that page" />
      <p className="mb-not-found__lead">The link may be old, or the page may have moved.</p>
      <Link className="mb-button mb-button--primary mb-button--lg" to="/">
        Back to Home
      </Link>
    </div>
  );
}
