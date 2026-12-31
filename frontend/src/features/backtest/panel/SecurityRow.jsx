import React from "react";
import { CompanyLogo } from "../../../shared/CompanyLogo.jsx";

/** The first row of the screen, the same in both modes: what is open, the search, and the switch of the modes. */
export function SecurityRow({ children, search, nav }) {
  return <div className="bt-security-row bt-card" data-tour="security">{children}<div className="bt-security-search">{search}</div><div className="bt-security-nav">{nav}</div></div>;
}

/** The security that is open: { ticker, name, fullName, logo }; `children` stand beside its name. */
export function Current({ ticker, security, note = "", children }) {
  return (
    <div className="bt-current" data-testid="bt-picked">
      <span className="bt-logo"><CompanyLogo logo={security?.logo} ticker={ticker} name="" /></span>
      <div className="bt-chart-name"><h2>{ticker}</h2><p title={security?.fullName}>{security?.name}{note && <small> · {note}</small>}</p></div>
      {children}
    </div>
  );
}
