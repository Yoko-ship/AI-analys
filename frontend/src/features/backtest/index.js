import { lazyView } from "../../lib/lazyView.js";

export const BacktestView = lazyView(() => import("./BacktestView.jsx"), "BacktestView");
