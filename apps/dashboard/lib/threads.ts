/**
 * The cash picture as threads: money you will have on the left, what you must pay on the right. The threads that are
 * missing are the gap, and a late buyer's threads can fill it. This file only counts and places; it draws nothing, so
 * the sums and the label positions can be tested. CashThreads.tsx draws it.
 */
import type { Shortfall } from "../../../packages/core/src/cashForecast";

export interface Row { id: string; name: string; /** Short extra words, hidden on a phone. */ note: string; amount: number }
export interface ThreadsInput {
  sources: Row[];
  /** In the order they are paid. The threads fill them from the top, so the gap is at the bottom of the last one. */
  bills: Row[];
  missing: number;
  helpers: Row[];
}
/** have: one stream into the last bill. sources, bills: who pays, then where it goes. ask: who could help. phone: that buyer's phone. */
export type Moment = "have" | "sources" | "bills" | "ask" | "phone";
export interface Look { moment: Moment; who: string | null; /** The buyer's threads reach the gap. */ joined: boolean }

export interface Box { x: number; y: number; w: number; h: number; scale?: number }
export interface Thread {
  id: string; k: number;
  /** Which colour: the source's place in the list, or -1 for a buyer who could help. */
  tone: number;
  /** Start, two control points and end of a curve. */
  path: number[];
  alpha: number;
  /** Ends in a block of colour on the bill. */
  tied: boolean;
  /** Reaches for the gap without touching it. */
  loose: boolean;
}
export interface Layout {
  w: number; h: number;
  /** Distance between two threads. */
  step: number;
  block: { x: number; w: number };
  holes: Box[];
  labels: Record<string, Box>;
  threads: Thread[];
  /** In rupees, after the chosen buyer's money when it is joined. */
  missing: number;
  left: number;
}

const THREADS = 96;
/** More spare threads than this say nothing new. */
const SPARE = 8;
/** A buyer who owes far more than everything else still gets a readable bundle. */
const BUNDLE = 40;
const PHONE = { w: 264, h: 456 };
export const NARROW = 600;

const sum = (rows: Row[]) => rows.reduce((n, r) => n + r.amount, 0);
const paise = (n: number) => Math.round(n * 100) / 100;

/** Shares `n` threads by amount. Every row keeps at least one. */
function share(rows: Row[], n: number): number[] {
  const all = sum(rows) || 1;
  const exact = rows.map((r) => (r.amount / all) * n);
  const out = exact.map((x) => Math.max(1, Math.floor(x)));
  const most = (score: (i: number) => number) => rows.reduce((best, _, i) => (score(i) > score(best) ? i : best), 0);
  for (let used = out.reduce((a, b) => a + b, 0); used !== n && rows.length > 0 && rows.length <= n;) {
    if (used < n) { out[most((i) => exact[i]! - out[i]!)]!++; used++; }
    else { out[most((i) => (out[i]! > 1 ? out[i]! - exact[i]! : -Infinity))]!--; used--; }
  }
  return out;
}

export function countThreads({ sources, bills, missing, helpers }: ThreadsInput): { unit: number; of: Record<string, number>; gap: number } {
  const unit = sum(bills) / THREADS;
  const gap = sources.length === 0 ? THREADS : Math.min(THREADS - sources.length, Math.max(1, Math.round(missing / unit)));
  const of: Record<string, number> = {};
  const put = (rows: Row[], counts: number[]) => rows.forEach((r, i) => { of[r.id] = counts[i]!; });
  put(bills, share(bills, THREADS));
  put(sources, share(sources, THREADS - gap));
  // Rounding must not say something the amounts do not: enough money always fills the gap, too little never does.
  put(helpers, helpers.map(({ amount }) => {
    const n = Math.max(1, Math.round(amount / unit));
    return amount < missing ? Math.max(1, Math.min(n, gap - 1)) : Math.min(Math.max(n, gap + (amount > missing ? 1 : 0)), gap + BUNDLE);
  }));
  return { unit, of, gap };
}

