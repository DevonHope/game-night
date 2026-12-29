// Eyewitness's creatures, drawn from the choices games/eyewitness.js makes, and the sketches
// players draw of them. On a 1000 x 750 page. Used by the TV page: old syntax only.
import { shade } from '/arcade/live.js';

export const PAPER = '#fdf9ee';
export const PENS = ['#3f4254', '#fffdf8', '#e0705f', '#f0a052', '#f0cf5c', '#6fbb84', '#58a9b8', '#6f93dd', '#a986dd', '#8d6a50'];
export const NIBS = [9, 22, 54];
const SKINS = ['#ef8f7f', '#f3b06a', '#f2d468', '#8fcf9a', '#6fc0bd', '#7fa6e8', '#b795ea', '#ee9cc0'];
const LINE = '#3f4254';

export function paintPaper(ctx) {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, 1000, 750);
}

export function paintStroke(ctx, s) {
  ctx.strokeStyle = ctx.fillStyle = PENS[s[0]] || PENS[0];
  ctx.lineWidth = NIBS[s[1]] || NIBS[0];
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  if (s.length < 6) { // a dot
    ctx.arc(s[2], s[3], ctx.lineWidth / 2, 0, 7);
    ctx.fill();
    return;
  }
  ctx.moveTo(s[2], s[3]);
  for (let i = 4; i + 3 < s.length; i += 2) ctx.quadraticCurveTo(s[i], s[i + 1], (s[i] + s[i + 2]) / 2, (s[i + 1] + s[i + 3]) / 2);
  ctx.lineTo(s[s.length - 2], s[s.length - 1]);
  ctx.stroke();
}

