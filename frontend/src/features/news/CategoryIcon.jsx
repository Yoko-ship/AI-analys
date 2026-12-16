import React from "react";

// One line drawing per disclosure category; its colour comes from the element around it.
const PATHS = {
  governance: <><circle cx="9" cy="8" r="3.2" /><path d="M3 19c.8-3.2 3.2-5 6-5s5.2 1.8 6 5" /><circle cx="17.5" cy="9.5" r="2.4" /><path d="M16 14.2c2.4.2 4.2 1.8 4.8 4.3" /></>,
  transactions: <path d="M4 8h14l-3-3M20 16H6l3 3" />,
  dividends: <><circle cx="12" cy="12" r="8" /><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1.2 0-2.2-.6-2.6-1.6M12 6.5v1.5M12 16v1.5" /></>,
  ownership: <><path d="M12 3a9 9 0 1 0 9 9h-9z" /><path d="M15 3.5A9 9 0 0 1 20.5 9H15z" /></>,
  capital: <><rect x="4" y="4" width="16" height="5" rx="1.5" /><rect x="4" y="11" width="16" height="5" rx="1.5" /><path d="M8 20h8" /></>,
  structure: <><rect x="9" y="3" width="6" height="5" rx="1.2" /><rect x="3" y="16" width="6" height="5" rx="1.2" /><rect x="15" y="16" width="6" height="5" rx="1.2" /><path d="M12 8v4M6 16v-4h12v4" /></>,
  reference: <><circle cx="12" cy="12" r="8" /><path d="M12 11v5M12 8h.01" /></>,
  risks: <><path d="M12 4 3 19h18z" /><path d="M12 10v4M12 17h.01" /></>,
};
export function CategoryIcon({ category }) {
  return <span className={`cat-icon cat-${category}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{PATHS[category] || PATHS.reference}</svg>
    </span>;
}
