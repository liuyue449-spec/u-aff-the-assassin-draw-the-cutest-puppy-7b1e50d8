// Draw the Cutest Puppy — make.fun entry
// A program that draws ONE cute puppy image entirely with code (shapes,
// signed-distance fields, procedural colour) and writes it to entry.png.
// No network, no external files, no randomness: fully deterministic.
//
// Run:  node main.ts            (Node 22+, no dependencies)
// Out:  $MAKEFUN_OUTPUT_DIR/entry.png  (default /output/entry.png)

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------------------
// Framebuffer: float RGB, 0..255. Every shape is painted through a signed
// distance field so edges get analytic anti-aliasing (no supersampling).
// ---------------------------------------------------------------------------
const fb = new Float32Array(W * H * 3);

type RGB = [number, number, number];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Paint one pixel: blend colour c over what is already there, by alpha a.
function blend(px: number, py: number, c: RGB, a: number): void {
  if (a <= 0) return;
  if (a > 1) a = 1;
  const i = (py * W + px) * 3;
  fb[i] = c[0] * a + fb[i] * (1 - a);
  fb[i + 1] = c[1] * a + fb[i + 1] * (1 - a);
  fb[i + 2] = c[2] * a + fb[i + 2] * (1 - a);
}

// Coverage from a signed distance: 1 inside, 0 outside, smooth on the edge.
function cover(d: number): number {
  return clamp(0.5 - d, 0, 1);
}

// Run fn over the integer pixels of a bounding box, clipped to the canvas.
function eachPixel(
  x0: number, y0: number, x1: number, y1: number,
  fn: (x: number, y: number) => void,
): void {
  const xa = Math.max(0, Math.floor(x0));
  const ya = Math.max(0, Math.floor(y0));
  const xb = Math.min(W - 1, Math.ceil(x1));
  const yb = Math.min(H - 1, Math.ceil(y1));
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) fn(x, y);
  }
}

// --- signed distance fields -------------------------------------------------
function sdCircle(x: number, y: number, cx: number, cy: number, r: number): number {
  return Math.hypot(x - cx, y - cy) - r;
}

function sdEllipse(
  x: number, y: number, cx: number, cy: number, rx: number, ry: number,
): number {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return (Math.hypot(dx, dy) - 1) * Math.min(rx, ry);
}

function sdRotEllipse(
  x: number, y: number, cx: number, cy: number,
  rx: number, ry: number, ang: number,
): number {
  const cos = Math.cos(-ang);
  const sin = Math.sin(-ang);
  const dx = x - cx;
  const dy = y - cy;
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  return sdEllipse(lx, ly, 0, 0, rx, ry);
}

function sdSegment(
  x: number, y: number,
  ax: number, ay: number, bx: number, by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = x - ax;
  const wy = y - ay;
  const len2 = vx * vx + vy * vy;
  let t = len2 === 0 ? 0 : (wx * vx + wy * vy) / len2;
  t = clamp(t, 0, 1);
  return Math.hypot(wx - vx * t, wy - vy * t);
}

// --- shape painters ---------------------------------------------------------
function paintCircle(cx: number, cy: number, r: number, c: RGB, alpha = 1): void {
  eachPixel(cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1, (x, y) => {
    const a = cover(sdCircle(x + 0.5, y + 0.5, cx, cy, r)) * alpha;
    blend(x, y, c, a);
  });
}

function paintEllipse(
  cx: number, cy: number, rx: number, ry: number, c: RGB, alpha = 1,
): void {
  eachPixel(cx - rx - 1, cy - ry - 1, cx + rx + 1, cy + ry + 1, (x, y) => {
    const a = cover(sdEllipse(x + 0.5, y + 0.5, cx, cy, rx, ry)) * alpha;
    blend(x, y, c, a);
  });
}

function paintRotEllipse(
  cx: number, cy: number, rx: number, ry: number, ang: number, c: RGB, alpha = 1,
): void {
  const r = Math.max(rx, ry);
  eachPixel(cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1, (x, y) => {
    const a = cover(sdRotEllipse(x + 0.5, y + 0.5, cx, cy, rx, ry, ang)) * alpha;
    blend(x, y, c, a);
  });
}

