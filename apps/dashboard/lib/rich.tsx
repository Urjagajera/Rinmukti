import { createElement, Fragment, type ReactNode } from "react";

/** Puts links and bold words into a translated sentence, wherever that language places them: rich(t("Ask {link}."), { link: <Link/> }). */
export function rich(text: string, parts: Record<string, ReactNode>): ReactNode {
  return createElement(Fragment, null, ...text.split(/\{(\w+)\}/).map((x, i) => (i % 2 ? parts[x] : x)));
}
