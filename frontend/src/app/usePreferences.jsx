import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { normalizeLanguage } from "../shared/i18n.jsx";
import { LANGUAGE_KEY, THEME_KEY } from "./preferences.jsx";
import { applyPageTitle } from "./pageTitle.js";
import { drawDusk } from "./dusk.js";
import { drawSilk } from "./silk.js";
import { localizedPath, splitLanguagePath } from "./routing.jsx";

// A URL that names a language (/uz/...) decides it: that is the page a search
// engine indexed and a link was shared as, so it opens in that language and the
// choice is kept. A bare URL opens in the reader's saved language.
function initialLanguage() {
  const fromUrl = splitLanguagePath(window.location.pathname).language;
  if (fromUrl) return normalizeLanguage(fromUrl);
  let saved = null;
  try { saved = localStorage.getItem(LANGUAGE_KEY); } catch (e) { /* ignore */ }
  const sharedEnglish = new URLSearchParams(window.location.search).get("lang") === "en";
  return normalizeLanguage(saved || (sharedEnglish ? "en" : "ru"));
}

export function usePreferences() {

  const [language, setLanguage] = useState(initialLanguage);

  const [theme, showTheme] = useState(() => {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
    return "dark"; // Default to dark theme (Finam AI style)
  });

  useEffect(() => {
    // Retire saved app scaling along with its controls; browser zoom is unaffected.
    document.documentElement.style.removeProperty("zoom");
    try { localStorage.removeItem("uz_text_scale"); } catch (e) { /* ignore */ }
  }, []);

  useEffect(() => {
    const lang = normalizeLanguage(language);
    try { localStorage.setItem(LANGUAGE_KEY, lang); } catch (e) { /* ignore */ }
    document.documentElement.lang = lang;
    // The address bar follows the language — on load (a saved Uzbek reader who
    // opened /market lands on /uz/market) and on every switch — by replacing the
    // current entry: the page has not changed, only the language it is shown in.
    // This runs before useNavigation's effect (App calls this hook first), so
    // navigation always finds the URL already in the reader's language.
    const { pathname, search, hash } = window.location;
    const target = localizedPath(pathname, lang);
    if (target !== pathname) {
      try { window.history.replaceState(window.history.state, "", `${target}${search}${hash}`); } catch (e) { /* ignore */ }
    }
    applyPageTitle(lang);
  }, [language]);

  useEffect(() => {
    document.documentElement.style.colorScheme = theme;
    document.documentElement.dataset.theme = theme;
    document.body.dataset.theme = theme;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute("content", theme === "dark" ? "#0a0f1a" : "#ffffff");
    }
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  // The choice is known at once (the header's switch moves with it); the page takes it
  // up as the night comes down or lifts. flushSync: only a page already redrawn is shown.
  // `silk` asks for the cloth instead, which leaves a ball being dragged in the hand.
  const [chosenTheme, setChosenTheme] = useState(theme);
  const chosen = useRef(theme);
  const setTheme = useCallback((next, { silk = false } = {}) => {
    if (next === chosen.current) return;
    chosen.current = next;
    setChosenTheme(next);
    // Kept now, not when the page has changed: the reader may leave the page before that.
    localStorage.setItem(THEME_KEY, next);
    const turn = () => flushSync(() => showTheme(chosen.current));
    if (silk) drawSilk(turn);
    else drawDusk(turn, next === "dark");
  }, []);
  const toggleTheme = () => setTheme(chosen.current === "dark" ? "light" : "dark");
  return { chosenTheme, language, setLanguage, setTheme, theme, toggleTheme };
}
