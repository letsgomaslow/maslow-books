import { EmptyState } from "../components/EmptyState";
import { PageHeader } from "../components/shell/PageHeader";

/** Stand-in for a screen not built yet: its title (the screen's h1) and a short note. */
export function PlaceholderScreen({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <EmptyState title={`${title} is not built yet`} description="This screen arrives in a later step of Plan 2." />
    </>
  );
}
