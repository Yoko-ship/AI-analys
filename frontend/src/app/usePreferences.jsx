import { useEffect, useRef, useState } from "react";
import { normalizeLanguage } from "../shared/i18n.jsx";
import { LANGUAGE_KEY, THEME_KEY } from "./preferences.jsx";
import { applyPageTitle } from "./pageTitle.js";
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

  const [theme, setTheme] = useState(() => {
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

  // While the theme turns, html.theme-dusk lets what is drawn over the home page's
  // photo (its header among it) change colour with the night coming down.
  const themeShown = useRef(theme);
  useEffect(() => {
    const root = document.documentElement;
    let settle = 0;
    // The browser's own colours (scrollbars, fields) follow color-scheme. Over the
    // home page's photo they turn when the night is down: a changed scheme makes
    // Chrome restart the header's colour ease on every frame, so it would not move.
    const scheme = () => { root.style.colorScheme = theme; };
    if (themeShown.current !== theme) {
      themeShown.current = theme;
      root.classList.add("theme-dusk");
      settle = window.setTimeout(() => { root.classList.remove("theme-dusk"); scheme(); }, 1500);
    }
    document.documentElement.dataset.theme = theme;
    document.body.dataset.theme = theme;
    if (!settle || !document.querySelector(".landing-view")) scheme();
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute("content", theme === "dark" ? "#0a0f1a" : "#ffffff");
    }
    localStorage.setItem(THEME_KEY, theme);
    return () => window.clearTimeout(settle);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((current) => (current === "dark" ? "light" : "dark"));
  };
  return { language, setLanguage, setTheme, theme, toggleTheme };
}
