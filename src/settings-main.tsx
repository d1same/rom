import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/index.css";
import { SettingsHubApp } from "./components/SettingsHubApp";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <SettingsHubApp />
  </React.StrictMode>
);
