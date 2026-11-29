"use client";
import { useState } from "react";

export const THEME_COOKIE = "rmk_theme";

/** Light is the default. The choice is kept in a cookie so the server renders the right theme on the first paint. */
export function ThemeToggle({ initial }: { initial: "light" | "dark" }) {
  const [theme, setTheme] = useState(initial);
  const next = theme === "light" ? "dark" : "light";
  return (
    <button
      type="button"
      className="ghost"
      style={{ padding: "4px 10px" }}
      aria-label={`Switch to ${next} theme`}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
        setTheme(next);
      }}
    >
      {next === "dark" ? "Dark theme" : "Light theme"}
    </button>
  );
}
