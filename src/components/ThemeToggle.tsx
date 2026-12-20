"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import {
  applyTheme,
  currentTheme,
  storedTheme,
  systemTheme,
  THEME_CHANGE_EVENT,
  THEME_STORAGE_KEY,
  type FsTheme,
} from "@/lib/theme";

/**
 * Shared theme state for every toggle (header icon, bottom-nav menu row,
 * profile segmented control). Starts from the attribute the inline init
 * script set, follows other toggles/tabs, and — only while the user has
 * never chosen — follows live OS scheme changes.
 */
export function useFsTheme(): [FsTheme, (theme: FsTheme) => void] {
  const [theme, setTheme] = useState<FsTheme>("dark");

  useEffect(() => {
    setTheme(currentTheme());
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<FsTheme>).detail;
      if (detail === "dark" || detail === "light") setTheme(detail);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      const next =
        event.newValue === "dark" || event.newValue === "light"
          ? event.newValue
          : systemTheme();
      applyTheme(next, false);
    };
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const onMedia = () => {
      if (!storedTheme()) applyTheme(systemTheme(), false);
    };
    window.addEventListener(THEME_CHANGE_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    media.addEventListener("change", onMedia);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
      media.removeEventListener("change", onMedia);
    };
  }, []);

  return [theme, applyTheme];
}

const OPTIONS: { value: FsTheme; label: string; Icon: typeof Sun }[] = [
  { value: "light", label: "الوضع النهاري", Icon: Sun },
  { value: "dark", label: "الوضع الليلي", Icon: Moon },
];

/** Compact sun/moon button for the app header. */
export function ThemeToggleButton() {
  const [theme, setTheme] = useFsTheme();
  const next: FsTheme = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={
        theme === "dark" ? "شغّل الوضع النهاري" : "شغّل الوضع الليلي"
      }
      title={theme === "dark" ? "الوضع النهاري" : "الوضع الليلي"}
      className="tap relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--fs-border)] bg-[var(--fs-surface)] text-[var(--fs-accent)] transition hover:border-[var(--fs-brand)]"
    >
      <span
        aria-hidden="true"
        className="fs-theme-toggle-icon flex items-center justify-center"
        key={theme}
      >
        {theme === "dark" ? (
          <Sun className="h-5 w-5" strokeWidth={2.2} />
        ) : (
          <Moon className="h-5 w-5" strokeWidth={2.2} />
        )}
      </span>
    </button>
  );
}

/** Menu-sheet row (bottom nav «القائمة»). */
export function ThemeMenuItem() {
  const [theme, setTheme] = useFsTheme();
  const next: FsTheme = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      className="tap flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-start transition hover:bg-[var(--fs-surface-alt)]"
    >
      <span
        aria-hidden="true"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-surface-alt)] text-[var(--fs-brand-text)]"
      >
        {theme === "dark" ? (
          <Sun className="h-5 w-5" strokeWidth={2} />
        ) : (
          <Moon className="h-5 w-5" strokeWidth={2} />
        )}
      </span>
      <span className="flex-1 text-[15px] font-bold text-[var(--fs-text)]">
        {theme === "dark" ? "الوضع النهاري" : "الوضع الليلي"}
      </span>
      <span className="text-xs font-bold text-[var(--fs-text-muted)]">
        {theme === "dark" ? "دلوقتي: ليلي" : "دلوقتي: نهاري"}
      </span>
    </button>
  );
}

/** Segmented نهاري/ليلي control for the profile settings section. */
export function ThemeSegmentedControl() {
  const [theme, setTheme] = useFsTheme();
  return (
    <div
      role="group"
      aria-label="ثيم التطبيق"
      className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-1"
    >
      {OPTIONS.map(({ value, label, Icon }) => {
        const active = theme === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => setTheme(value)}
            aria-pressed={active}
            className={`tap flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-black transition ${
              active
                ? "bg-[var(--fs-brand)] text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)]"
                : "text-[var(--fs-text-muted)] hover:text-[var(--fs-text)]"
            }`}
          >
            <Icon className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
