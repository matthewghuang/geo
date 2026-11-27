import "./material";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createAppStore } from "./app/store";

const container = document.getElementById("root");
if (!container) throw new Error("The application mount is missing.");
const store = createAppStore();
const application = <App store={store} />;
createRoot(container).render(
  process.env.NODE_ENV === "production" ? (
    application
  ) : (
    <StrictMode>{application}</StrictMode>
  ),
);
