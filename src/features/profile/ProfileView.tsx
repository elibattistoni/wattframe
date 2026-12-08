import { EmptyState } from "../../ui/EmptyState";

/** Placeholder until the Profile view is built (slice 2). The text is not from the design. */
export function ProfileView() {
  return (
    <>
      <h1 className="visually-hidden">Profile</h1>
      <EmptyState title="Profile is not built yet" text="It arrives in the next step." />
    </>
  );
}
