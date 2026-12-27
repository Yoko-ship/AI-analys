// Public interface for this feature.
import { lazy } from "react";
export const PortfolioView = lazy(() => import("./PortfolioView.jsx").then(module => ({ default: module.PortfolioView })));
export {PortfolioPreview} from './PortfolioPreview.jsx';
export const TradeDialog = lazy(() => import("./TradeDialog.jsx").then(module => ({ default: module.TradeDialog })));