/** The same small wobble for the same thread every time. */
const wobble = (i: number) => { const x = Math.sin(i * 91.7) * 43758.5; return x - Math.floor(x); };

export function layoutThreads(input: ThreadsInput, look: Look, w: number, minH: number): Layout {
  const { sources, bills, helpers, missing } = input;
  const { of, gap } = countThreads(input);
  const { moment } = look;
  const sm = w < NARROW;
  const slim = sm && moment === "phone"; // the phone needs the room, so the bills keep only their block
  const row = sm ? 40 : 44, head = sm ? 28 : 36, space = sm ? 8 : 16, ask = sm ? 48 : 52;
  const bill = sm ? 64 : 88, hole = sm ? 48 : 64; // the last bill's label, and the gap's
  const labelW = sm ? 112 : Math.min(248, w * 0.29), blockW = sm ? 16 : 32, pad = sm ? 8 : 12;
  const leftW = sm ? 120 : labelW;
  const blockX = slim ? w - blockW : w - labelW - pad - blockW;
  const labelX = blockX + blockW + pad;

  const asked = moment === "ask" || moment === "phone";
  const picked = asked && look.joined && look.who ? helpers.find((r) => r.id === look.who) ?? null : null;
  const spare = Math.min(SPARE, Math.max(0, ...helpers.map((r) => of[r.id]! - gap)));
  const last = bills.length - 1;

  // The widest spacing at which both sides fit. When even the tightest does not, the picture grows.
  const rows = (list: Row[], step: number, between: number) => list.reduce((n, r) => n + Math.max(row, of[r.id]! * step) + between, 0);
  const lastH = (step: number) => (last < 0 ? 0 : Math.max(of[bills[last]!.id]! * step, bill + hole));
  const need = (step: number) => Math.max(
    head + rows(bills.slice(0, -1), step, space) + lastH(step) + 12 + spare * step + row,
    head + rows(sources, step, 8) + (helpers.length ? 16 + head + helpers.length * ask : 0),
  );
  let step = 4.4;
  while (step > (sm ? 1.2 : 1.6) && need(step) > minH) step -= 0.05;
  const h = Math.max(minH, Math.ceil(need(step)));
  const y0 = Math.min(32, (h - need(step)) / 2);

  const labels: Layout["labels"] = {};
  const blocks: Array<{ y: number; n: number }> = [];
  let y = y0 + head;
  for (const [i, b] of bills.entries()) {
    const n = of[b.id]!, tall = i === last ? lastH(step) : Math.max(row, n * step);
    blocks.push({ y: i === last ? y : y + (tall - n * step) / 2, n });
    if (!slim && (moment !== "have" || i === last) && moment !== "sources") labels[b.id] = { x: labelX, y: i === last ? y : y + (tall - row) / 2, w: labelW, h: i === last ? bill : row };
    y += tall + (i === last ? 0 : space);
  }
  const end = blocks.length ? blocks[last]!.y + blocks[last]!.n * step : y;
  const slots = blocks.flatMap((b, i) => Array.from({ length: b.n }, (_, k) => ({ y: b.y + (k + 0.5) * step, bill: i })));
  const covered = slots.length - gap;
  const filled = covered + (picked ? Math.min(gap, of[picked.id]!) : 0);

  const holes: Box[] = [];
  if (moment !== "sources") for (const s of slots.slice(filled)) {
    const at = holes.at(-1), top = s.y - step / 2;
    if (at && Math.abs(at.y + at.h - top) < 0.01) at.h += step; else holes.push({ x: blockX, y: top, w: blockW, h: step });
  }
  const still = paise(picked ? Math.max(0, missing - picked.amount) : missing);
  const left = paise(picked ? Math.max(0, picked.amount - missing) : 0);
  if (holes.length && !slim) {
    const at = holes.at(-1)!;
    labels.missing = { x: labelX, y: Math.max(blocks[last]!.y + bill, Math.min(at.y + at.h / 2 - hole / 2, h - hole)), w: labelW, h: hole };
  }
  const leftY = Math.max(end, labels.missing ? labels.missing.y + hole : 0) + 12;
  if (left > 0 && !slim) labels.left = { x: labelX, y: Math.max(leftY, blocks[last]!.y + bill), w: labelW, h: row };

  const line = (x0: number, a: number, x3: number, b: number) => [x0, a, (x0 + x3) / 2, a, (x0 + x3) / 2, b, x3, b];
  const threads: Thread[] = [];
  const goal = holes[0] ? { x: blockX, y: holes[0].y + holes[0].h / 2 } : { x: blockX, y: end };

  // Money that is counted on.
  const starts = new Map<string, number>();
  if (moment === "sources" || moment === "bills" || moment === "ask") {
    if (sources.length) labels["head:sources"] = { x: 0, y: y0, w: Math.min(leftW + 60, blockX), h: 24 };
    let at = y0 + head;
    for (const s of sources) {
      const tall = Math.max(row, of[s.id]! * step);
      labels[s.id] = { x: 0, y: at + (tall - row) / 2, w: leftW, h: row };
      starts.set(s.id, at + (tall - of[s.id]! * step) / 2);
      at += tall + 8;
    }
    if (helpers.length && moment === "ask") {
      let top = Math.max(at + 8, h - y0 - head - helpers.length * ask);
      labels["head:helpers"] = { x: 0, y: top, w: Math.min(leftW + (sm ? 48 : 110), blockX - 8), h: 24 };
      top += head;
      for (const r of helpers) { labels[r.id] = { x: 0, y: top, w: leftW + (sm ? 24 : 110), h: ask }; top += ask; }
    }
  }
  if (moment !== "sources" && !slim) labels["head:bills"] = { x: sm ? blockX : labelX, y: y0, w: w - (sm ? blockX : labelX), h: 24 };
  if (moment === "sources") {
    // Above the stream's lower end; on a phone it is too narrow for that, so below it.
    const under = Math.max(y0 + head + 40 + covered * step, ...sources.map((s) => starts.get(s.id)! + of[s.id]! * step)) + 8;
    labels.sum = { x: w - (sm ? 152 : 272), y: sm ? Math.min(under, h - 48) : y0, w: sm ? 152 : 272, h: sm ? 48 : 64 };
  }
  if (moment === "have" && last >= 0) labels.have = { x: 0, y: Math.max(0, blocks[last]!.y - (sm ? 48 : 72)), w: Math.min(blockX - 8, 340), h: sm ? 48 : 64 };

  let phone: Box | null = null;
  if (moment === "phone") {
    const scale = Math.min(1, (h - 8) / PHONE.h, sm ? (w - 72) / PHONE.w : 1);
    const x = sm ? 2 : Math.max(0, (blockX - PHONE.w) * 0.18);
    phone = labels.phone = { x, y: Math.max(4, Math.min(h - PHONE.h * scale - 4, goal.y - PHONE.h * scale * 0.9)), w: PHONE.w * scale, h: PHONE.h * scale, scale };
  }

  let m = 0;
  sources.forEach((s, tone) => {
    for (let k = 0; k < of[s.id]!; k++, m++) {
      const to = slots[m]!, base = { id: s.id, k, tone, loose: false };
      if (moment === "sources") threads.push({ ...base, path: line(leftW, starts.get(s.id)! + (k + 0.5) * step, w + 32, y0 + head + (sm ? 40 : 72) + (m + 0.5) * step), alpha: 1, tied: false });
      else if (moment === "have") threads.push({ ...base, path: line(-24, blocks[last]!.y + (m + 0.5) * step * 0.9 + h * 0.08, blockX, to.y), alpha: to.bill === last ? 1 : 0, tied: to.bill === last });
      else threads.push({ ...base, path: moment === "phone" ? line(blockX - (sm ? 32 : 152), to.y, blockX, to.y) : line(leftW, starts.get(s.id)! + (k + 0.5) * step, blockX, to.y), alpha: 1, tied: true });
    }
  });

  // Money that could still be asked for.
  helpers.forEach((r, g) => {
    const n = of[r.id]!, box = labels[r.id], mine = r.id === look.who;
    for (let k = 0; k < n; k++) {
      const x = phone ? phone.x + phone.w : leftW;
      const tight = Math.min(step, (phone ? 80 * phone.scale! : ask * 0.86) / n);
      const a = (phone ? phone.y + phone.h * 0.9 : box ? box.y + box.h / 2 : h) + (k - n / 2 + 0.5) * tight;
      const base = { id: r.id, k, tone: -1 };
      const shown = asked && (moment === "ask" || mine);
      if (shown && mine && picked && k < gap + spare) {
        const to = k < gap ? slots[covered + k]!.y : end + 12 + (k - gap + 0.5) * step;
        threads.push({ ...base, path: line(x, a, blockX, to), alpha: 1, tied: true, loose: false });
        continue;
      }
      const ex = x + (goal.x - x) * (0.42 + 0.12 * wobble(k + g * 9 + 45));
      const ey = a + (goal.y - a) * 0.08 - (k / n - 0.5) * (goal.x - x < 260 ? 6 : 14) + wobble(k) * 4;
      // Spare threads beyond the few that are drawn as left over fade out where they are.
      const alpha = !shown || (mine && picked) ? 0 : moment === "phone" ? 1 : look.who && !mine ? 0.3 : 0.75;
      threads.push({ ...base, path: [x, a, x + (ex - x) * 0.45, a, ex - (ex - x) * 0.4, ey + 6, ex, ey], alpha, tied: false, loose: true });
    }
  });
  return { w, h, step, block: { x: blockX, w: blockW }, holes, labels, threads, missing: still, left };
}

