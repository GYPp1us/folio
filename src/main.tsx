import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/dm-sans";
import "@fontsource/lora/400.css";
import "@fontsource/lora/500.css";
import "./styles.css";
import "./responsive.css";
import "./setup.css";
import "./workspace.css";
import "./theme.css";
import "./interaction.css";
import "./studio.css";
import "./execution.css";
import { App } from "./App";
import { applyAppearance, setBundledWallpaper } from "./appearance";
const bundled = import.meta.glob<string>("./assets/folio-wallpaper.png", {
  eager: true,
  import: "default",
  query: "?url",
});
setBundledWallpaper(bundled["./assets/folio-wallpaper.png"]);
applyAppearance();
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
