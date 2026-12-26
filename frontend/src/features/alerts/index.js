// Public interface for this feature.
import { lazy } from "react";
export const PriceAlertDialog = lazy(() => import("./PriceAlertDialog.jsx").then(module => ({ default: module.PriceAlertDialog })));
