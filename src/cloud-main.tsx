import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/index.css";
import { ThoughtCloudApp } from "./components/ThoughtCloudApp";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThoughtCloudApp />
  </React.StrictMode>
);
