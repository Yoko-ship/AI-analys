import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";
import "./theme.css";
import "./mobile.css";
import "./landing.css";
import "./market.css";
import "./profile.css";
import "./auth.css";
import "./concept.css";
import "./styles/workspace-ui.css";
import "./styles/purple-workspace.css";
import "./features/landing/landing-hero.css";
import "./features/auth/market-welcome.css";
import "./app/header.css";
import "./app/native-app.css";
import { installServerOrigin, markInternalTraffic, prepareNativeDocument } from "./lib/nativeApp.js";

// Inside the mobile app only: send server requests to uzstock.uz and mark the
// page for the app shell. Before the first render, so no request goes astray.
installServerOrigin(window);
prepareNativeDocument(window);
markInternalTraffic(window);

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
