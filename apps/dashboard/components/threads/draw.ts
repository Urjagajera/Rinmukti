/** Draws a thread picture and moves it gently towards the next one. Knows nothing about money. */
import type { Layout, Thread } from "@/lib/threads";

type Rgb = [number, number, number];
const TONES = ["--brand", "--b1", "--b2", "--b3", "--b4"];
const css = ([r, g, b]: Rgb, a: number) => `rgba(${r},${g},${b},${a})`;

interface Live { to: Thread; path: number[]; speed: number[]; alpha: number; tie: number; ease: number }
export interface Drag { id: string; x: number; y: number; /** Only pointed at, not held. */ soft?: boolean }

export function startDrawing(canvas: HTMLCanvasElement) {
  const g = canvas.getContext("2d")!, calm = matchMedia("(prefers-reduced-motion: reduce)");
  let layout: Layout | null = null, live: Live[] = [], drag: Drag | null = null, frame = 0, seen = true;
  let colours: Rgb[] = [], late: Rgb = [0, 0, 0], paper: Rgb = [0, 0, 0];
  const gap = { y: 0, h: 0, a: 0 };

  function readColours() {
    const one = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
    const probe = canvas.parentElement!.appendChild(document.createElement("i"));
    const read = (name: string): Rgb => {
      probe.style.color = `var(${name})`;
      one.fillStyle = getComputedStyle(probe).color; one.fillRect(0, 0, 1, 1);
      const [r, gr, b] = one.getImageData(0, 0, 1, 1).data; return [r!, gr!, b!];
    };
    colours = TONES.map(read); late = read("--late"); paper = read("--page"); probe.remove();
    wake();
  }
  const wake = () => { if (!frame && seen && layout) frame = requestAnimationFrame(draw); };

  function draw(now: number) {
    frame = 0;
    const l = layout!, still = calm.matches, d = Math.min(devicePixelRatio || 1, 2), W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W) return;
    if (canvas.width !== Math.round(W * d) || canvas.height !== Math.round(H * d)) { canvas.width = Math.round(W * d); canvas.height = Math.round(H * d); }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H); g.lineCap = "butt";
    const width = Math.max(1.1, Math.min(2.7, l.step * 0.62));
    const tone = (t: Thread) => (t.tone < 0 ? late : colours[t.tone % colours.length]!);
    // First the pale ribbon under each thread, so that neighbours read as one cloth and do not shimmer.
    const curves = live.map((v, i) => {
      const { to } = v, pulled = drag && drag.id === to.id && to.loose;
      const aim = pulled ? pull(to.path, drag!, to.k) : to.path, was = v.path[6]!, held = still || (pulled && !drag!.soft);
      for (let j = 0; j < 8; j++) {
        const far = aim[j]! - v.path[j]!;
        // Held threads follow the hand. Free ones are springs: they run a little too far and come back.
        v.speed[j] = held ? far * (still ? 1 : 0.35) : v.speed[j]! * 0.8 + far * v.ease * 0.3;
        v.path[j]! += v.speed[j]!;
      }
      // But never through the bill they are tied to.
      if (to.tied && was <= to.path[6]! && v.path[6]! > to.path[6]!) { v.path[6] = to.path[6]!; v.speed[6] = 0; }
      v.alpha += (to.alpha - v.alpha) * (still ? 1 : 0.09);
      v.tie += (+to.tied - v.tie) * (still ? 1 : 0.07);
      if (v.alpha < 0.015) return null;
      const p = v.path, turn = to.tone * 1.3 + i * 0.03, sway = still ? 0 : to.loose ? 9 : 2.6;
      const a = Math.sin(now / 1500 + turn) * sway, b = Math.cos(now / 1900 + turn * 1.2) * sway, tip = !still && to.loose ? Math.sin(now / 1100 + turn * 2) * 4 : 0;
      const c = new Path2D(); c.moveTo(p[0]!, p[1]!); c.bezierCurveTo(p[2]!, p[3]! + a, p[4]!, p[5]! + b, p[6]!, p[7]! + tip);
      if (!to.loose) { g.strokeStyle = css(tone(to).map((x, j) => x * 0.55 + paper[j]! * 0.45) as Rgb, v.alpha); g.lineWidth = l.step + 0.6; g.stroke(c); }
      return c;
    });
    live.forEach((v, i) => {
      const c = curves[i]; if (!c) return;
      const ink = tone(v.to);
      g.strokeStyle = css(ink, v.alpha * 0.94); g.lineWidth = width; g.stroke(c);
      if (v.tie > 0.02) { g.fillStyle = css(ink, v.alpha * v.tie); g.fillRect(v.path[6]!, v.path[7]! - l.step / 2, l.block.w * v.tie, l.step + 0.35); }
      // A glint now and then: money on its way.
      if (!still && i % 5 === 0 && v.alpha > 0.5 && !v.to.loose) {
        g.strokeStyle = "rgba(255,255,255,.5)"; g.setLineDash([28, 900]); g.lineDashOffset = -(now / 7 + i * 173); g.stroke(c); g.setLineDash([]);
      }
    });
    // The gap: an empty part of the bill, with the missing threads as dashes.
    const top = l.holes[0], end = l.holes.at(-1), k = still ? 1 : 0.12;
    if (top && end) { if (gap.a < 0.02) { gap.y = top.y; gap.h = end.y + end.h - top.y; } gap.y += (top.y - gap.y) * k; gap.h += (end.y + end.h - top.y - gap.h) * k; }
    gap.a += ((top ? 1 : 0) - gap.a) * k;
    if (gap.a > 0.02) {
      for (const h of l.holes) {
        const y = l.holes.length > 1 ? h.y : gap.y, tall = l.holes.length > 1 ? h.h : gap.h;
        g.fillStyle = css(late, gap.a * (still ? 0.22 : 0.16 + 0.1 * Math.sin(now / 420))); g.fillRect(h.x, y, h.w, tall);
        g.strokeStyle = css(late, gap.a); g.lineWidth = 2; g.strokeRect(h.x + 1, y + 1, h.w - 2, Math.max(2, tall - 2));
        const reach = W < 600 ? 24 : 84, fade = g.createLinearGradient(h.x - reach, 0, h.x, 0);
        fade.addColorStop(0, css(late, 0)); fade.addColorStop(1, css(late, gap.a));
        g.strokeStyle = fade; g.lineWidth = width * 0.8; g.setLineDash([6, 5]); g.lineDashOffset = still ? 0 : -now / 60; g.beginPath();
        for (let q = y + l.step / 2; q < y + tall; q += l.step) { g.moveTo(h.x - reach, q); g.lineTo(h.x - 2, q); }
        g.stroke(); g.setLineDash([]);
      }
    }
    if (!still) wake();
  }

  const look = new IntersectionObserver(([e]) => { seen = e!.isIntersecting; wake(); });
  const theme = new MutationObserver(readColours);
  look.observe(canvas); theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  readColours();

  return {
    show(next: Layout) {
      // The same thread keeps its place, so a picture turns into the next one. New threads arrive from the left.
      const old = new Map(live.map((v) => [`${v.to.id} ${v.to.k}`, v]));
      live = next.threads.map((to, i) => {
        const v = old.get(`${to.id} ${to.k}`);
        return v ? { ...v, to } : { to, path: to.path.map((x, j) => (j === 0 ? x - 80 : j === 4 ? x - 160 : j === 6 ? x - 260 : x)), speed: Array<number>(8).fill(0), alpha: 0, tie: 0, ease: 0.055 + 0.05 * ((i * 0.618) % 1) };
      });
      layout = next; wake();
    },
    pull(next: Drag | null) { drag = next; wake(); },
    stop() { cancelAnimationFrame(frame); look.disconnect(); theme.disconnect(); layout = null; },
  };
}

/** The end of a loose thread follows the pointer. */
function pull(path: number[], { x, y }: Drag, k: number): number[] {
  const [x0, y0] = path as [number, number], ex = x - 6 * ((k * 0.618) % 1), ey = y + ((k * 0.382) % 1 - 0.5) * 26;
  return [x0, y0, x0 + (ex - x0) * 0.45, y0, ex - (ex - x0) * 0.4, ey + 6, ex, ey];
}
