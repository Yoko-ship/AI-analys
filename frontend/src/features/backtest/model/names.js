// The names of the list: the exchange writes them in full, with the legal form.
import { issuerDisplayName } from "../../../lib/issuerDisplayName.js";

/** «Hamkorbank»; the full name stays in `fullName`, for the search and for who wants to see it. */
export const withShortName = (item) => (item?.name ? { ...item, name: issuerDisplayName(item, item.ticker), fullName: item.fullName || item.name } : item);
export const withShortNames = (items) => items.map(withShortName);