// A stroked segment with round caps.
function paintStroke(
  ax: number, ay: number, bx: number, by: number, width: number, c: RGB, alpha = 1,
): void {
  const r = width / 2;
  const x0 = Math.min(ax, bx) - r - 1;
  const x1 = Math.max(ax, bx) + r + 1;
  const y0 = Math.min(ay, by) - r - 1;
  const y1 = Math.max(ay, by) + r + 1;
  eachPixel(x0, y0, x1, y1, (x, y) => {
    const d = sdSegment(x + 0.5, y + 0.5, ax, ay, bx, by) - r;
    blend(x, y, c, cover(d) * alpha);
  });
}

// A polyline stroke (round joins via overlapping round caps).
function paintPolyline(pts: Array<[number, number]>, width: number, c: RGB, alpha = 1): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    paintStroke(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], width, c, alpha);
  }
}

// Heart: two round lobes on top, one pointed bottom. Screen y grows downward,
// so the lobes sit at negative py and the diamond's point at positive py.
function paintHeart(cx: number, cy: number, s: number, c: RGB, alpha = 1): void {
  const r = s * 1.05;
  eachPixel(cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const px = (x + 0.5 - cx) / s;
    const py = (y + 0.5 - cy) / s;
    // Two lobes, upper half.
    let d = Math.min(
      Math.hypot(px + 0.34, py + 0.28) - 0.42,
      Math.hypot(px - 0.34, py + 0.28) - 0.42,
    );
    // Pointed bottom: a square rotated 45 degrees, centred low (py +0.18).
    const qx = (px + (py - 0.18)) / Math.SQRT2;
    const qy = (-px + (py - 0.18)) / Math.SQRT2;
    const sq = Math.max(Math.abs(qx), Math.abs(qy)) - 0.52;
    d = Math.min(d, sq);
    blend(x, y, c, cover(d * s) * alpha);
  });
}

// Four-point sparkle (a small star made of two thin diamonds).
function paintSparkle(cx: number, cy: number, s: number, c: RGB, alpha = 1): void {
  eachPixel(cx - s, cy - s, cx + s, cy + s, (x, y) => {
    const px = Math.abs(x + 0.5 - cx) / s;
    const py = Math.abs(y + 0.5 - cy) / s;
    const d = Math.min(px + py * 3.2, py + px * 3.2) - 1.05;
    blend(x, y, c, cover(d * s * 0.6) * alpha);
  });
}

// A filled shape with a darker outline: draw the outline shape slightly
// larger first, then the fill on top. (cx, cy) is the shape centre.
function outlinedEllipse(
  cx: number, cy: number, rx: number, ry: number,
  outline: RGB, fill: RGB, pad = 7,
): void {
  paintEllipse(cx, cy, rx + pad, ry + pad, outline);
  paintEllipse(cx, cy, rx, ry, fill);
}

function outlinedRotEllipse(
  cx: number, cy: number, rx: number, ry: number, ang: number,
  outline: RGB, fill: RGB, pad = 7,
): void {
  paintRotEllipse(cx, cy, rx + pad, ry + pad, ang, outline);
  paintRotEllipse(cx, cy, rx, ry, ang, fill);
}

function outlinedCircle(cx: number, cy: number, r: number, outline: RGB, fill: RGB, pad = 6): void {
  paintCircle(cx, cy, r + pad, outline);
  paintCircle(cx, cy, r, fill);
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------
const CREAM: RGB = [253, 239, 201]; // head fur
const GOLD: RGB = [246, 206, 138]; // body fur
const CARAMEL: RGB = [209, 138, 61]; // ears
const CARAMEL_DARK: RGB = [176, 111, 40]; // ear outline
const FUR_LINE: RGB = [214, 154, 74]; // soft outline for cream shapes
const MUZZLE: RGB = [255, 247, 224]; // muzzle / chest patch
const EYE: RGB = [51, 36, 26]; // eyes
const NOSE: RGB = [198, 91, 110]; // nose
const MOUTH: RGB = [122, 74, 43]; // mouth / lashes
const BLUSH: RGB = [255, 179, 193]; // cheeks
const BANDANA: RGB = [228, 87, 75]; // bandana red
const BANDANA_DARK: RGB = [196, 62, 52];
const HEART_PINK: RGB = [244, 114, 140];
const WHITE: RGB = [255, 255, 255];

// ---------------------------------------------------------------------------
// Background: warm radial glow, faint polka dots, soft vignette.
// ---------------------------------------------------------------------------
function drawBackground(): void {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x - 512) / 512;
      const dy = (y - 470) / 520;
      const t = clamp(Math.hypot(dx, dy), 0, 1);
      // Centre #FFF6E3 -> edge #FFE0BC, eased.
      const e = t * t * (3 - 2 * t);
      const i = (y * W + x) * 3;
      fb[i] = 255 - 23 * e;
      fb[i + 1] = 246 - 34 * e;
      fb[i + 2] = 227 - 51 * e;
    }
  }
  // Faint polka dots, deterministic grid with a fixed offset pattern.
  const dots: Array<[number, number, number]> = [
    [120, 130, 26], [880, 110, 30], [150, 700, 22], [905, 760, 26],
    [240, 880, 20], [800, 900, 22], [90, 420, 18], [940, 430, 20],
    [330, 90, 18], [660, 80, 22], [60, 880, 24], [970, 180, 16],
  ];
  for (const [dx, dy, r] of dots) {
    paintCircle(dx, dy, r, [255, 214, 170], 0.35);
  }
}

