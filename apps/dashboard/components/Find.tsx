"use client";
import { useEffect, useRef, useState } from "react";
import { useLabels } from "@/components/LabelsProvider";
import type { Key } from "@/lib/i18n";

/**
 * Filters a list that is already on the page while the reader types. Mark each row with data-find (the words to
 * search) and, for the filter, data-group (values with spaces between them).
 */
export function Find({ label, groups, children }: { label: Key; groups?: Array<{ value: string; label: Key }>; children: React.ReactNode }) {
  const { t } = useLabels();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [shown, setShown] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // Runs after every render, so rows that arrive after a save are filtered too.
  useEffect(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    let n = 0;
    for (const row of box.current!.querySelectorAll<HTMLElement>("[data-find]")) {
      const text = row.dataset.find!.toLowerCase();
      row.hidden = !words.every((w) => text.includes(w)) || (group !== "" && !(row.dataset.group ?? "").split(" ").includes(group));
      if (!row.hidden) n++;
    }
    setShown(query.trim() || group ? n : null);
  });
  return <div ref={box}>
    <div className="filters" role="search">
      <label className="wide">{t(label)}<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={80} placeholder={t("Type to search")}/></label>
      {groups && <label>{t("Show")}<select value={group} onChange={(e) => setGroup(e.target.value)}>
        <option value="">{t("All")}</option>{groups.map((g) => <option key={g.value} value={g.value}>{t(g.label)}</option>)}
      </select></label>}
      <p className="hint found" role="status">{shown !== null && (shown === 0 ? t("Nothing matches. Try fewer letters.") : t("Found: {n}", { n: shown }))}</p>
    </div>
    {children}
  </div>;
}