/** The words a picture needs, in the reader's language. Dates are ISO. */
export interface ThreadWords {
  bank: string; keep: string; overdrawn: string;
  buyers: (n: number) => string; others: (n: number) => string;
  by: (iso: string) => string; on: (iso: string) => string; late: (dueIso: string) => string;
}

/** The forecast's first short day as rows. Long lists become one row each, so the picture stays readable; the sums never change. */
export function toThreads(s: Shortfall, startBalance: number, keepAtLeast: number, words: ThreadWords): ThreadsInput {
  const add = (rows: Array<{ amount: number }>) => paise(rows.reduce((n, r) => n + r.amount, 0));
  const lastDay = (rows: Array<{ on: string }>) => rows.map((r) => r.on).sort().at(-1)!;
  const coming: Row[] = s.coming.length > 3
    ? [{ id: "in:all", name: words.buyers(s.coming.length), note: words.by(lastDay(s.coming)), amount: add(s.coming) }]
    : s.coming.map((c) => ({ id: `in:${c.buyerCode}`, name: c.buyerName, note: words.by(c.on), amount: c.amount }));
  const paid = s.going.map((g, k): Row => ({ id: `out:${k}`, name: g.name, note: words.on(g.on), amount: g.amount }));
  const largest = paid.reduce<Row | null>((a, b) => (a && a.amount >= b.amount ? a : b), null);
  const others = paid.filter((p) => p !== largest);
  return {
    sources: [...(startBalance > 0 ? [{ id: "bank", name: words.bank, note: "", amount: startBalance }] : []), ...coming],
    bills: [
      ...(startBalance < 0 ? [{ id: "overdrawn", name: words.overdrawn, note: "", amount: -startBalance }] : []),
      ...(keepAtLeast > 0 ? [{ id: "keep", name: words.keep, note: "", amount: keepAtLeast }] : []),
      ...(paid.length > 3 ? [{ id: "out:others", name: words.others(others.length), note: words.by(lastDay(s.going)), amount: add(others) }, largest!] : paid),
    ],
    missing: s.missing,
    helpers: s.canHelp.slice(0, 5).map((c) => ({ id: c.buyerCode, name: c.buyerName, note: words.late(c.oldestDue), amount: c.amount })),
  };
}
