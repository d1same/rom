import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/index.css";
import { MascotApp } from "./components/MascotApp";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MascotApp />
  </React.StrictMode>
);
