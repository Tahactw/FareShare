// Theme (Taha, 2026-12-15: «يضيف ثيم، يغيّر ثيم أبيض، دارك أو لايت»).
// The chosen theme lives in localStorage; a first visit follows the
// device's prefers-color-scheme. An inline script in the root layout
// applies it before first paint (no flash of the wrong theme), and this
// module keeps the DOM, the PWA theme-color meta, and every toggle in
// sync afterwards.

export type FsTheme = "dark" | "light";

export const THEME_STORAGE_KEY = "fareshare-theme";
export const THEME_CHANGE_EVENT = "fareshare-theme-change";

export const THEME_COLORS: Record<FsTheme, string> = {
  dark: "#12181A",
  light: "#FAF9F6",
};

export function storedTheme(): FsTheme | null {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return value === "dark" || value === "light" ? value : null;
  } catch {
    return null;
  }
}

export function systemTheme(): FsTheme {
  return window.matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

export function currentTheme(): FsTheme {
  const attr = document.documentElement.dataset.theme;
  return attr === "light" || attr === "dark"
    ? attr
    : (storedTheme() ?? systemTheme());
}

export function applyTheme(theme: FsTheme, persist = true) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  // PWA chrome follows the chosen theme, not just the OS scheme.
  document
    .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
    .forEach((meta) => {
      meta.content = THEME_COLORS[theme];
    });
  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Private mode etc.: the theme still applies for this session.
    }
  }
  window.dispatchEvent(
    new CustomEvent<FsTheme>(THEME_CHANGE_EVENT, { detail: theme }),
  );
}

// Runs in <head> before first paint. Kept as a string so the root layout
// can inline it verbatim; keep it dependency-free and in sync with the
// helpers above.
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");if(t!=="dark"&&t!=="light"){t=window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";}var r=document.documentElement;r.dataset.theme=t;r.style.colorScheme=t;var m=document.querySelector('meta[name="theme-color"]');if(m){m.setAttribute("content",t==="light"?"${THEME_COLORS.light}":"${THEME_COLORS.dark}");}}catch(e){document.documentElement.dataset.theme="dark";}})();`;
