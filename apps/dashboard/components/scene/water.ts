/** The water is made of bill amounts. They are printed faintly and drift: thin near the bridge, thicker near the shore. */
const ROWS = 10, COLS = 150;
interface Stream { text: string; word: number[]; off: number[] }
const visible = new Map<HTMLCanvasElement, Stream>();
let timer = 0;
const hash = (a: number, b: number) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5; return x - Math.floor(x); };
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function print(c: HTMLCanvasElement, s: Stream, all: boolean) {
  const w = c.clientWidth, h = c.clientHeight, d = Math.min(devicePixelRatio || 1, 2), n = s.text.length;
  if (!w || !n) return;
  if (c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); all = true; }
  const g = c.getContext("2d")!, cw = w / COLS, ch = h / ROWS, now = calm() ? 0 : performance.now() / 1000;
  g.setTransform(d, 0, 0, d, 0, 0);
  g.font = `500 ${cw * 1.5}px ${getComputedStyle(c).fontFamily}`;
  g.textAlign = "center"; g.textBaseline = "middle";
  for (let j = 0; j < ROWS; j++) {
    const off = Math.floor(now * (0.7 + j * 0.12)) + j * 61;
    if (!all && s.off[j] === off) continue; // this row has not moved
    s.off[j] = off;
    g.clearRect(0, j * ch, w, ch);
    const near = (j + 1) / ROWS;
    g.fillStyle = `rgba(252,236,208,${(0.16 + 0.42 * near).toFixed(2)})`;
    for (let i = 0; i < COLS; i++) {
      const q = i - off, k = ((q % n) + n) % n;
      if (s.text[k] !== " " && hash(s.word[k]! + Math.floor(q / n) * 51, j) < near * 1.05) g.fillText(s.text[k]!, (i + 0.5) * cw, (j + 0.5) * ch);
    }
  }
}

/** Fills the canvas while it is on screen. One timer serves every scene, and stops when none is visible. */
export function flow(canvas: HTMLCanvasElement, amounts: string[]): () => void {
  const stream: Stream = { text: "", word: [], off: [] };
  amounts.forEach((a, k) => { for (const c of `${a}   `) { stream.text += c; stream.word.push(k); } });
  const again = () => visible.has(canvas) && print(canvas, stream, true);
  const seen = new IntersectionObserver(([e]) => {
    if (e!.isIntersecting) { visible.set(canvas, stream); print(canvas, stream, true); } else visible.delete(canvas);
    if (visible.size && !timer && !calm()) timer = window.setInterval(() => { if (!document.hidden) visible.forEach((s, c) => print(c, s, false)); }, 100);
    if (!visible.size) { clearInterval(timer); timer = 0; }
  });
  const size = new ResizeObserver(again);
  seen.observe(canvas); size.observe(canvas);
  document.fonts.load(`500 12px ${getComputedStyle(canvas).fontFamily}`, "₹1").then(again, () => {});
  return () => { seen.disconnect(); size.disconnect(); visible.delete(canvas); if (!visible.size) { clearInterval(timer); timer = 0; } };
}
