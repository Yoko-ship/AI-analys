import { useEffect } from "react";

const AFTER = 40;

/** After 40px of scrolling the desktop header goes from 64 to 54px (acceptance of
 * 25.12.2026, В.4). header.css draws it and keeps the header's place in the page
 * the same height, so shrinking never moves what is being read. */
export function useHeaderShrink() {
  useEffect(() => {
    const root = document.documentElement;
    const read = () => root.toggleAttribute("data-header-small", window.scrollY > AFTER);
    read();
    window.addEventListener("scroll", read, { passive: true });
    return () => { window.removeEventListener("scroll", read); root.removeAttribute("data-header-small"); };
  }, []);
}