// ---------------------------------------------------------------------------
// The puppy. Front-facing, sitting, head big, eyes huge — the "aww" first.
// Drawn back to front: tail, body, ears, head, face, bandana, paws.
// ---------------------------------------------------------------------------
function drawPuppy(): void {
  // Soft ground shadow.
  paintEllipse(512, 905, 300, 42, [214, 164, 110], 0.35);

  // Tail curled up beside the body on the left, tucked close so it reads
  // as a tail, not a stray limb.
  outlinedRotEllipse(276, 812, 42, 78, -0.35, FUR_LINE, GOLD, 6);

  // Body: big fluffy torso.
  outlinedEllipse(512, 800, 258, 172, FUR_LINE, GOLD, 8);
  // Chest patch.
  paintEllipse(512, 830, 150, 105, MUZZLE, 0.95);

  // Floppy ears, hanging beside the head (drawn before the head).
  outlinedRotEllipse(296, 500, 82, 152, 0.42, CARAMEL_DARK, CARAMEL, 7);
  outlinedRotEllipse(728, 500, 82, 152, -0.42, CARAMEL_DARK, CARAMEL, 7);
  // Inner ear shadow.
  paintRotEllipse(312, 512, 46, 96, 0.42, [196, 122, 52], 0.55);
  paintRotEllipse(712, 512, 46, 96, -0.42, [196, 122, 52], 0.55);

  // Head: big and round.
  outlinedEllipse(512, 470, 250, 215, FUR_LINE, CREAM, 8);

  // Head tuft: three little puffs on top.
  outlinedCircle(470, 262, 34, FUR_LINE, CREAM, 5);
  outlinedCircle(512, 246, 38, FUR_LINE, CREAM, 5);
  outlinedCircle(554, 262, 34, FUR_LINE, CREAM, 5);

  // Eyebrows: two soft raised arcs.
  paintPolyline([[372, 356], [404, 342], [438, 352]], 9, [201, 138, 63], 0.9);
  paintPolyline([[586, 352], [620, 342], [652, 356]], 9, [201, 138, 63], 0.9);

  // Eyes: huge, dark, glossy — the heart of the cuteness.
  for (const ex of [410, 614]) {
    outlinedCircle(ex, 430, 54, [214, 154, 74], EYE, 5);
    // Big white highlight, upper left.
    paintCircle(ex - 18, 408, 19, WHITE, 0.98);
    // Small second highlight, lower right.
    paintCircle(ex + 16, 452, 8, WHITE, 0.9);
    // Two lashes at the outer top corner.
    const s = ex < 512 ? -1 : 1;
    paintStroke(ex + s * 34, 388, ex + s * 52, 368, 7, MOUTH, 0.95);
    paintStroke(ex + s * 44, 402, ex + s * 64, 392, 7, MOUTH, 0.95);
  }

  // Blush cheeks.
  paintEllipse(332, 542, 50, 30, BLUSH, 0.55);
  paintEllipse(692, 542, 50, 30, BLUSH, 0.55);

  // Muzzle.
  paintEllipse(512, 566, 132, 86, MUZZLE, 0.98);

  // Whisker dots on the muzzle.
  for (const [wx, wy] of [[420, 548], [428, 576], [420, 604]] as Array<[number, number]>) {
    paintCircle(wx, wy, 4, MOUTH, 0.4);
    paintCircle(1024 - wx, wy, 4, MOUTH, 0.4);
  }

  // Nose: soft rounded triangle-ish oval, rose pink-brown.
  outlinedEllipse(512, 522, 44, 30, [160, 66, 80], NOSE, 5);
  paintEllipse(498, 512, 12, 7, WHITE, 0.55);

  // Mouth: philtrum line down from the nose, then a little "w".
  paintStroke(512, 550, 512, 578, 7, MOUTH, 0.95);
  paintPolyline([[512, 578], [484, 596], [462, 580]], 7, MOUTH, 0.95);
  paintPolyline([[512, 578], [540, 596], [562, 580]], 7, MOUTH, 0.95);

  // Bandana around the neck: a red band with a knot and two short tails.
  paintEllipse(512, 668, 168, 46, BANDANA_DARK, 0.98);
  paintEllipse(512, 660, 168, 44, BANDANA, 0.98);
  outlinedCircle(512, 668, 22, BANDANA_DARK, BANDANA, 4);
  // Short tails of the knot, flaring out over the chest.
  paintPolyline([[500, 686], [478, 724], [458, 712]], 20, BANDANA, 0.98);
  paintPolyline([[524, 686], [546, 724], [566, 712]], 20, BANDANA, 0.98);
  // White polka dots on the bandana.
  for (const [dx, dy] of [[420, 656], [470, 676], [560, 676], [606, 652]] as Array<[number, number]>) {
    paintCircle(dx, dy, 7, WHITE, 0.85);
  }

  // Front paws, resting at the bottom, with toe lines.
  for (const px of [420, 604]) {
    outlinedEllipse(px, 884, 72, 56, FUR_LINE, MUZZLE, 6);
    paintStroke(px - 22, 856, px - 22, 906, 5, [214, 154, 74], 0.7);
    paintStroke(px + 22, 856, px + 22, 906, 5, [214, 154, 74], 0.7);
  }
}

