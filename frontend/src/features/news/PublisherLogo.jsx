import React from "react";
import { publisherInitial, publisherLogo } from "./publisherLogos.js";

/** A publisher's own site icon, or its initial where we hold none. Decorative: the name stands beside it. */
export function PublisherLogo({ name }) {
  const src = publisherLogo(name);
  const [failed, setFailed] = React.useState(false);
  return <span className="publisher-logo" aria-hidden="true">
      {src && !failed ? <img src={src} alt="" width="20" height="20" decoding="async" onError={() => setFailed(true)} /> : publisherInitial(name)}
    </span>;
}
