import { termFor } from "../lib/glossary.js";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { zoomedViewport } from "./viewport.jsx";
import { createPortal } from "react-dom";

// The column picker ("Обзор / Объёмы / Фин. показатели / Мультипликаторы").
// It used to be an absolutely-positioned child of the toolbar, which meant it
// rode the page up on the first scroll gesture and — now that the toolbar is
// sticky and .market-board clips — would have been cut off at the board edge.
// Portaled to <body> instead: a fixed popover re-anchored to its button on
// every scroll/resize, and on a phone a bottom sheet with its own scrollport,
// so a thumb drag moves the list of columns and not the page behind it.
/**
 * The explanation itself, held to `anchor` while it is open. `pinned` it takes the
 * pointer, so its text can be selected and copied; any press outside it closes it.
 */
function TermPopup({ anchorRef, id, entry, pinned, lang, close }) {
  const popRef = useRef(null);
  const [copied, setCopied] = useState(false);
  const [pos, setPos] = useState(null);
  const positioned = pos !== null;

  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);

  useLayoutEffect(() => {
    let raf = 0;
    const place = () => {
      raf = 0;
      const btn = anchorRef.current;
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      // CSS pixels of the zoomed root, not viewport pixels — see rootZoom().
      const { zoom, vw, vh } = zoomedViewport();
      const mid = (r.left + r.width / 2) / zoom;
      const markerTop = r.top / zoom, markerBottom = r.bottom / zoom;
      const width = Math.min(320, vw - 24);
      const left = Math.max(12, Math.min(mid - width / 2, vw - width - 12));
      const height = popRef.current?.getBoundingClientRect().height / zoom || 190;
      const above = markerTop - 20, below = vh - markerBottom - 20;
      // Prefer above; near the top edge use the available space below.
      const onTop = above >= height || above >= below;
      setPos({ left, width, top: onTop ? null : markerBottom + 8,
               bottom: onTop ? vh - markerTop + 8 : null,
               maxHeight: Math.max(60,onTop ? above : below) });
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(place); };
    place();
    // capture:true — the table's own scrollport does not bubble its scroll event.
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      if (raf) cancelAnimationFrame(raf);
    };
    // Pinning adds the actions row, which changes the height the placement
    // above/below the marker is decided on.
  }, [anchorRef, pinned, positioned, entry.def]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    // A press inside the pinned tooltip is the start of a text selection or the
    // copy button — it must not be read as "clicked away".
    const onDocDown = (e) => {
      const inside = (anchorRef.current && anchorRef.current.contains(e.target))
        || (popRef.current && popRef.current.contains(e.target));
      if (!inside) close();
    };
    window.addEventListener("keydown", onKey, true);
    // capture:true — a marker stops its own press, and the explanation open beside it must still close.
    document.addEventListener("pointerdown", onDocDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDocDown, true);
    };
  }, [anchorRef, close]);

  const stop = (e) => { e.stopPropagation(); };
  // What a reader pastes into a chat is the term AND its definition — a bare
  // definition arrives without saying what it defines.
  const copyText = `${entry.term} — ${entry.def}`;
  // The selection + execCommand path every browser still honours, for when the
  // async clipboard is missing, denied, or simply never answers.
  const legacyCopy = () => {
    try {
      const ta = document.createElement("textarea");
      ta.value = copyText;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      const done = document.execCommand("copy");
      ta.remove();
      return done;
    } catch (_) { return false; }
  };
  const copy = async (e) => {
    e.stopPropagation();
    e.preventDefault();
    // navigator.clipboard is the right API and is tried first — but its promise
    // is NOT guaranteed to settle: where the permission is withheld or the
    // window is not the focused one it can hang, and an awaited hang leaves the
    // button saying nothing at all. So it races a short deadline, and anything
    // other than a resolve falls through to the legacy path. The click's user
    // activation outlives the race, so the fallback is still allowed to run.
    const viaApi = navigator.clipboard && navigator.clipboard.writeText
      ? await Promise.race([
          navigator.clipboard.writeText(copyText).then(() => true, () => false),
          new Promise((resolve) => { setTimeout(() => resolve(null), 400); }),
        ])
      : false;
    setCopied(viaApi === true ? true : legacyCopy());
  };
  const tt = (ru, uz, en) => (lang === "en" ? en : lang === "uz" ? uz : ru);
  if (!pos) return null;
  return createPortal(
    <div
      ref={popRef}
      id={id}
      className={`term-tooltip${pinned ? " is-pinned" : ""}`}
      role="tooltip"
      /* Pinned, the tooltip sits over a sortable header and a draggable
         one; nothing that happens inside it belongs to the table. */
      onPointerDown={stop}
      onMouseDown={stop}
      onClick={stop}
      style={{ left: pos.left, width: pos.width, maxHeight:pos.maxHeight, ...(pos.top != null ? { top: pos.top } : { bottom: pos.bottom }) }}
    >
      <div className="term-tooltip-term">{entry.term}</div>
      <div className="term-tooltip-def">{entry.def}</div>
      {pinned ? (
        <div className="term-tooltip-actions">
          <button
            type="button"
            className={`term-tooltip-copy${copied ? " is-done" : ""}`}
            onClick={copy}
          >
            {copied ? tt("Скопировано", "Nusxalandi", "Copied") : tt("Копировать", "Nusxalash", "Copy")}
          </button>
          <span className="term-tooltip-hint">{tt("Esc — закрыть", "Esc — yopish", "Esc to close")}</span>
        </div>
      ) : (
        /* A tooltip that vanishes when approached teaches nobody that it
           can be kept. Said once, quietly, where the question is asked. */
        <div className="term-tooltip-teach">
          {tt("Нажмите, чтобы выделить и скопировать",
              "Ajratib nusxalash uchun bosing",
              "Click to select and copy")}
        </div>
      )}
    </div>,
    document.fullscreenElement || document.body,
  );
}

