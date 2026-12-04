import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/index.css";
import { ScreenOverlayApp } from "./components/ScreenOverlayApp";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ScreenOverlayApp />
  </React.StrictMode>
);
