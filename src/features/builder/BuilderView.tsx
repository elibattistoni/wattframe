import { EmptyState } from "../../ui/EmptyState";
import { EmptyBlocksArt } from "../../ui/icons";
import { ViewTitle } from "../../ui/ViewTitle";

/** Placeholder until the Builder is built (slice 4). The text is not from the design. */
export function BuilderView() {
  return (
    <>
      <ViewTitle>Builder</ViewTitle>
      <EmptyState
        art={<EmptyBlocksArt />}
        title="The Builder is not built yet"
        text="It arrives in one of the next steps."
      />
    </>
  );
}
