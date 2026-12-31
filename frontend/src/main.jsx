import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";
import "./theme.css";
import "./mobile.css";
import "./market.css";
import "./profile.css";
import "./auth.css";
import "./concept.css";
import "./styles/workspace-ui.css";
import "./styles/purple-workspace.css";
import "./features/landing/landing.css";
import "./features/auth/market-welcome.css";
import "./app/header.css";
import "./shared/motion/arrival.css";
import "./app/native-app.css";
import "./app/native-look.css";
import "./app/page-transition.css";
import { installServerOrigin, markInternalTraffic, prepareNativeDocument } from "./lib/nativeApp.js";
import { installGuestAccess } from "./lib/guestAccess.js";

// Inside the mobile app only: send server requests to uzstock.uz and mark the
// page for the app shell. On the website too: read with a guest pass when nobody
// is signed in. Before the first render, so no request goes astray.
installServerOrigin(window);
installGuestAccess(window);
prepareNativeDocument(window);
markInternalTraffic(window);

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
