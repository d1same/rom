import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/index.css";
import { SnipApp } from "./components/SnipApp";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <SnipApp />
  </React.StrictMode>
);
