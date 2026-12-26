/** ₹ with Indian grouping; lakh/crore shorthand for large headline figures. */
export function inr(n: number, opts: { compact?: boolean; digits?: number } = {}): string {
  if (Math.round(n) < 0) return `-${inr(-n, opts)}`;
  if (opts.compact) {
    if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(opts.digits ?? 2)} Cr`;
    if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(opts.digits ?? 2)} L`;
  }
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

/** Headline figures in words: "₹32.24 lakh", "₹1.11 crore". */
export const inrWords = (n: number) => inr(n, { compact: true }).replace(/ L$/, " lakh").replace(/ Cr$/, " crore");

export const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1)}%`);

export function ist(iso: string, withDate = true, locale = "en-IN") {
  return new Date(iso).toLocaleString(locale, {
    timeZone: "Asia/Kolkata",
    ...(withDate ? { day: "2-digit", month: "short" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** To the paisa when there are any: for recording money, where a rounded figure would be wrong. */
export const inrExact = (n: number) =>
  `₹${n.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** Today in India, as YYYY-MM-DD. */
/** The date in India at this moment, as YYYY-MM-DD. */
export const istDay = (at: string | Date) => new Date(at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
export const istToday = () => istDay(new Date());
