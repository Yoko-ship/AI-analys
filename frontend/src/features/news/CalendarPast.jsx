import React from "react";

/** Days already gone, folded into one line that opens them. */
export function PastBar({ label, events, ctx, onShow }) {
  return <button type="button" className="newscal-past" onClick={onShow}>
      <span aria-hidden="true">↑</span><b>{label}</b> <span>{ctx.tx.dayEvents(events.length)}</span> <em>{ctx.tx.show}</em>
    </button>;
}
