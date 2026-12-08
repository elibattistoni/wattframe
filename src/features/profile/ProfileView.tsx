import { EmptyState } from "../../ui/EmptyState";
import { ViewTitle } from "../../ui/ViewTitle";

/** Placeholder until the Profile view is built (slice 2). The text is not from the design. */
export function ProfileView() {
  return (
    <>
      <ViewTitle>Profile</ViewTitle>
      <EmptyState title="Profile is not built yet" text="It arrives in the next step." />
    </>
  );
}