/** t: milliseconds, for the blinking and swaying. */
export function paintCreature(ctx, c, t) {
  const skin = SKINS[c.skin], trim = SKINS[c.trim], extra = SKINS[c.extraColor];
  const sway = Math.sin(t / 500) * 6;
  const fill = (color) => { ctx.fillStyle = color; ctx.fill(); ctx.stroke(); };
  const oval = (x, y, rx, ry, turn) => { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, turn || 0, 0, 7); };
  const line = (color, width, points) => {
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    if (points.length === 6) ctx.quadraticCurveTo(points[2], points[3], points[4], points[5]);
    else for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.lineWidth = width + 14; ctx.strokeStyle = LINE; ctx.stroke();
    ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke();
    ctx.lineWidth = 7; ctx.strokeStyle = LINE;
  };
  ctx.save();
  ctx.lineWidth = 7;
  ctx.strokeStyle = LINE;
  ctx.fillStyle = 'rgba(63, 66, 84, .12)';
  ctx.beginPath(); ctx.ellipse(500, 690, 230, 24, 0, 0, 7); ctx.fill();

  // the body's half width and height, by shape: round, tall, wide, pear, square
  const [bw, bh] = [[175, 170], [125, 205], [235, 135], [180, 185], [170, 160]][c.body];
  const cx = 500, cy = 400;
  const top = cy - bh, bottom = cy + bh;

  if (c.tail === 1) line(skin, 26, [cx + bw * 0.7, cy + bh * 0.5, cx + bw + 150, cy + bh * 0.8, cx + bw + 90 + sway, cy - 40]);
  if (c.tail === 2) { line(skin, 14, [cx + bw * 0.7, cy + bh * 0.6, cx + bw + 90, cy + bh * 0.7, cx + bw + 100 + sway, cy + 60]); oval(cx + bw + 100 + sway, cy + 50, 32, 32); fill(trim); }

  const legs = [2, 3, 4, 6, 1][c.legs];
  for (let i = 0; i < legs; i++) {
    const x = legs === 1 ? cx : cx - bw * 0.62 + (bw * 1.24 * i) / (legs - 1);
    line(skin, legs === 1 ? 60 : 26, [x, bottom - 40, x, 670]);
    oval(x + 12, 676, legs === 1 ? 62 : 34, 18); fill(trim);
  }
  if (c.arms) {
    for (const side of [-1, 1]) {
      const x = cx + side * bw * 0.86;
      const hand = [null, [side * 95, 90], [side * 100, -130], [side * 130, -10]][c.arms];
      const hx = x + hand[0], hy = cy + hand[1] + side * sway;
      line(skin, 24, [x, cy + 10, x + side * 70, cy + 30, hx, hy]);
      if (c.arms === 3) for (const k of [-1, 0, 1]) line(trim, 10, [hx, hy, hx + side * 38, hy + k * 28]);
      else { oval(hx, hy, 28, 28); fill(trim); }
    }
  }

  // what's on its head, behind the body
  if (c.head === 1) for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx + s * bw * 0.25, top + 40); ctx.lineTo(cx + s * bw * 0.75, top - 90); ctx.lineTo(cx + s * bw * 0.72, top + 70); ctx.closePath(); fill(trim); }
  if (c.head === 2) for (const s of [-1, 1]) { line(skin, 10, [cx + s * 40, top + 25, cx + s * 50, top - 50, cx + s * 95 + sway, top - 95]); oval(cx + s * 95 + sway, top - 95, 26, 26); fill(trim); }
  if (c.head === 3) for (const s of [-1, 1]) { oval(cx + s * bw * 0.45, top - 60, 36, 105, s * 0.18); fill(skin); oval(cx + s * bw * 0.45, top - 55, 15, 68, s * 0.18); ctx.fillStyle = trim; ctx.fill(); }
  if (c.head === 4) for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(cx + i * 38 - 26, top + 40); ctx.lineTo(cx + i * 46 + sway, top - 85 + Math.abs(i) * 18); ctx.lineTo(cx + i * 38 + 26, top + 40); ctx.closePath(); fill(trim); }
  if (c.head === 5) { line(skin, 16, [cx, top + 25, cx + 10, top - 60, cx + sway, top - 80]); for (let i = 0; i < 5; i++) { const a = i * 1.257 + 0.3; oval(cx + sway + Math.cos(a) * 36, top - 85 + Math.sin(a) * 36, 25, 25); fill(trim); } oval(cx + sway, top - 85, 19, 19); fill('#fff6d8'); }

  ctx.beginPath();
  if (c.body === 3) { ctx.moveTo(cx, top); ctx.bezierCurveTo(cx + 150, top, cx + 80, cy - 20, cx + bw, cy + 60); ctx.bezierCurveTo(cx + bw + 40, bottom + 20, cx - bw - 40, bottom + 20, cx - bw, cy + 60); ctx.bezierCurveTo(cx - 80, cy - 20, cx - 150, top, cx, top); }
  else if (c.body === 4) { const r = 45; ctx.moveTo(cx - bw + r, top); ctx.arcTo(cx + bw, top, cx + bw, bottom, r); ctx.arcTo(cx + bw, bottom, cx - bw, bottom, r); ctx.arcTo(cx - bw, bottom, cx - bw, top, r); ctx.arcTo(cx - bw, top, cx + bw, top, r); }
  else ctx.ellipse(cx, cy, bw, bh, 0, 0, 7);
  ctx.closePath();
  fill(skin);
  // markings, kept inside the body
  ctx.save();
  ctx.clip();
  ctx.fillStyle = shade(trim, 0.15);
  if (c.pattern === 1) for (let i = 0; i < 11; i++) { const a = i * 2.4 + c.seed; const d = Math.sqrt((i + 0.6) / 11); ctx.beginPath(); ctx.arc(cx + Math.cos(a) * d * bw, cy + 30 + Math.sin(a) * d * bh, 17 + ((c.seed + i * 7) % 12), 0, 7); ctx.fill(); }
  if (c.pattern === 2) for (let y = cy + 30; y < bottom; y += 58) ctx.fillRect(cx - 260, y, 520, 26);
  if (c.pattern === 3) { ctx.beginPath(); ctx.ellipse(cx, bottom - 30, bw * 0.62, bh * 0.62, 0, 0, 7); ctx.fill(); }
  ctx.restore();

  // eyes
  const spots = [[[0, 0]], [[-52, 0], [52, 0]], [[-75, 8], [0, -18], [75, 8]], [[-48, -30], [48, -30], [-48, 34], [48, 34]], [[-88, 0], [-44, -34], [0, 4], [44, -34], [88, 0]]][c.eyes - 1];
  const size = [54, 40, 33, 28, 25][c.eyes - 1];
  const ey = cy - bh * 0.4;
  const squeeze = c.body === 1 || c.body === 3 ? 0.8 : 1;
  const blink = t % 3400 > 3270;
  for (const [x, y] of spots) {
    const px = cx + x * squeeze, py = ey + y;
    oval(px, py, size, blink ? 4 : size); fill('#fffdf8');
    if (blink) continue;
    ctx.beginPath(); ctx.arc(px + sway * 0.8, py + 4, size * 0.45, 0, 7); ctx.fillStyle = LINE; ctx.fill();
    ctx.beginPath(); ctx.arc(px + sway * 0.8 - size * 0.15, py - size * 0.12, size * 0.14, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
    if (c.lids === 1) { ctx.beginPath(); ctx.arc(px, py, size, Math.PI, 0); ctx.closePath(); fill(shade(skin, -0.12)); }
    if (c.lids === 2) for (const k of [-1, 0, 1]) { ctx.beginPath(); ctx.moveTo(px + k * size * 0.5, py - size * 0.95); ctx.lineTo(px + k * size * 0.8, py - size * 1.5); ctx.stroke(); }
  }

  const my = cy + bh * 0.24;
  if (c.mouth === 0) { ctx.beginPath(); ctx.arc(cx, my - 25, 60, 0.35, Math.PI - 0.35); ctx.stroke(); }
  if (c.mouth === 1) { ctx.beginPath(); ctx.arc(cx, my, 58, 0, Math.PI); ctx.closePath(); fill('#8c3f4d'); ctx.fillStyle = '#fffdf8'; ctx.fillRect(cx - 24, my + 3, 20, 20); ctx.fillRect(cx + 4, my + 3, 20, 20); }
  if (c.mouth === 2) { oval(cx, my + 12, 27, 33); fill('#8c3f4d'); }
  if (c.mouth === 3) { ctx.beginPath(); ctx.moveTo(cx - 75, my + 8); for (let i = 0; i < 6; i++) ctx.lineTo(cx - 62 + i * 25, my + (i % 2 ? 22 : -8)); ctx.lineTo(cx + 78, my + 8); ctx.stroke(); }
  if (c.mouth === 4) { ctx.beginPath(); ctx.moveTo(cx - 48, my - 8); ctx.lineTo(cx + 48, my - 8); ctx.lineTo(cx, my + 44); ctx.closePath(); fill('#f0a052'); }

  // something it carries or wears
  if (c.extra === 1) for (const s of [-1, 1]) { const y = my + 78; ctx.beginPath(); ctx.moveTo(cx, y); ctx.lineTo(cx + s * 62, y - 32); ctx.lineTo(cx + s * 62, y + 32); ctx.closePath(); fill(extra); }
  if (c.extra === 2) { ctx.beginPath(); ctx.moveTo(130, 440); ctx.quadraticCurveTo(150, 330, 130 + sway, 260); ctx.stroke(); oval(130 + sway, 180, 66, 80); fill(extra); }
  if (c.extra === 3) { ctx.beginPath(); ctx.rect(cx - 62, top - 98, 124, 98); fill(extra); ctx.beginPath(); ctx.rect(cx - 105, top - 8, 210, 24); fill(extra); }
  if (c.extra === 4) { ctx.beginPath(); ctx.moveTo(845, 660); ctx.lineTo(845, 300); ctx.stroke(); ctx.beginPath(); ctx.arc(845, 300, 105, Math.PI, 0); ctx.closePath(); fill(extra); }
  if (c.extra === 5) { ctx.beginPath(); ctx.moveTo(cx - bw * 0.8, my + 62); ctx.quadraticCurveTo(cx, my + 125, cx + bw * 0.8, my + 62); ctx.lineWidth = 40; ctx.strokeStyle = LINE; ctx.stroke(); ctx.lineWidth = 27; ctx.strokeStyle = extra; ctx.stroke(); }
  ctx.restore();
}
