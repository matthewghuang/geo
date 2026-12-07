import "./styles.css";
import { StrictMode } from "react"; import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createAppStore } from "./app/store";
const container = document.getElementById("root");
if (!container) throw new Error("The application mount is missing.");
const app = <App store={createAppStore()} />;
createRoot(container).render(process.env.NODE_ENV === "production" ? app : <StrictMode>{app}</StrictMode>);
