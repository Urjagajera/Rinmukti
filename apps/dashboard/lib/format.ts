/** ₹ with Indian grouping; lakh/crore shorthand for large headline figures. */
export function inr(n: number, opts: { compact?: boolean } = {}): string {
  if (Math.round(n) < 0) return `-${inr(-n, opts)}`;
  if (opts.compact) {
    if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
    if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  }
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

export const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1)}%`);

export function ist(iso: string, withDate = true) {
  return new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    ...(withDate ? { day: "2-digit", month: "short" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
