import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Startup } from "./app/Startup";
import "./design/fonts.css";
import "./design/tokens.css";
import "./design/base.css";
import { capacitorFileStore } from "./storage/fileStore";
import { trackInputMode } from "./ui/inputMode";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

// For as long as the page lives: the focus marks that show only with a keyboard need it.
trackInputMode();

createRoot(root).render(
  <StrictMode>
    <Startup store={capacitorFileStore()} />
  </StrictMode>,
);