// ---------------------------------------------------------------------------
// Foreground dressing: floating hearts, sparkles, two small daisies.
// ---------------------------------------------------------------------------
function drawDressing(): void {
  paintHeart(826, 296, 42, HEART_PINK, 0.95);
  paintHeart(196, 268, 30, [244, 150, 170], 0.9);
  paintHeart(852, 620, 24, [244, 150, 170], 0.85);
  paintHeart(168, 640, 20, HEART_PINK, 0.8);

  paintSparkle(300, 150, 22, [255, 210, 90], 0.9);
  paintSparkle(760, 130, 18, [255, 210, 90], 0.9);
  paintSparkle(880, 470, 16, WHITE, 0.9);
  paintSparkle(140, 470, 14, WHITE, 0.85);

  // Two daisies at the bottom corners.
  for (const [dx, dy] of [[120, 930], [906, 928]] as Array<[number, number]>) {
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      paintEllipse(
        dx + Math.cos(a) * 16, dy + Math.sin(a) * 16, 11, 7, WHITE, 0.95,
      );
    }
    paintCircle(dx, dy, 9, [255, 210, 90], 0.98);
  }
}

// ---------------------------------------------------------------------------
// PNG encode: 8-bit RGB, filter Sub per row, zlib level 9.
// ---------------------------------------------------------------------------
const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function encodePNG(): Buffer {
  const stride = W * 3;
  const raw = Buffer.alloc((stride + 1) * H);
  for (let y = 0; y < H; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 1; // filter: Sub
    for (let x = 0; x < W; x++) {
      const si = (y * W + x) * 3;
      const di = rowStart + 1 + x * 3;
      for (let ch = 0; ch < 3; ch++) {
        const cur = clamp(Math.round(fb[si + ch]), 0, 255);
        const left = x === 0 ? 0 : clamp(Math.round(fb[si + ch - 3]), 0, 255);
        raw[di + ch] = (cur - left) & 0xff;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
function main(): void {
  drawBackground();
  drawPuppy();
  drawDressing();
  const png = encodePNG();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "entry.png");
  writeFileSync(outPath, png);
  console.log(`wrote ${outPath} (${png.length} bytes, ${W}x${H})`);
}

main();
