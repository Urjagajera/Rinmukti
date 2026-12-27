"use client";
import { Icon } from "./Icon";
import { useLabels } from "./LabelsProvider";
import { useState } from "react";

export const THEME_COOKIE = "rmk_theme";

/** Light is the default. The choice is kept in a cookie so the server renders the right theme on the first paint. */
export function ThemeToggle({ initial }: { initial: "light" | "dark" }) {
  const { t } = useLabels();
  const [theme, setTheme] = useState(initial);
  const next = theme === "light" ? "dark" : "light";
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={next === "dark" ? t("Switch to dark theme") : t("Switch to light theme")}
      onClick={(e) => {
        const root = document.documentElement, b = e.currentTarget.getBoundingClientRect();
        const change = () => { root.dataset.theme = next; };
        document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
        // The circle in system.css starts here. A browser without view transitions just switches.
        root.style.setProperty("--at", `${b.x + b.width / 2}px ${b.y + b.height / 2}px`);
        if (document.startViewTransition) document.startViewTransition(change); else change();
        setTheme(next);
      }}
    >
      <Icon name={next === "dark" ? "moon" : "sun"} size={19} />
    </button>
  );
}
