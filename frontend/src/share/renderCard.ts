/**
 * Social share cards, drawn with the Canvas 2D API.
 *
 * Style mirrors the site ("modern bold civic"): deep navy bands, civic gold
 * accent, white ground, heavy Archivo. Flat: no gradients, shadows or pills.
 * Party colour only ever appears as a small square.
 *
 * Usage: `const assets = await loadAssets(member)` (photo + fonts, cached),
 * then `drawCard(canvas, data, assets, variant, format)` (synchronous, cheap).
 */
import type { Analysis, Finance, IssueComparison, Member, Verdict } from "../types";

export type Variant = "scorecard" | "good" | "bad" | "money";
export type Format = "square" | "portrait" | "story" | "landscape";

export const VARIANTS: Array<{ id: Variant; label: string; needsAnalysis: boolean }> = [
  { id: "scorecard", label: "Scorecard", needsAnalysis: false },
  { id: "good", label: "The Good", needsAnalysis: true },
  { id: "bad", label: "The Bad", needsAnalysis: true },
  { id: "money", label: "Follow the Money", needsAnalysis: false },
];
export const FORMATS: Array<{ id: Format; label: string; hint: string; w: number; h: number }> = [
  { id: "square", label: "Square", hint: "1080 × 1080", w: 1080, h: 1080 },
  { id: "portrait", label: "Portrait", hint: "1080 × 1350 · Instagram", w: 1080, h: 1350 },
  { id: "story", label: "Story", hint: "1080 × 1920", w: 1080, h: 1920 },
  { id: "landscape", label: "Landscape", hint: "1200 × 675 · X, LinkedIn", w: 1200, h: 675 },
];

export type CardData = {
  member: Member;
  analysis: Analysis | null;
  finance: Finance | null;
  partyAlignment: number | null;
};
export type Assets = { photo: HTMLImageElement | null };

export const SITE_HOST = "d2q701zenwu6tn.cloudfront.net";

// ---------- palette (light theme tokens from styles.css) ----------
const C = {
  navy: "#0b1f3f",
  navy2: "#15305c",
  onNavy2: "#b8c3d8",
  gold: "#e3a000",
  goldHi: "#f5b81c",
  goldDeep: "#b87b00",
  king: "#946000",
  ink: "#0c1322",
  ink2: "#394254",
  muted: "#5d6677",
  hair: "#dfe3ea",
  hair2: "#c3c9d4",
  paper: "#ffffff",
  paper2: "#f2f4f7",
  good: "#12814a",
  mid: "#d18c00",
  midText: "#8f5b00",
  bad: "#c91d2d",
  na: "#8a93a3",
  D: "#1b5fd8",
  R: "#d9233b",
  I: "#7b3fd1",
};
const PARTY_COLOR: Record<string, string> = { D: C.D, R: C.R, I: C.I };
const PARTY_NAME: Record<string, string> = { D: "Democrat", R: "Republican", I: "Independent" };
const VERDICT: Record<Verdict, { label: string; color: string; text: string }> = {
  consistent: { label: "Consistent", color: C.good, text: C.good },
  mixed: { label: "Mixed", color: C.mid, text: C.midText },
  contradictory: { label: "Contradictory", color: C.bad, text: C.bad },
  "insufficient-data": { label: "Not enough data", color: C.na, text: C.muted },
};
const FAMILY = 'Archivo, "Archivo Fallback", Arial, Helvetica, sans-serif';
const STATE_NAMES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
  MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee",
  TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  DC: "District of Columbia", PR: "Puerto Rico", GU: "Guam", VI: "U.S. Virgin Islands", AS: "American Samoa", MP: "Northern Mariana Islands",
};
const DELEGATES = new Set(["DC", "PR", "GU", "VI", "AS", "MP"]);

// ---------- assets ----------
const photos = new Map<string, Promise<HTMLImageElement | null>>();
export function photoUrl(id: string) {
  return `https://unitedstates.github.io/images/congress/450x550/${id}.jpg`;
}
function loadPhoto(id: string, skip: boolean): Promise<HTMLImageElement | null> {
  if (skip) return Promise.resolve(null);
  let p = photos.get(id);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      const t = window.setTimeout(() => resolve(null), 10000);
      img.onload = () => {
        window.clearTimeout(t);
        resolve(img.naturalWidth > 0 ? img : null);
      };
      img.onerror = () => {
        window.clearTimeout(t);
        resolve(null);
      };
      img.src = photoUrl(id);
    });
    photos.set(id, p);
  }
  return p;
}

let fontsReady: Promise<void> | null = null;
export function loadFonts(): Promise<void> {
  if (!fontsReady) {
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    const loads = fonts
      ? Promise.all(["900 64px Archivo", "800 64px Archivo", "700 64px Archivo", "600 64px Archivo", "500 64px Archivo"].map((f) => fonts.load(f))).then(
          () => undefined,
        )
      : Promise.resolve();
    // never block the card on a slow font CDN for more than a few seconds
    fontsReady = Promise.race([loads.catch(() => undefined), new Promise<void>((r) => window.setTimeout(r, 4000))]);
  }
  return fontsReady;
}

/** `knownMissing`: the site already saw this member's photo 404, so don't request it again. */
export async function loadAssets(member: Member, knownMissing = false): Promise<Assets> {
  const [photo] = await Promise.all([loadPhoto(member.id, knownMissing), loadFonts()]);
  return { photo };
}

// ---------- text helpers ----------
type Ctx = CanvasRenderingContext2D;
type FontOpts = { wide?: boolean; track?: number };

function font(ctx: Ctx, weight: number, size: number, o: FontOpts = {}) {
  ctx.font = `${weight} ${Math.round(size * 10) / 10}px ${FAMILY}`;
  const c = ctx as Ctx & { fontStretch?: string; letterSpacing?: string };
  if ("fontStretch" in c) c.fontStretch = o.wide ? "semi-expanded" : "normal";
  if ("letterSpacing" in c) c.letterSpacing = o.track ? `${(o.track * size).toFixed(2)}px` : "0px";
}
const tw = (ctx: Ctx, s: string) => ctx.measureText(s).width;

