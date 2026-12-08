import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./design/fonts.css";
import "./design/tokens.css";
import "./design/base.css";
import { capacitorFileStore } from "./storage/fileStore";
import { emptyProfile, loadProfile } from "./storage/profileFile";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

// The profile is read before the first screen is drawn, so no view has a loading state.
// If the phone's storage cannot be read at all, the app still opens, as for a new rider.
const store = capacitorFileStore();
void loadProfile(store)
  .catch(() => emptyProfile)
  .then((initialProfile) => {
    createRoot(root).render(
      <StrictMode>
        <App store={store} initialProfile={initialProfile} />
      </StrictMode>,
    );
  });
