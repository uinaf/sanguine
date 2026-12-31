import "./style.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import { BoardApp } from "./BoardApp.tsx";

const root = document.querySelector("#root");

if (root === null) {
  throw new Error("index.html has no element with the id root");
}

createRoot(root).render(
  <StrictMode>
    {new URLSearchParams(location.search).has("board") ? <BoardApp /> : <App />}
  </StrictMode>,
);