/** Shorten `text` with an ellipsis until it fits `max` px. */
export function ellipsize(ctx: Ctx, text: string, max: number): string {
  if (tw(ctx, text) <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tw(ctx, text.slice(0, mid).trimEnd() + "…") <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? text.slice(0, lo).trimEnd().replace(/[,;:\-–—]$/, "") + "…" : "…";
}

/** Word-wrap into at most `maxLines` lines; the last line gets an ellipsis if text remains. */
export function wrap(ctx: Ctx, text: string, max: number, maxLines = Infinity): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  let i = 0;
  for (; i < words.length; i++) {
    let w = words[i];
    const next = cur ? `${cur} ${w}` : w;
    if (tw(ctx, next) <= max) {
      cur = next;
      continue;
    }
    if (cur) {
      lines.push(cur);
      cur = "";
      if (lines.length === maxLines) break;
    }
    // a single word wider than the line: hard-break it
    while (tw(ctx, w) > max && w.length > 1) {
      let n = w.length - 1;
      while (n > 1 && tw(ctx, w.slice(0, n) + "-") > max) n--;
      lines.push(w.slice(0, n) + "-");
      w = w.slice(n);
      if (lines.length === maxLines) break;
    }
    if (lines.length === maxLines) break;
    cur = w;
  }
  if (cur && lines.length < maxLines) {
    lines.push(cur);
    i = words.length;
  }
  if (i < words.length && lines.length) {
    const last = lines.length - 1;
    lines[last] = ellipsize(ctx, lines[last] + " " + words.slice(i).join(" "), max);
  }
  return lines;
}

const ABBREV = /^(?:(?:[A-Za-z]\.)+|Rep\.|Sen\.|Mr\.|Mrs\.|Ms\.|Dr\.|Jr\.|Sr\.|St\.|Gov\.|Pres\.|No\.|vs\.|Inc\.|Co\.|Corp\.|Gen\.|Lt\.|Col\.)$/;
/** First sentence of a paragraph (skips "U.S.", "Rep." and friends). */
export function firstSentence(text: string): string {
  const s = (text || "").replace(/\s+/g, " ").trim();
  const re = /[.!?]["'”’)]?\s+(?=["'“‘(]?[A-Z0-9])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const end = m.index + 1;
    const before = s.slice(0, end);
    const lastWord = before.slice(before.lastIndexOf(" ") + 1);
    if (ABBREV.test(lastWord)) continue;
    return s.slice(0, m.index + m[0].trimEnd().length).trim();
  }
  return s;
}