/**
 * The ! beside an economic label: what this term means, on hover, at the point
 * the reader met it. Definitions come from lib/glossary.js by id.
 *
 * It is portaled to <body> for the same reason the column picker is — inside the
 * board's horizontal scrollport a positioned child is clipped by the scroll box,
 * so a tooltip on the rightmost header would be cut in half or scroll away from
 * the header that opened it.
 *
 * Hover opens it on a mouse; tap toggles it on a phone, where there is no hover
 * at all. Every pointer event stops at the marker: the header underneath sorts on
 * click and drags to reorder, and asking what a column means must do neither.
 */
function TermInfo({ termId, lang, label, description, marker='!', className='' }) {
  const entry = description ? {term:label || termId,def:description} : termFor(termId, lang);
  const tooltipId = React.useId();
  const btnRef = useRef(null);
  const [open, setOpen] = useState(false);
  // A hovered tooltip is `pointer-events: none` — the pointer cannot enter it,
  // which is what keeps it from flickering, and also what made its text
  // impossible to select. A CLICK pins it: it stops following the pointer, takes
  // events, and can be read, selected and copied like any other text on the page.
  const [pinned, setPinned] = useState(false);
  const close = React.useCallback(() => { setOpen(false); setPinned(false); }, []);

  // A term with no entry yet renders nothing rather than a ! that explains nothing.
  if (!entry) return null;

  const stop = (e) => { e.stopPropagation(); };
  return (
    <>
      <button
        type="button"
        ref={btnRef}
        className={`term-info-btn${open ? " open" : ""}${className ? ` ${className}` : ''}`}
        data-export-value={marker==='!' ? undefined : marker}
        aria-label={`${label || entry.term} — ${lang === "en" ? "what this means" : lang === "uz" ? "bu nimani anglatadi" : "что это значит"}`}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        // Hover reads, click keeps; the second press closes on mouse or touch.
        onClick={(e) => { e.stopPropagation(); e.preventDefault(); if(pinned)close(); else {setOpen(true);setPinned(true);} }}
        onMouseDown={stop}
        onPointerDown={stop}
        onTouchStart={stop}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => { if (!pinned) setOpen(false); }}
        onFocus={() => setOpen(true)}
        onBlur={() => { if (!pinned) setOpen(false); }}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); } }}
        onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
      >{marker}</button>
      {open && <TermPopup anchorRef={btnRef} id={tooltipId} entry={entry} pinned={pinned} lang={lang} close={close} />}
    </>
  );
}

/**
 * A figure that tells how it was struck: a press on the figure itself opens it, with a
 * mouse, a thumb or the keyboard. `explain` gives the words and is asked only then, so a
 * table of hundreds of figures words none of them in advance. The press goes no further:
 * the row behind opens the company and the header sorts.
 */
function FigureInfo({ label, value, explain, lang, children }) {
  const id = React.useId();
  const btnRef = useRef(null);
  const [open, setOpen] = useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  const how = lang === "en" ? "how it was calculated" : lang === "uz" ? "qanday hisoblangan" : "как посчитано";
  return (
    <>
      <button type="button" ref={btnRef} className="figure-info" aria-label={`${label} ${value} — ${how}`}
        aria-expanded={open} aria-describedby={open ? id : undefined}
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{children}</button>
      {open && <TermPopup anchorRef={btnRef} id={id} entry={{ term: label, def: explain() }} pinned lang={lang} close={close} />}
    </>
  );
}

export { FigureInfo, TermInfo };
