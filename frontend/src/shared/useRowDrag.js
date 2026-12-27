import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { rootZoom } from "./viewport.jsx";
import { moveTo, slotAt, sortByIds } from "../lib/rowOrder.js";
import "./rowDrag.css";

const EASE = "cubic-bezier(.2,.8,.2,1)", SLIDE = 350;
const GROWTH = 16; // px a lifted row gains at most: 3% of a wide table would push its handle out of view
const EDGE = 70; // px from the edge of the screen where a held row scrolls the page

const WORDS = {
  ru: { move: id => `Переместить ${id}: перетащите или нажимайте стрелки вверх и вниз`, now: (id, at, of) => `${id}: место ${at} из ${of}` },
  en: { move: id => `Move ${id}: drag, or press the up and down arrows`, now: (id, at, of) => `${id}: place ${at} of ${of}` },
  uz: { move: id => `${id} o‘rnini almashtirish: torting yoki yuqoriga va pastga tugmalarini bosing`, now: (id, at, of) => `${id}: ${of} tadan ${at}-o‘rin` },
};

/**
 * Rows the reader puts in their own order by a handle (Б.7). The rows are the elements
 * with data-drag-id inside `box`; `ids` is their present order and `onOrder(ids)` saves a
 * new one. The new order stands on the page at once; a save that fails puts the old back.
 */
export function useRowDrag({ box, ids, onOrder, language }) {
  const words = WORDS[language] || WORDS.ru;
  const [own, setOwn] = useState(null);
  const [said, setSaid] = useState("");
  const order = useMemo(() => own ? sortByIds(ids, own) : ids, [ids, own]);
  const latest = useRef({});
  latest.current = { order, onOrder, words };
  const from = useRef(null);
  const letGo = useRef(null);
  useEffect(() => () => letGo.current?.(), []);

  const rowsOf = useCallback(() => [...(box.current?.querySelectorAll("[data-drag-id]") || [])], [box]);
  // A list may scroll by itself (the profile's does) or with the page.
  const scrolls = () => { const list = box.current; return list && list.scrollHeight - list.clientHeight > 4 ? list : null; };
  const scrolled = () => window.scrollY + (scrolls()?.scrollTop || 0);
  const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const places = useCallback(() => new Map(rowsOf().map(row => [row.dataset.dragId, row.getBoundingClientRect().top + scrolled()])), [rowsOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = useCallback(async (index, to) => {
    const { order: before, onOrder: save, words: say } = latest.current;
    const next = moveTo(before, index, to);
    // At once, so that a dropped row is never drawn back in its old place for a frame.
    flushSync(() => { setOwn(next); setSaid(say.now(before[index], to + 1, next.length)); });
    // The list that comes back with the profile carries the same order.
    try { await save(next); } finally { setOwn(current => current === next ? null : current); }
  }, []);

  // Rows moved by the keyboard slide from where they stood.
  useLayoutEffect(() => {
    const before = from.current;
    from.current = null;
    if (!before || calm()) return;
    for (const row of rowsOf()) {
      const shift = (before.get(row.dataset.dragId) - row.getBoundingClientRect().top - scrolled()) / rootZoom();
      if (shift) row.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], { duration: SLIDE, easing: EASE });
    }
  }, [order, rowsOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const lift = useCallback(event => {
    if (event.button !== 0 || letGo.current) return;
    const handle = event.currentTarget, row = handle.closest("[data-drag-id]");
    const rows = rowsOf(), index = rows.indexOf(row);
    if (index < 0 || rows.length < 2) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    const boxes = rows.map(item => { const r = item.getBoundingClientRect(); return { top: r.top + scrolled(), height: r.height }; });
    const start = event.clientY + scrolled(), list = scrolls(), scale = 1 + Math.min(.03, GROWTH / row.offsetWidth);
    let pointer = event.clientY, slot = index, frame = 0;
    row.classList.add("is-lifted");
    box.current.classList.add("is-reordering");
    const draw = () => {
      // The row stays within its list: past the first and the last place there is nothing.
      const last = boxes.at(-1), lowest = boxes[0].top - boxes[index].top, highest = last.top + last.height - boxes[index].top - boxes[index].height;
      const zoom = rootZoom(), shift = Math.max(lowest, Math.min(highest, pointer + scrolled() - start));
      row.style.transform = `translateY(${shift / zoom}px) scale(${scale})`;
      slot = slotAt(boxes, index, shift);
      rows.forEach((item, i) => {
        if (item === row) return;
        const away = i > index && i <= slot ? -1 : i < index && i >= slot ? 1 : 0;
        item.style.transform = away ? `translateY(${away * boxes[index].height / zoom}px)` : "";
      });
    };
    const roll = () => {
      // The header covers the top of the page; a list of its own ends where its box does.
      const view = list?.getBoundingClientRect(), top = (view ? view.top : 60) + EDGE / (view ? 2 : 1), bottom = (view ? view.bottom : window.innerHeight) - EDGE / (view ? 2 : 1);
      const first = boxes[0].top - scrolled(), last = boxes.at(-1).top + boxes.at(-1).height - scrolled();
      // Only towards places not yet in view.
      const pull = pointer < top && first < top ? pointer - top : pointer > bottom && last > bottom ? pointer - bottom : 0;
      if (pull) { (list || window).scrollBy({ top: pull / 8, behavior: "instant" }); draw(); }
      frame = requestAnimationFrame(roll);
    };
    const move = moved => { pointer = moved.clientY; draw(); };
    const end = keep => {
      cancelAnimationFrame(frame);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", drop);
      handle.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", onKey, true);
      letGo.current = null;
      const target = keep ? slot : index;
      const place = target > index ? boxes[target].top + boxes[target].height - boxes[index].height : boxes[target].top;
      const clear = () => {
        if (target !== index) commit(index, target);
        rows.forEach(item => { item.style.transform = ""; });
        row.classList.remove("is-lifted");
        box.current?.classList.remove("is-reordering");
      };
      if (calm()) { clear(); return; }
      const at = row.style.transform;
      if (target === index) rows.forEach(item => { if (item !== row) item.style.transform = ""; });
      row.animate([{ transform: at }, { transform: `translateY(${(place - boxes[index].top) / rootZoom()}px)` }], { duration: 180, easing: EASE }).finished.then(clear, clear);
    };
    const drop = () => end(true), cancel = () => end(false);
    const onKey = key => { if (key.key === "Escape") { key.preventDefault(); key.stopPropagation(); cancel(); } };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", drop);
    handle.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", onKey, true);
    letGo.current = cancel;
    frame = requestAnimationFrame(roll);
    draw();
  }, [box, commit, rowsOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = useCallback(event => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const { order: now } = latest.current;
    const index = now.indexOf(event.currentTarget.closest("[data-drag-id]")?.dataset.dragId), to = index + step;
    if (index < 0 || to < 0 || to >= now.length) return;
    from.current = places();
    commit(index, to);
  }, [commit, places]);

  const handle = useCallback(id => ({
    "aria-label": latest.current.words.move(id), title: latest.current.words.move(id), onPointerDown: lift, onKeyDown, children: "⋮⋮",
  }), [lift, onKeyDown]);
  return { order, handle, said };
}