const SMALL = new Set(["of", "and", "the", "for", "to", "in", "on", "at", "by", "a", "an", "or"]);
const ACRO = new Set(["PAC", "LLC", "USA", "US", "AFL-CIO", "UAW", "IBEW", "SEIU", "AFSCME", "NRA", "LLP", "PC", "NA", "II", "III", "IV", "AT&T", "UPS", "CWA", "NEA", "AFT", "UFCW"]);
/** FEC names come in ALL CAPS; title-case them for the card (acronyms kept). */
export function niceName(name: string): string {
  const s = (name || "").replace(/\s+/g, " ").trim();
  if (!s || s !== s.toUpperCase()) return s;
  return s
    .replace(/\bPOLITICAL ACTION COMMITTEE\b/g, "PAC")
    .replace(/\b(?:[A-Z] ){2,}[A-Z]\b/g, (m) => m.replace(/ /g, ""))
    .split(" ")
    .map((w, i) => {
      const bare = w.replace(/[^A-Z&-]/g, "");
      if (ACRO.has(bare) || (bare.length <= 4 && !/[AEIOUY]/.test(bare))) return w;
      const lw = w.toLowerCase();
      if (i > 0 && SMALL.has(lw)) return lw;
      return lw.replace(/(^|[-/(])([a-z])/g, (_, a, b) => a + b.toUpperCase());
    })
    .join(" ");
}

export const money = (n: number | null | undefined) => {
  if (n == null || Number.isNaN(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;
  return `$${Math.round(n)}`;
};

// ---------- derived numbers ----------
function clampScore(v: number | null | undefined): number | null {
  return v == null || Number.isNaN(v) ? null : Math.max(0, Math.min(100, Math.round(v)));
}
function tone(v: number | null): string {
  return v == null ? C.na : v >= 70 ? C.good : v >= 40 ? C.mid : C.bad;
}
export function influenceSignal(a: Analysis | null): number | null {
  if (!a || a.donorAlignment == null || a.overallAlignment == null) return null;
  return clampScore((a.donorAlignment + 100 - a.overallAlignment) / 2);
}
function moneyMix(f: Finance) {
  const t = f.totals;
  const parts = [
    { k: "Small donors", v: Math.max(0, t.individualUnitemized || 0), c: C.gold },
    { k: "Large individual", v: Math.max(0, t.individualItemized || 0), c: C.navy2 },
    { k: "PACs", v: Math.max(0, t.pacContributions || 0), c: C.muted },
    { k: "Party & self", v: Math.max(0, (t.partyContributions || 0) + (t.candidateSelfFunding || 0)), c: C.hair2 },
  ];
  const sum = parts.reduce((s, p) => s + p.v, 0);
  const pct = (v: number) => (sum > 0 ? Math.round((v / sum) * 100) : null);
  return { parts, sum, small: pct(parts[0].v), pac: pct(parts[2].v) };
}

function whereLine(m: Member, short = false): string {
  const st = STATE_NAMES[m.state] ?? m.state;
  if (m.chamber === "senate") return `${short ? "Senator" : "U.S. Senator"} · ${st}`;
  if (DELEGATES.has(m.state)) return `Delegate · ${st}`;
  return `${short ? "Rep." : "U.S. Representative"} · ${st} ${m.district === 0 ? "At-large" : `District ${m.district}`}`;
}
function kickerLine(m: Member): string {
  const party = PARTY_NAME[m.party] ?? m.party;
  if (m.chamber === "senate") return `${party} · ${m.state} · Senate`;
  if (DELEGATES.has(m.state)) return `${party} · ${m.state} · Delegate`;
  return `${party} · ${m.districtKey ?? (m.district === 0 ? `${m.state}-AL` : `${m.state}-${m.district}`)}`;
}
function initials(m: Member): string {
  if (m.first && m.last) return (m.first[0] + m.last[0]).toUpperCase();
  const parts = m.name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

// ---------- brand ----------
const CROWN_BODY = "M3.2 15 2.5 6l6 4.6L14 4l5.5 6.6 6-4.6-.7 9z";
const CROWN_TICK = "M11.1 9.9l2 2 3.9-4.1";
function drawCrown(ctx: Ctx, x: number, y: number, w: number) {
  const s = w / 28;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = C.goldHi;
  ctx.fill(new Path2D(CROWN_BODY));
  ctx.fillStyle = C.goldDeep;
  ctx.fillRect(3, 13.2, 22, 3.6);
  ctx.fillStyle = C.goldHi;
  ctx.fillRect(1, 2.6, 3, 3);
  ctx.fillRect(12.5, 0.4, 3, 3);
  ctx.fillRect(24, 2.6, 3, 3);
  ctx.strokeStyle = C.navy;
  ctx.lineWidth = 1.7;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke(new Path2D(CROWN_TICK));
  ctx.restore();
}
/** "politic" + gold "king" with the crown over "king"; baseline at y. Returns width. */
function drawWordmark(ctx: Ctx, x: number, y: number, size: number): number {
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  font(ctx, 600, size, { wide: true, track: -0.045 });
  ctx.fillStyle = "#ffffff";
  ctx.fillText("politic", x, y);
  const w1 = tw(ctx, "politic");
  font(ctx, 900, size, { wide: true, track: -0.04 });
  ctx.fillStyle = C.goldHi;
  ctx.fillText("king", x + w1, y);
  const w2 = tw(ctx, "king");
  const cw = size * 0.98;
  drawCrown(ctx, x + w1 + w2 / 2 - cw / 2, y - size * 0.79 - (cw * 18) / 28 + size * 0.02, cw);
  return w1 + w2;
}

// ---------- portrait ----------
function drawPortrait(ctx: Ctx, m: Member, photo: HTMLImageElement | null, x: number, y: number, w: number, h: number) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = C.navy2;
  ctx.fillRect(x, y, w, h);
  if (photo) {
    // object-fit: cover, biased to the top (faces)
    const ir = photo.naturalWidth / photo.naturalHeight;
    const r = w / h;
    let sw = photo.naturalWidth;
    let sh = photo.naturalHeight;
    let sx = 0;
    let sy = 0;
    if (ir > r) {
      sw = sh * r;
      sx = (photo.naturalWidth - sw) / 2;
    } else {
      sh = sw / r;
      sy = (photo.naturalHeight - sh) * 0.2;
    }
    ctx.drawImage(photo, sx, sy, sw, sh, x, y, w, h);
  } else {
    // same fallback as <Portrait>: silhouette on navy, gold band, initials (viewBox 225×275, slice)
    const s = Math.max(w / 225, h / 275);
    const ox = x + (w - 225 * s) / 2;
    const oy = y + (h - 275 * s) / 2;
    ctx.translate(ox, oy);
    ctx.scale(s, s);
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.beginPath();
    ctx.ellipse(112.5, 104, 43, 52, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fill(new Path2D("M18 275c6-58 40-92 94.5-92S201 217 207 275z"));
    ctx.fillStyle = C.gold;
    ctx.fillRect(0, 222, 225, 53);
    ctx.fillStyle = C.navy;
    font(ctx, 900, 42, { track: 0.02 });
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(initials(m), 112.5, 262);
  }
  ctx.restore();
}

// ---------- block layout ----------
type Block = {
  /** height at scale k for width w */
  h: (k: number) => number;
  draw: (y: number, k: number) => void;
  /** gap above this block (base px, scaled by k) */
  gap?: number;
  /** drop order when space runs out: higher drops first; undefined = never dropped */
  drop?: number;
};
type Rect = { x: number; y: number; w: number; h: number };

function layout(ctx: Ctx, blocks: Block[], r: Rect, kMax: number, kSoft: number, kMin: number) {
  let active = blocks.slice();
  const total = (k: number) => active.reduce((s, b, i) => s + (i ? (b.gap ?? 0) * k : 0) + b.h(k), 0);
  const fitIn = (hi: number, lo: number) => {
    for (let k = hi; k >= lo - 1e-6; k -= 0.02) if (total(k) <= r.h) return k;
    return null;
  };
  let k: number | null = null;
  for (;;) {
    k = fitIn(kMax, kSoft);
    if (k != null) break;
    const victims = active.filter((b) => b.drop != null);
    if (!victims.length) break;
    const v = victims.reduce((a, b) => ((b.drop ?? 0) > (a.drop ?? 0) ? b : a));
    active = active.filter((b) => b !== v);
  }
  if (k == null) k = fitIn(kSoft, kMin) ?? kMin;
  const used = total(k);
  const spare = Math.max(0, r.h - used);
  // breathe: spread a little spare space into the gaps, then sit the stack slightly above centre
  const gaps = Math.max(1, active.length - 1);
  const extra = Math.min(spare * 0.5, gaps * 26 * k) / gaps;
  const lead = Math.min((spare - extra * gaps) * 0.3, 80 * k);
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x - 4, r.y - 4, r.w + 8, r.h + 8);
  ctx.clip();
  let y = r.y + lead;
  active.forEach((b, i) => {
    if (i) y += (b.gap ?? 0) * k! + (active.length > 1 ? extra : 0);
    b.draw(y, k!);
    y += b.h(k!);
  });
  ctx.restore();
}

// generic blocks ------------------------------------------------------------
function textBlock(
  ctx: Ctx,
  r: Rect,
  text: string,
  o: { weight: number; size: number; color: string; lh?: number; maxLines?: number; wide?: boolean; track?: number; upper?: boolean; gap?: number; drop?: number },
): Block {
  const t = o.upper ? text.toUpperCase() : text;
  const lh = o.lh ?? 1.3;
  const lines = (k: number) => {
    font(ctx, o.weight, o.size * k, o);
    return wrap(ctx, t, r.w, o.maxLines ?? Infinity);
  };
  return {
    gap: o.gap,
    drop: o.drop,
    h: (k) => lines(k).length * o.size * k * lh,
    draw: (y, k) => {
      const ls = lines(k);
      ctx.fillStyle = o.color;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ls.forEach((l, i) => ctx.fillText(l, r.x, y + o.size * k * (i * lh + (lh + 0.72) / 2)));
    },
  };
}

function kicker(ctx: Ctx, r: Rect, label: string, color = C.king): Block {
  const size = 22;
  return {
    h: (k) => size * k * 1.2,
    draw: (y, k) => {
      const s = size * k;
      ctx.fillStyle = C.gold;
      ctx.fillRect(r.x, y + s * 0.12, s * 0.95, s * 0.95);
      font(ctx, 800, s, { track: 0.12 });
      ctx.fillStyle = color;
      ctx.textBaseline = "alphabetic";
      ctx.textAlign = "left";
      ctx.fillText(ellipsize(ctx, label.toUpperCase(), r.w - s * 1.6), r.x + s * 1.5, y + s * 1.02);
    },
  };
}

function headline(ctx: Ctx, r: Rect, text: string, size = 56): Block {
  return textBlock(ctx, r, text, { weight: 900, size, color: C.ink, lh: 1.02, maxLines: 2, wide: true, track: -0.03, gap: 14 });
}

function note(ctx: Ctx, r: Rect, text: string, gap = 26): Block {
  return textBlock(ctx, r, text, { weight: 600, size: 32, color: C.muted, lh: 1.3, maxLines: 3, gap });
}

function sectionLabel(ctx: Ctx, r: Rect, label: string, gap = 34, drop?: number): Block {
  return textBlock(ctx, r, label, { weight: 800, size: 20, color: C.ink, upper: true, track: 0.1, maxLines: 1, lh: 1.2, gap, drop });
}

/** Coloured square + bold uppercase label (verdicts, support/oppose). Returns width. */
function stamp(ctx: Ctx, x: number, baseline: number, size: number, label: string, color: string, textColor = color, align: "left" | "right" = "left") {
  font(ctx, 900, size, { track: 0.08 });
  const t = label.toUpperCase();
  const w = tw(ctx, t) + size * 1.25;
  const x0 = align === "right" ? x - w : x;
  ctx.fillStyle = color;
  ctx.fillRect(x0, baseline - size * 0.8, size * 0.82, size * 0.82);
  ctx.fillStyle = textColor;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(t, x0 + size * 1.25, baseline);
  return w;
}

/** Issue row: hairline, issue name + verdict stamp, then up to two lines of text. */
function issueRow(ctx: Ctx, r: Rect, it: IssueComparison, text: string, drop: number | undefined, lines = 2): Block {
  const v = VERDICT[it.verdict] ?? VERDICT["insufficient-data"];
  const body = (k: number) => {
    font(ctx, 500, 27 * k);
    return text ? wrap(ctx, text, r.w, lines) : [];
  };
  const head = 38;
  return {
    gap: 22,
    drop,
    h: (k) => k * (20 + head * 1.05) + body(k).length * 27 * k * 1.32 + (text ? 6 * k : 0),
    draw: (y, k) => {
      ctx.fillStyle = C.hair;
      ctx.fillRect(r.x, y, r.w, Math.max(1, 2 * k));
      const base = y + k * (20 + head * 0.82);
      const sw = stamp(ctx, r.x + r.w, base - 4 * k, 20 * k, v.label, v.color, v.text, "right");
      font(ctx, 900, head * k, { wide: true, track: -0.02 });
      ctx.fillStyle = C.ink;
      ctx.textAlign = "left";
      ctx.fillText(ellipsize(ctx, it.issue, r.w - sw - 24 * k), r.x, base);
      const ls = body(k);
      font(ctx, 500, 27 * k);
      ctx.fillStyle = C.ink2;
      const top = y + k * (20 + head * 1.05) + 6 * k;
      ls.forEach((l, i) => ctx.fillText(l, r.x, top + 27 * k * (i * 1.32 + 1.0)));
    },
  };
}

/** Big number callout: [number] + label (+ hint) to its right. */
function statCallout(ctx: Ctx, r: Rect, value: string, color: string, label: string, hint: string, gap = 26, drop?: number): Block {
  const num = 104;
  const textW = (k: number) => {
    font(ctx, 900, num * k, { wide: true, track: -0.04 });
    return r.w - tw(ctx, value) - 28 * k;
  };
  const hintLines = (k: number) => {
    if (!hint) return [];
    const w = textW(k);
    font(ctx, 500, 24 * k);
    return wrap(ctx, hint, w, 2);
  };
  const labelLines = (k: number) => {
    const w = textW(k);
    font(ctx, 800, 30 * k, { track: -0.01 });
    return wrap(ctx, label, w, 2);
  };
  const textH = (k: number) => labelLines(k).length * 30 * k * 1.15 + (hint ? 8 * k + hintLines(k).length * 24 * k * 1.3 : 0);
  return {
    gap,
    drop,
    h: (k) => Math.max(num * k * 0.88, textH(k)) + 4 * k,
    draw: (y, k) => {
      const nh = num * k * 0.72; // cap height approx
      const boxH = Math.max(num * k * 0.88, textH(k));
      font(ctx, 900, num * k, { wide: true, track: -0.04 });
      ctx.fillStyle = color;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      const nw = tw(ctx, value);
      ctx.fillText(value, r.x, y + (boxH + nh) / 2);
      const tx = r.x + nw + 28 * k;
      let ty = y + (boxH - textH(k)) / 2;
      const ll = labelLines(k);
      ctx.textAlign = "left";
      font(ctx, 800, 30 * k, { track: -0.01 });
      ctx.fillStyle = C.ink;
      ll.forEach((l) => {
        ty += 30 * k * 1.15;
        ctx.fillText(l, tx, ty - 30 * k * 0.22);
      });
      if (hint) {
        ty += 8 * k;
        const hl = hintLines(k);
        font(ctx, 500, 24 * k);
        ctx.fillStyle = C.muted;
        hl.forEach((l) => {
          ty += 24 * k * 1.3;
          ctx.fillText(l, tx, ty - 24 * k * 0.3);
        });
      }
    },
  };
}

/** Bullet list item with a small coloured square. */
function bullet(ctx: Ctx, r: Rect, text: string, color: string, drop?: number, maxLines = 2): Block {
  const size = 26;
  const indent = 30;
  const lines = (k: number) => {
    font(ctx, 500, size * k);
    return wrap(ctx, text, r.w - indent * k, maxLines);
  };
  return {
    gap: 14,
    drop,
    h: (k) => lines(k).length * size * k * 1.32,
    draw: (y, k) => {
      const ls = lines(k);
      ctx.fillStyle = color;
      ctx.fillRect(r.x, y + size * k * 0.42, 13 * k, 13 * k);
      font(ctx, 500, size * k);
      ctx.fillStyle = C.ink2;
      ctx.textAlign = "left";
      ls.forEach((l, i) => ctx.fillText(l, r.x + indent * k, y + size * k * (i * 1.32 + 1.0)));
    },
  };
}

/** N equal columns of big figures with a coloured left rule (the site's .score look). */
function figureRow(
  ctx: Ctx,
  r: Rect,
  items: Array<{ label: string; value: string; suffix?: string; color: string; hint?: string }>,
  o: { num: number; gap?: number },
): Block {
  const n = items.length;
  const colGap = 28;
  const colW = (k: number) => (r.w - colGap * k * (n - 1)) / n;
  const inner = (k: number) => colW(k) - 26 * k;
  const labelSize = (k: number) => {
    let s = 19 * k;
    font(ctx, 800, s, { track: 0.09 });
    const longest = Math.max(...items.flatMap((it) => it.label.toUpperCase().split(" ").map((w) => tw(ctx, w))));
    if (longest > inner(k) * 0.95) s *= (inner(k) * 0.95) / longest;
    return s;
  };
  const labelLines = (k: number, t: string) => {
    font(ctx, 800, labelSize(k), { track: 0.09 });
    return wrap(ctx, t.toUpperCase(), inner(k), 2);
  };
  const hintLines = (k: number, t?: string) => {
    if (!t) return [];
    font(ctx, 500, 21 * k);
    return wrap(ctx, t, inner(k), 2);
  };
  const labelH = (k: number) => Math.max(...items.map((it) => labelLines(k, it.label).length)) * labelSize(k) * 1.25;
  const hintH = (k: number) => Math.max(0, ...items.map((it) => hintLines(k, it.hint).length)) * 21 * k * 1.3;
  const numFont = (k: number) => {
    // shrink the figure if the widest value doesn't fit its column
    // (suffix such as "/100" is set at ~22% of the figure size, plus a small gap)
    let s = o.num * k;
    const widest = Math.max(
      ...items.map((it) => {
        font(ctx, 900, s, { wide: true, track: -0.04 });
        const v = tw(ctx, it.value);
        if (!it.suffix) return v;
        font(ctx, 700, s * 0.22);
        return v + 6 * k + tw(ctx, it.suffix);
      }),
    );
    if (widest > inner(k) * 0.98) s *= (inner(k) * 0.98) / widest;
    return s;
  };
  const h = (k: number) => labelH(k) + 10 * k + numFont(k) * 0.86 + (hintH(k) ? 12 * k + hintH(k) : 0);
  return {
    gap: o.gap,
    h,
    draw: (y, k) => {
      const ns = numFont(k);
      items.forEach((it, i) => {
        const x = r.x + i * (colW(k) + colGap * k);
        ctx.fillStyle = it.color;
        ctx.fillRect(x, y, 8 * k, h(k));
        const tx = x + 26 * k;
        let ty = y;
        const ls = labelSize(k);
        const ll = labelLines(k, it.label);
        ctx.fillStyle = C.ink;
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        ll.forEach((l, j) => ctx.fillText(l, tx, ty + ls * (j * 1.25 + 0.95)));
        ty += labelH(k) + 10 * k;
        const empty = it.value === "—";
        // a missing figure is a short muted dash, not a full-size bar
        font(ctx, 900, empty ? ns * 0.6 : ns, { wide: true, track: -0.04 });
        ctx.fillStyle = empty ? C.na : C.ink;
        ctx.fillText(it.value, tx, ty + (empty ? ns * 0.5 : ns * 0.74));
        if (it.suffix) {
          const vw = tw(ctx, it.value);
          font(ctx, 700, ns * 0.22);
          ctx.fillStyle = C.muted;
          ctx.fillText(it.suffix, tx + vw + 6 * k, ty + ns * 0.74);
        }
        ty += ns * 0.86;
        const hl = hintLines(k, it.hint);
        if (hl.length) {
          ty += 12 * k;
          ctx.fillStyle = C.muted;
          hl.forEach((l, j) => ctx.fillText(l, tx, ty + 21 * k * (j * 1.3 + 0.95)));
        }
      });
    },
  };
}

/** Name ··· amount row under a hairline, optional leading stamp. */
function moneyRow(ctx: Ctx, r: Rect, name: string, amount: string, lead?: { label: string; color: string }, drop?: number): Block {
  const size = 28;
  return {
    gap: 4,
    drop,
    h: (k) => size * k * 2.0,
    draw: (y, k) => {
      ctx.fillStyle = C.hair;
      ctx.fillRect(r.x, y, r.w, Math.max(1, 2 * k));
      const base = y + size * k * 1.36;
      font(ctx, 900, size * k, { wide: true });
      ctx.fillStyle = C.ink;
      ctx.textAlign = "right";
      ctx.fillText(amount, r.x + r.w, base);
      const aw = tw(ctx, amount);
      ctx.textAlign = "left";
      let x = r.x;
      if (lead) x += stamp(ctx, x, base - 1 * k, 19 * k, lead.label, lead.color) + 16 * k;
      font(ctx, 600, size * k);
      ctx.fillStyle = C.ink;
      ctx.fillText(ellipsize(ctx, name, r.x + r.w - aw - 24 * k - x), x, base);
    },
  };
}

function stackBar(ctx: Ctx, r: Rect, f: Finance): Block {
  const mix = moneyMix(f);
  const parts = mix.parts.filter((p) => p.v > 0);
  const barH = 30;
  const legendRows = (k: number) => {
    font(ctx, 700, 20 * k);
    const rows: Array<Array<{ t: string; c: string; w: number }>> = [[]];
    let x = 0;
    for (const p of parts) {
      const pct = Math.round((p.v / (mix.sum || 1)) * 100);
      if (pct === 0) continue;
      const t = `${p.k} ${pct}%`;
      const w = 22 * k + tw(ctx, t) + 26 * k;
      if (x + w > r.w && rows[rows.length - 1].length) {
        rows.push([]);
        x = 0;
      }
      rows[rows.length - 1].push({ t, c: p.c, w });
      x += w;
    }
    return rows;
  };
  return {
    gap: 30,
    drop: 7,
    h: (k) => barH * k + 14 * k + legendRows(k).length * 20 * k * 1.5,
    draw: (y, k) => {
      let x = r.x;
      for (const p of parts) {
        const w = (p.v / (mix.sum || 1)) * r.w;
        ctx.fillStyle = p.c;
        ctx.fillRect(x, y, Math.max(0, w - (w > 4 ? 2 : 0)), barH * k);
        x += w;
      }
      let ly = y + barH * k + 14 * k;
      legendRows(k).forEach((row) => {
        let lx = r.x;
        font(ctx, 700, 20 * k);
        for (const it of row) {
          ctx.fillStyle = it.c;
          ctx.fillRect(lx, ly + 20 * k * 0.28, 14 * k, 14 * k);
          ctx.fillStyle = C.ink2;
          ctx.textAlign = "left";
          ctx.fillText(it.t, lx + 22 * k, ly + 20 * k * 1.02);
          lx += it.w;
        }
        ly += 20 * k * 1.5;
      });
    },
  };
}

// ---------- variants ----------
function scorecardBlocks(ctx: Ctx, r: Rect, d: CardData): Block[] {
  const a = d.analysis;
  const pk = clampScore(a?.overallAlignment);
  const da = clampScore(a?.donorAlignment);
  const pa = clampScore(d.partyAlignment);
  const blocks: Block[] = [
    kicker(ctx, r, "The scorecard"),
    figureRow(
      ctx,
      r,
      [
        { label: "Promise-keeping", value: pk == null ? "—" : String(pk), suffix: pk == null ? "" : "/100", color: tone(pk), hint: "Public statements vs. votes" },
        { label: "Donor alignment", value: da == null ? "—" : String(da), suffix: da == null ? "" : "/100", color: tone(da), hint: "Votes vs. top donors' interests" },
        { label: "Party alignment", value: pa == null ? "—" : String(pa), suffix: pa == null ? "" : "/100", color: C.navy, hint: "Votes cast with party majority" },
      ],
      { num: 120, gap: 30 },
    ),
  ];
  const summary = a?.summary ? firstSentence(a.summary) : "";
  if (summary) blocks.push(textBlock(ctx, r, summary, { weight: 600, size: 34, color: C.ink, lh: 1.3, maxLines: 3, gap: 40, drop: 1 }));
  else if (!a) blocks.push(note(ctx, r, "Full words-vs-votes analysis not generated yet. Money and votes are on the profile.", 40));
  return blocks;
}

function goodBlocks(ctx: Ctx, r: Rect, d: CardData): Block[] {
  const a = d.analysis;
  const blocks: Block[] = [kicker(ctx, r, "The good"), headline(ctx, r, "Where words match votes")];
  const f = d.finance;
  const mix = f ? moneyMix(f) : null;
  if (mix && mix.small != null && mix.small >= 50)
    blocks.push(statCallout(ctx, r, `${mix.small}%`, C.good, "of money from small donors", "Unitemized gifts under $200, per FEC filings", 30, 2));
  else if (mix && mix.pac != null && mix.sum > 0 && mix.pac <= 5)
    blocks.push(statCallout(ctx, r, `${mix.pac}%`, C.good, "of money from PACs", "PAC contributions as a share of all receipts", 30, 2));
  const good = (a?.issues ?? []).filter((i) => i.verdict === "consistent").sort((x, y) => (y.alignmentScore ?? 0) - (x.alignmentScore ?? 0));
  if (!good.length) blocks.push(note(ctx, r, "No issues where statements and votes clearly line up on the record.", 34));
  good.forEach((it, i) => {
    const b = issueRow(ctx, r, it, firstSentence(it.publicStance), i < 2 ? undefined : 10 + i);
    if (i === 0) b.gap = 34;
    blocks.push(b);
  });
  return blocks;
}

function badBlocks(ctx: Ctx, r: Rect, d: CardData): Block[] {
  const a = d.analysis;
  const blocks: Block[] = [kicker(ctx, r, "The bad"), headline(ctx, r, "Where the record doesn't match")];
  const sig = influenceSignal(a);
  if (sig != null)
    blocks.push(
      statCallout(ctx, r, String(sig), tone(100 - sig), "Donor-influence signal", "Donor alignment blended with gaps between words and votes (0–100)", 30, 3),
    );
  const order: Record<string, number> = { contradictory: 0, mixed: 1 };
  const bad = (a?.issues ?? [])
    .filter((i) => i.verdict === "contradictory" || i.verdict === "mixed")
    .sort((x, y) => order[x.verdict] - order[y.verdict] || (x.alignmentScore ?? 0) - (y.alignmentScore ?? 0));
  if (!bad.length) blocks.push(note(ctx, r, "No contradictions found on the record.", 34));
  bad.forEach((it, i) => {
    const b = issueRow(ctx, r, it, firstSentence(it.legislativeRecord || it.publicStance), i < 1 ? undefined : 12 + i);
    if (i === 0) b.gap = 34;
    blocks.push(b);
  });
  const flags = (a?.redFlags ?? []).filter(Boolean);
  if (flags.length) {
    blocks.push(sectionLabel(ctx, r, "Red flags", 34));
    flags.forEach((fl, i) => blocks.push(bullet(ctx, r, firstSentence(fl), C.bad, i === 0 ? undefined : 13 + i * 3)));
  }
  return blocks;
}

function moneyBlocks(ctx: Ctx, r: Rect, d: CardData): Block[] {
  const f = d.finance;
  const blocks: Block[] = [kicker(ctx, r, "Follow the money")];
  if (!f) {
    blocks.push(headline(ctx, r, "Where the money comes from"));
    blocks.push(note(ctx, r, "No campaign finance filings found.", 30));
    return blocks;
  }
  const mix = moneyMix(f);
  blocks.push(
    figureRow(
      ctx,
      r,
      [
        { label: `Raised · ${f.cycle}`, value: money(f.totals.receipts), color: C.navy },
        { label: "Small donors", value: mix.small == null ? "—" : `${mix.small}%`, color: C.gold },
        { label: "From PACs", value: mix.pac == null ? "—" : `${mix.pac}%`, color: C.muted },
      ],
      { num: 92, gap: 30 },
    ),
  );
  if (mix.sum > 0) blocks.push(stackBar(ctx, r, f));
  const top = f.topContributors.slice(0, 3);
  blocks.push(sectionLabel(ctx, r, "Top contributors", 36));
  if (!top.length) blocks.push(note(ctx, r, "No itemized contributors reported.", 10));
  // drop order when tight: 2nd outside row, 3rd contributor, the bar, then the 2nd contributor
  top.forEach((c, i) => blocks.push(moneyRow(ctx, r, niceName(c.name), money(c.total), undefined, i === 0 ? undefined : i === 1 ? 6 : 8)));
  const supers = f.outsideSpending.filter((o) => o.isSuperPac);
  const outside = (supers.length ? supers : f.outsideSpending).slice().sort((x, y) => y.total - x.total).slice(0, 2);
  blocks.push(sectionLabel(ctx, r, supers.length || !f.outsideSpending.length ? "Top super PAC spending" : "Top outside spending", 32, 4));
  if (!outside.length) blocks.push({ ...note(ctx, r, "No super PAC outside spending reported.", 10), drop: 4 });
  else blocks[blocks.length - 1].drop = undefined;
  outside.forEach((o, i) =>
    blocks.push(
      moneyRow(
        ctx,
        r,
        niceName(o.committeeName),
        money(o.total),
        o.supportOppose === "support" ? { label: "Supports", color: C.good } : { label: "Opposes", color: C.bad },
        i === 0 ? undefined : 9,
      ),
    ),
  );
  return blocks;
}

const BUILDERS: Record<Variant, (ctx: Ctx, r: Rect, d: CardData) => Block[]> = {
  scorecard: scorecardBlocks,
  good: goodBlocks,
  bad: badBlocks,
  money: moneyBlocks,
};

// ---------- frame ----------
type Frame = {
  pad: number;
  photoW: number;
  nameMax: number;
  nameMin: number;
  footerH: number;
  footerPadBottom: number; // extra space below footer content (story safe area)
  topSafe: number; // extra space above header content (story safe area)
  kMax: number;
  kSoft: number;
  kMin: number;
};
const FRAMES: Record<Exclude<Format, "landscape">, Frame> = {
  square: { pad: 60, photoW: 180, nameMax: 88, nameMin: 50, footerH: 96, footerPadBottom: 0, topSafe: 0, kMax: 1.0, kSoft: 0.8, kMin: 0.64 },
  portrait: { pad: 72, photoW: 220, nameMax: 100, nameMin: 54, footerH: 104, footerPadBottom: 0, topSafe: 0, kMax: 1.08, kSoft: 0.88, kMin: 0.7 },
  story: { pad: 80, photoW: 264, nameMax: 112, nameMin: 60, footerH: 112, footerPadBottom: 150, topSafe: 120, kMax: 1.3, kSoft: 1.0, kMin: 0.76 },
};

/** Name in heavy Archivo: biggest size (≤ max) that fits in ≤ maxLines lines. */
function fitName(ctx: Ctx, name: string, w: number, max: number, min: number, maxLines: number) {
  // Prefer fewer lines: one line if it still reads big, then two, then whatever fits.
  for (let L = 1; L <= maxLines; L++) {
    const floor = L === maxLines ? min : Math.max(min, max * (L === 1 ? 0.7 : 0.6));
    for (let s = max; s >= floor; s -= 2) {
      font(ctx, 900, s, { wide: true, track: -0.04 });
      const lines = wrap(ctx, name, w, L);
      if (!lines[lines.length - 1].endsWith("…") && lines.every((l) => tw(ctx, l) <= w)) return { size: s, lines };
    }
  }
  font(ctx, 900, min, { wide: true, track: -0.04 });
  return { size: min, lines: wrap(ctx, name, w, maxLines) };
}

/** Kicker (party square + party · district), name, where-line. Returns the drawn height (or measures when draw=false). */
function identity(ctx: Ctx, m: Member, x: number, y: number, w: number, o: { kick: number; nameMax: number; nameMin: number; where: number; nameLines: number }, draw: boolean) {
  const nm = fitName(ctx, m.name, w, o.nameMax, o.nameMin, o.nameLines);
  font(ctx, 500, o.where);
  let where = wrap(ctx, whereLine(m), w, 2);
  if (where.length > 1) {
    const alt = wrap(ctx, whereLine(m, true), w, 2);
    if (alt.length < where.length) where = alt;
  }
  const kickH = o.kick * 1.2;
  const nameTop = kickH + o.kick * 0.9;
  const nameH = nm.lines.length * nm.size * 0.96;
  const whereTop = nameTop + nameH + o.where * 0.7;
  const total = whereTop + where.length * o.where * 1.3;
  if (!draw) return total;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  // party square + kicker
  ctx.fillStyle = PARTY_COLOR[m.party] ?? C.na;
  ctx.fillRect(x, y + o.kick * 0.14, o.kick * 0.85, o.kick * 0.85);
  font(ctx, 800, o.kick, { track: 0.1 });
  ctx.fillStyle = "#ffffff";
  ctx.fillText(ellipsize(ctx, kickerLine(m).toUpperCase(), w - o.kick * 1.4), x + o.kick * 1.35, y + o.kick * 0.98);
  font(ctx, 900, nm.size, { wide: true, track: -0.04 });
  ctx.fillStyle = "#ffffff";
  nm.lines.forEach((l, i) => ctx.fillText(l, x, y + nameTop + nm.size * (i * 0.96 + 0.76)));
  font(ctx, 500, o.where);
  ctx.fillStyle = C.onNavy2;
  where.forEach((l, i) => ctx.fillText(l, x, y + whereTop + o.where * (i * 1.3 + 0.95)));
  return total;
}

function footer(ctx: Ctx, m: Member, x: number, y: number, w: number, h: number, wm: number, url: number) {
  ctx.fillStyle = C.navy;
  ctx.fillRect(x, y, w, h);
  const pad = Math.round(h * 0.0) + (w > 1100 ? 56 : 64);
  const mid = y + h / 2;
  const wmw = drawWordmark(ctx, x + pad, mid + wm * 0.42, wm);
  font(ctx, 600, url, { track: 0.01 });
  ctx.fillStyle = C.onNavy2;
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  const u = ellipsize(ctx, `${SITE_HOST}/member/${m.id}`, w - pad * 2 - wmw - 40);
  ctx.fillText(u, x + w - pad, mid + url * 0.36);
  ctx.textAlign = "left";
}

function drawVertical(ctx: Ctx, W: number, H: number, d: CardData, assets: Assets, variant: Variant, fr: Frame) {
  const m = d.member;
  const P = fr.pad;
  const photoH = Math.round((fr.photoW * 275) / 225);
  const textX = P + fr.photoW + 40;
  const textW = W - textX - P;
  const idOpts = { kick: 24, nameMax: fr.nameMax, nameMin: fr.nameMin, where: 27, nameLines: 3 };
  const idH = identity(ctx, m, 0, 0, textW, idOpts, false);
  const inner = Math.max(photoH, idH);
  const bandH = fr.topSafe + P + inner + P * 0.85;
  // navy band + gold rule
  ctx.fillStyle = C.navy;
  ctx.fillRect(0, 0, W, bandH);
  ctx.fillStyle = C.gold;
  ctx.fillRect(0, bandH, W, 12);
  const top = fr.topSafe + P;
  drawPortrait(ctx, m, assets.photo, P, top + inner - photoH, fr.photoW, photoH);
  identity(ctx, m, textX, top + inner - idH, textW, idOpts, true);
  // footer
  const footY = H - fr.footerH - fr.footerPadBottom;
  ctx.fillStyle = C.navy;
  ctx.fillRect(0, footY, W, H - footY);
  footer(ctx, m, 0, footY, W, fr.footerH, 40, 22);
  // body
  const bodyTop = bandH + 12 + P * 0.75;
  const r: Rect = { x: P, y: bodyTop, w: W - P * 2, h: footY - P * 0.7 - bodyTop };
  layout(ctx, BUILDERS[variant](ctx, r, d), r, fr.kMax, fr.kSoft, fr.kMin);
}

function drawLandscape(ctx: Ctx, W: number, H: number, d: CardData, assets: Assets, variant: Variant) {
  const m = d.member;
  const footH = 76;
  const sideW = 420;
  const P = 48;
  // navy side panel
  ctx.fillStyle = C.navy;
  ctx.fillRect(0, 0, sideW, H);
  ctx.fillStyle = C.gold;
  ctx.fillRect(sideW, 0, 10, H - footH);
  const photoW = 150;
  const photoH = Math.round((photoW * 275) / 225);
  drawPortrait(ctx, m, assets.photo, P, P, photoW, photoH);
  const idOpts = { kick: 17, nameMax: 64, nameMin: 34, where: 19, nameLines: 3 };
  const idTop = P + photoH + 26;
  const idW = sideW - P * 2;
  const idH = identity(ctx, m, 0, 0, idW, idOpts, false);
  const room = H - footH - 28 - idTop;
  if (idH > room) {
    // tight: retry with a smaller name so the block never runs into the footer
    identity(ctx, m, P, idTop, idW, { ...idOpts, nameMax: 44, nameMin: 28, nameLines: 2 }, true);
  } else identity(ctx, m, P, idTop, idW, idOpts, true);
  footer(ctx, m, 0, H - footH, W, footH, 30, 17);
  const bx = sideW + 10 + 52;
  const r: Rect = { x: bx, y: 44, w: W - bx - 52, h: H - footH - 44 - 32 };
  layout(ctx, BUILDERS[variant](ctx, r, d), r, 0.78, 0.66, 0.54);
}

/** Draw a card synchronously (assets must be preloaded). Sizes the canvas to the format. */
export function drawCard(canvas: HTMLCanvasElement, d: CardData, assets: Assets, variant: Variant, format: Format) {
  const f = FORMATS.find((x) => x.id === format) ?? FORMATS[0];
  if (canvas.width !== f.w) canvas.width = f.w;
  if (canvas.height !== f.h) canvas.height = f.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, f.w, f.h);
  if (format === "landscape") drawLandscape(ctx, f.w, f.h, d, assets, variant);
  else drawVertical(ctx, f.w, f.h, d, assets, variant, FRAMES[format]);
}

/** Load assets then draw. */
export async function renderCard(canvas: HTMLCanvasElement, d: CardData, variant: Variant, format: Format) {
  const assets = await loadAssets(d.member);
  drawCard(canvas, d, assets, variant, format);
}

export function cardFilename(m: Member, variant: Variant, format: Format) {
  const last = (m.last || m.name.split(/\s+/).pop() || m.id)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `politicking-${last || m.id.toLowerCase()}-${variant}-${format}.png`;
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't encode the image"))), "image/png"));
}
