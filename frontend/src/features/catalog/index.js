// Public interface for this feature.
export { CatalogAccessNotice } from "./CatalogAccessNotice.jsx";
import { lazyView } from "../../lib/lazyView.js";
export const CatalogView = lazyView(() => import("./CatalogView.jsx"), "CatalogView");
