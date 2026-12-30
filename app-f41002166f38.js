'use strict';
// glass.js
const $glass_js = (() => {
// The phone's glass: its size, and what the island, the rounded corners and the keyboard cover.

const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
  || matchMedia('(display-mode: fullscreen)').matches;

class Glass {
  bar = 0;                 // height of our own keys above the keyboard
  #probe;
  #listeners = [];
  #last = '';
  #fake = null;            // tests stand in for the keyboard
  #expected = null;        // iOS tells the keyboard's size only when it has finished moving
  #timer = 0;

  constructor(root) {
    this.#probe = document.createElement('div');
    this.#probe.className = 'safe-probe';
    root.append(this.#probe);
    const look = () => this.#look();
    addEventListener('resize', look);
    addEventListener('orientationchange', () => { look(); for (const ms of [60, 200, 500, 900]) setTimeout(look, ms); });
    visualViewport?.addEventListener('resize', look);
    visualViewport?.addEventListener('scroll', () => { this.#pin(); look(); });
    addEventListener('scroll', () => this.#pin());
    // After a turn iOS may report the new safe area any time later, without an event.
    const seen = new ResizeObserver(look);
    seen.observe(this.#probe, { box: 'border-box' });
    seen.observe(document.body);
    this.port = this.#measure();
  }

  static standalone = standalone;

  onChange(fn) { this.#listeners.push(fn); }

  /** iOS shifts the page to show a focused field. Ours is always in view, so shift it back. */
  #pin() { if (scrollX || scrollY) scrollTo(0, 0); }

  setBar(height) { if (height !== this.bar) { this.bar = height; this.#look(); } }
  pretendKeyboard(height) { this.#fake = height; this.#look(); }

  /** The keyboard is about to have this height, null when that is not known. After `done` it is what iOS says it is. */
  expect(height, done) {
    this.#expected = height;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => { this.#expected = null; this.#look(); done(); }, 900);
    this.#look();
  }

  #measure() {
    const cs = getComputedStyle(this.#probe);
    const px = (k) => parseFloat(cs[k]) || 0;
    const w = document.documentElement.clientWidth, h = Math.max(innerHeight, standalone ? document.body.offsetHeight : document.documentElement.clientHeight);
    const vv = visualViewport;
    let keys = vv && vv.scale < 1.05 ? h - (vv.offsetTop + vv.height) : 0;
    if (this.#fake !== null) keys = this.#fake;
    if (this.#expected !== null) {
      if (keys > 100 === this.#expected > 100) this.#expected = null; else keys = this.#expected;
    }
    // Beside a real keyboard an iPad only shows a small bar, but may go on reporting 183 points for it.
    this.keyboard = keys > (Math.min(w, h) < 600 ? 100 : 230) ? Math.round(keys) : 0;
    this.keysTop = h - this.keyboard;
    return {
      w, h, top: px('paddingTop'), right: px('paddingRight'), bottom: px('paddingBottom'), left: px('paddingLeft'),
      floor: this.bar ? this.keysTop - this.bar : this.keysTop,
    };
  }

  #look() {
    const port = this.#measure(), key = JSON.stringify([port, this.keyboard, this.bar]);
    if (key === this.#last || !port.w || !port.h) return;
    this.#last = key;
    const before = this.port;
    this.port = port;
    for (const fn of this.#listeners) fn(port, before);
  }
}

return { Glass };
})();

// camera.js
const $camera_js = (() => {
// Pure geometry: where the Mac's display sits on the phone's glass.
// Screen lengths are CSS points, display lengths are the Mac's points.

const MAX_SCALE = 3;
const EPS = 1e-3;
const NONE = { left: 0, right: 0, bottom: 0 };
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

class Camera {
  s = 1;    // screen points per display point
  ox = 0;   // screen position of the display's top left corner
  oy = 0;
  disp = { w: 1728, h: 1117 };
  // top/right/bottom/left are the safe areas; floor is the lowest line that stays visible (above the keyboard).
  // room: what the row of programs takes at the edges of the glass. The whole picture leaves it free, a larger one can be pulled out from under it.
  port = { w: 402, h: 874, top: 62, right: 0, bottom: 34, left: 0, floor: 874, room: NONE };

  constructor(state) { if (state) this.set(state); }
  set({ s, ox, oy }) { this.s = s; this.ox = ox; this.oy = oy; return this; }
  get state() { return { s: this.s, ox: this.ox, oy: this.oy }; }
  copy() {
    const c = new Camera(this.state);
    c.disp = this.disp; c.port = this.port;
    return c;
  }

  get portrait() { return this.port.h > this.port.w; }
  get keyboardUp() { return this.port.floor < this.port.h - 1; }
  get #room() { return this.port.room ?? NONE; }

  /** The whole display: at the top in portrait on a phone, filling the height in landscape. */
  fit() {
    const { w, h, top } = this.port, room = this.#room;
    const { w: W, h: H } = this.disp;
    if (this.portrait) {
      const free = h - top - Math.max(this.port.bottom, room.bottom);
      const s = Math.min(w / W, free / H);
      const spare = free - H * s;
      const gap = w < 600 ? Math.min(8, spare) : spare * 0.4;
      return { s, ox: (w - W * s) / 2, oy: top + gap };
    }
    const high = h - top - room.bottom, s = Math.min(high / H, (w - room.left - room.right) / W);
    return { s, ox: clamp((w - W * s) / 2, room.left, w - room.right - W * s), oy: top + (high - H * s) / 2 };
  }

  get atFit() { return Math.abs(this.s / this.fit().s - 1) < EPS; }
  /** 1 = whole display visible. */
  get zoom() { return this.s / this.fit().s; }

  /** The part of the glass where the picture can be looked at and reached. */
  usable() {
    const { w, h, top, right, bottom, left, floor } = this.port, room = this.#room;
    const fit = this.fit();
    return { x0: Math.max(left, room.left), x1: w - Math.max(right, room.right), y0: Math.min(top + 8, Math.max(top, fit.oy)), y1: Math.min(floor, h - Math.max(bottom, room.bottom)) };
  }

  /** Allowed positions of the display's corner at scale s. */
  range(s = this.s) {
    const { w } = this.port;
    const u = this.usable();
    const cw = this.disp.w * s, ch = this.disp.h * s;
    const x = cw <= u.x1 - u.x0 || cw <= w * (1 + EPS) && u.x0 === 0 && u.x1 === w
      ? Array(2).fill(clamp((w - cw) / 2, u.x0, Math.max(u.x0, u.x1 - cw)))
      : [Math.min(u.x0, u.x1 - cw), Math.max(u.x0, u.x1 - cw)];
    const y = [Math.min(u.y0, u.y1 - ch), Math.max(u.y0, u.y1 - ch)];
    return { x, y };
  }

  /** The nearest resting place: legal scale, no needless black, exactly the fitted view when zoomed right out. */
  settled() {
    const fit = this.fit();
    let { s, ox, oy } = this;
    if (s <= fit.s * 1.03) {
      if (!this.keyboardUp) return fit;
      const r = this.range(fit.s);
      const u = this.usable();
      const allVisible = this.disp.h * fit.s <= u.y1 - u.y0;
      return { s: fit.s, ox: fit.ox, oy: clamp(allVisible ? fit.oy : oy, ...r.y) };
    }
    if (s > MAX_SCALE) {
      const u = this.usable();
      const cx = (u.x0 + u.x1) / 2, cy = (u.y0 + u.y1) / 2;
      const k = MAX_SCALE / s;
      ox = cx - (cx - ox) * k; oy = cy - (cy - oy) * k; s = MAX_SCALE;
    }
    const r = this.range(s);
    return { s, ox: clamp(ox, ...r.x), oy: clamp(oy, ...r.y) };
  }

  toMac(sx, sy) { return [(sx - this.ox) / this.s, (sy - this.oy) / this.s]; }
  toPhone(x, y) { return [this.ox + x * this.s, this.oy + y * this.s]; }

  /** Scale by k while the display point under (sx, sy) stays there, then move by (dx, dy). */
  pinch(sx, sy, k, dx = 0, dy = 0) {
    const fit = this.fit();
    let s = this.s * k;
    // Outside the legal range the glass resists, as on iOS.
    const lo = fit.s, hi = MAX_SCALE;
    if (s < lo) s = lo * Math.pow(s / lo, 0.4);
    if (s > hi) s = hi * Math.pow(s / hi, 0.4);
    const f = s / this.s;
    this.ox = sx - (sx - this.ox) * f + dx;
    this.oy = sy - (sy - this.oy) * f + dy;
    this.s = s;
  }

  /** Push the view along so a point stays clear of the edges. Returns true when it moved. */
  follow(x, y, margin = 0.2) {
    if (this.atFit && !this.keyboardUp) return false;
    const u = this.usable();
    const mx = Math.min(90, (u.x1 - u.x0) * margin), my = Math.min(90, (u.y1 - u.y0) * margin);
    const [px, py] = this.toPhone(x, y);
    const r = this.range();
    let ox = this.ox + Math.max(0, u.x0 + mx - px) - Math.max(0, px - (u.x1 - mx));
    let oy = this.oy + Math.max(0, u.y0 + my - py) - Math.max(0, py - (u.y1 - my));
    ox = ox === this.ox ? ox : clamp(ox, Math.min(r.x[0], this.ox), Math.max(r.x[1], this.ox));
    oy = oy === this.oy ? oy : clamp(oy, Math.min(r.y[0], this.oy), Math.max(r.y[1], this.oy));
    const moved = Math.abs(ox - this.ox) + Math.abs(oy - this.oy) > 0.01;
    this.ox = ox; this.oy = oy;
    return moved;
  }

  /** Where the camera should go so that a point is comfortably visible (used when the keyboard opens). */
  revealing(x, y) {
    const c = this.copy();
    c.set(c.settled());
    const u = c.usable();
    const [px, py] = c.toPhone(x, y);
    const height = u.y1 - u.y0, width = u.x1 - u.x0;
    const my = Math.min(70, height * 0.3), mx = Math.min(60, width * 0.2);
    if (py < u.y0 + my || py > u.y1 - my) c.oy += u.y0 + height * 0.5 - py;
    if (px < u.x0 + mx || px > u.x1 - mx) c.ox += u.x0 + width * 0.5 - px;
    const r = c.range();
    return { s: c.s, ox: clamp(c.ox, ...r.x), oy: clamp(c.oy, ...r.y) };
  }

  /** The point of the display in the middle of what can be seen. */
  centre() {
    const u = this.usable();
    const { w: W, h: H } = this.disp;
    const [x0, y0] = this.toMac(u.x0, u.y0), [x1, y1] = this.toMac(u.x1, u.y1);
    return [(Math.max(x0, 0) + Math.min(x1, W)) / 2, (Math.max(y0, 0) + Math.min(y1, H)) / 2];
  }

  /** New glass (turned phone, resized window): the same place stays in the middle, text keeps its size. */
  reshape(port, disp = this.disp) {
    const wasFit = this.atFit;
    const [x, y] = this.centre();
    this.port = port; this.disp = disp;
    const fit = this.fit();
    if (wasFit || this.s <= fit.s) { this.set(fit); return; }
    const u = this.usable();
    this.ox = (u.x0 + u.x1) / 2 - x * this.s;
    this.oy = (u.y0 + u.y1) / 2 - y * this.s;
    this.set(this.settled());
  }

  /** What to ask the Mac for: the display rectangle behind the glass and a hair beyond, in the exact shape of the frame. */
  viewRect({ pw, ph, density }, margin = 0) {
    const w = pw / density * (1 + 2 * margin), h = ph / density * (1 + 2 * margin);
    // Pixels of the video lie exactly on pixels of the glass.
    const start = (glass, size) => Math.round((glass - size) / 2 * density) / density;
    const [x, y] = this.toMac(start(this.port.w, w), start(this.port.h, h));
    return { x, y, w: w / this.s, h: h / this.s };
  }

  /** CSS transform that puts a w x h box showing display rectangle r in the right place. */
  place(r, w, h) {
    const f = (n) => Math.abs(n) < 1e-6 ? 0 : +n.toFixed(5);
    return `translate3d(${f(this.ox + r.x * this.s)}px, ${f(this.oy + r.y * this.s)}px, 0) `
      + `scale(${f(r.w * this.s / w)}, ${f(r.h * this.s / h)})`;
  }
}

/**
 * The constant output size for one orientation, in device pixels within the budget of the quality mode.
 * Always whole blocks of 16 x 16: at other sizes video encoders and players crop, and some of them are a pixel or two off.
 * density: video pixels per point of the glass. The frame is never smaller than the glass, it reaches a hair past it.
 */
// auto: as much as the Mac's encoder finishes 60 times a second. sharp: every pixel of an 11 inch tablet, about 50 times.
// fast: as much as it finishes 120 times. best: every pixel of the largest iPad Pro, which it only does in H.265.
const PIXEL_BUDGET = { auto: 3.2e6, sharp: 4.0e6, smooth: 1.6e6, save: 0.9e6, fast: 2.4e6, best: 5.8e6 };
function outputSize(w, h, dpr, mode = 'auto') {
  const B = 16, budget = PIXEL_BUDGET[mode] ?? PIXEL_BUDGET.auto;
  const px = Math.round(w * dpr), py = Math.round(h * dpr), wide = B * Math.ceil(px / B), high = B * Math.ceil(py / B);
  // Enough for one video pixel on every pixel of the glass.
  if (px * py <= budget * 1.03 && wide <= 4096 && high <= 4096) return { pw: Math.max(wide, 64), ph: Math.max(high, 64), density: dpr };
  const k = Math.min(1, Math.sqrt(budget / (px * py)), 4096 / px, 4096 / py), top = Math.max(64, B * Math.floor(px * k / B));
  // Among the sizes just within the budget take the one closest to the shape of the glass.
  let best = null;
  for (let pw = top; pw >= Math.max(64, top * 0.95); pw -= B) {
    const ph = Math.min(4096, Math.max(64, B * Math.round(pw * py / px / B)));
    if (pw * ph > budget * 1.005 && pw > 64) continue;
    const off = Math.abs(ph / pw * px / py - 1);
    if (!best || off < best.off - 1e-3) best = { pw, ph, off };
  }
  const { pw, ph } = best ?? { pw: top, ph: Math.max(64, B * Math.floor(top * py / px / B)) };
  return { pw, ph, density: Math.min(pw / w, ph / h) };
}

return { MAX_SCALE, Camera, PIXEL_BUDGET, outputSize };
})();

// region.js
const $region_js = (() => {
// Pure bookkeeping: which part of the display each video frame shows.

/** True when RTP timestamp a is at or after b, across the 32-bit wrap. */
const rtpReached = (a, b) => ((a - b) | 0) >= 0;

/** The display rectangle that the whole frame covers, black borders included. */
function frameRect(r) {
  const fw = r.fw > 0 ? r.fw : 1, fh = r.fh > 0 ? r.fh : 1;
  const w = r.w / fw, h = r.h / fh;
  return { x: r.x - (r.fx || 0) * w, y: r.y - (r.fy || 0) * h, w, h };
}

/** Does this region answer that view request? It comes back with six significant digits. */
function answers(region, view) {
  if (view.d && region.d !== view.d || region.pw !== view.pw || region.ph !== view.ph) return false;
  const f = frameRect(region);
  const tol = 0.1;
  return Math.abs(f.x - view.x) <= tol && Math.abs(f.y - view.y) <= tol
    && Math.abs(f.w - view.w) <= tol && Math.abs(f.h - view.h) <= tol;
}

const sameView = (a, b) => !!a && !!b && a.d === b.d && a.pw === b.pw && a.ph === b.ph
  && Math.abs(a.x - b.x) < 0.05 && Math.abs(a.y - b.y) < 0.05 && Math.abs(a.w - b.w) < 0.05;

/** Regions in the order they take effect. */
class RegionTrack {
  #list = [];
  latest = null;

  add(region) {
    if (this.#list.some((r) => r.rtp === region.rtp)) return false;
    this.#list.push(region);
    this.#list.sort((a, b) => (a.rtp - b.rtp) | 0);
    this.latest = this.#list.at(-1);
    return true;
  }

  /** The region of the frame with this timestamp; without a timestamp, the newest one known. */
  at(rtp) {
    if (rtp === undefined) { this.#list = this.latest ? [this.latest] : []; return this.latest; }
    let hit = 0;
    while (hit < this.#list.length && rtpReached(rtp, this.#list[hit].rtp)) hit++;
    if (hit > 1) this.#list.splice(0, hit - 1);
    return hit > 0 ? this.#list[0] : null;
  }

  /** Is a region known that no frame up to rtp has used yet? */
  aheadOf(rtp) {
    return this.#list.some((r) => !rtpReached(rtp, r.rtp));
  }

  clear() { this.#list = []; this.latest = null; }
}

return { rtpReached, frameRect, answers, sameView, RegionTrack };
})();

// motion.js
const $motion_js = (() => {
// Pure motion maths: how far the pointer goes for a finger movement, and how a flick coasts to a stop.

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/**
 * Display points per point of finger travel.
 * Slow fingers aim: the pointer creeps, finer the closer the view is zoomed in.
 * Fast fingers travel: one swipe over 70 % of the glass crosses the whole display at any zoom.
 */
function gain(speed, scale, displayW, glassW) {
  const aim = clamp(0.42 / scale, 0.28, 1.5);
  const travel = Math.max(displayW / (0.7 * Math.min(glassW, 520)), aim * 1.6);
  const t = clamp((speed - 0.06) / (1.15 - 0.06), 0, 1); // points per ms
  const eased = t * t * (3 - 2 * t);
  return aim + (travel - aim) * Math.pow(eased, 0.85);
}

/** Smooths finger speed over a few samples so one uneven touch report does not make the pointer jump. */
class Speed {
  #v = 0; #t = 0; #x = 0; #y = 0;
  begin(x, y, t) { this.#v = 0; this.#t = t; this.#x = x; this.#y = y; }
  add(x, y, t) {
    const dt = clamp(t - this.#t, 1, 100);
    const now = Math.hypot(x - this.#x, y - this.#y) / dt;
    const mix = 1 - Math.exp(-dt / 22);
    this.#v += (now - this.#v) * mix;
    this.#t = t; this.#x = x; this.#y = y;
    return this.#v;
  }
}

const KEEP = 0.998;             // of the speed per ms, UIScrollView's normal deceleration
const LN = Math.log(KEEP);
const START = 0.12, STOP = 0.012; // points per ms

/** A flick after the fingers left. */
class Coast {
  #vx = 0; #vy = 0; #t0 = 0; #x = 0; #y = 0;
  active = false;

  start(vx, vy, t) {
    const v = Math.hypot(vx, vy);
    if (v < START) { this.active = false; return false; }
    const cap = Math.min(1, 7 / v);
    this.#vx = vx * cap; this.#vy = vy * cap; this.#t0 = t; this.#x = 0; this.#y = 0;
    this.active = true;
    return true;
  }

  /** Movement since the last step; ends itself. */
  step(t) {
    if (!this.active) return { dx: 0, dy: 0 };
    const left = Math.pow(KEEP, Math.max(0, t - this.#t0));
    const x = this.#vx * (left - 1) / LN, y = this.#vy * (left - 1) / LN;
    const d = { dx: x - this.#x, dy: y - this.#y };
    this.#x = x; this.#y = y;
    if (Math.hypot(this.#vx, this.#vy) * left < STOP) this.active = false;
    return d;
  }

  /** Its speed at the start in points per ms, and how long it lasts. */
  get plan() { return { vx: this.#vx, vy: this.#vy, ms: Math.max(0, Math.log(STOP / Math.hypot(this.#vx, this.#vy)) / LN) }; }

  stop() { const was = this.active; this.active = false; return was; }
}

const easeOut = (t) => 1 - Math.pow(1 - t, 3);

return { gain, Speed, Coast, easeOut };
})();

// loop.js
const $loop_js = (() => {
// One requestAnimationFrame for everything that moves; it sleeps when nothing does.
let toCount = 0;
const jobs = [() => toCount > 0 && toCount-- > 0];
let ticket = 0, before = 0;
const gaps = [];     // between frames that followed one another, the last 40

function run(now) {
  ticket = 0;
  let more = false;
  if (before && gaps.push(now - before) > 40) gaps.shift();
  for (const job of jobs) more = job(now) === true || more;
  before = more ? now : 0;
  if (more) wake();
}

/** Jobs run in the order they were added. A job that returns true wants another frame. */
function onFrame(job) { jobs.push(job); }
function wake() { if (!ticket) ticket = requestAnimationFrame(run); }

/** Draws for a moment although nothing moves, to learn anew how often that is possible. */
function gauge() { gaps.length = 0; toCount = 45; wake(); }

/** How often a second this glass lets a page draw, or 0 while that is not known. */
function drawsPerSecond() { return gaps.length < 20 ? 0 : Math.round(1000 / [...gaps].sort((a, b) => a - b)[gaps.length >> 1]); }
/** This glass, or the browser on it, draws no more than 60 times a second. False while that is not known. */
function isSixty() { const n = drawsPerSecond(); return n > 45 && n < 75; }
/** Every frame takes twice as long as it should: iOS does that to web pages while it saves power. Pages that are merely busy are not so even. */
function isHalved(list = gaps) { return list.length >= 30 && list.filter((g) => g > 31 && g < 36).length >= list.length * 0.85; }

return { onFrame, wake, gauge, drawsPerSecond, isSixty, isHalved };
})();

// view.js
const $view_js = (() => {
// The picture: a plain <video> in the steady state, moved and scaled at once under the fingers, while the Mac is
// asked for exactly the part of its screen that is visible. Whenever that part changes, a still copy of the
// last picture covers the video until a frame with the new part has really arrived, so no frame is ever shown
// in the wrong place.
const { Camera, outputSize } = $camera_js;
const { RegionTrack, frameRect, answers, sameView } = $region_js;
const { easeOut } = $motion_js;
const { onFrame, wake } = $loop_js;

const ASK_MS = 84;        // at most twelve requests a second
const STILL_MS = 130;     // no movement for this long: ask for the exact view
const GIVE_UP_MS = 900;   // the Mac never answered a request: trust the newest place it named
const FADE_MS = 80;
const WIDE = 0.6;         // pixels per point of the overview kept behind the video

const round = (n) => Math.round(n * 1000) / 1000;

function sameMapping(a, b) {
  const p = frameRect(a), q = frameRect(b);
  return a.d === b.d && a.pw === b.pw && a.ph === b.ph
    && Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + Math.abs(p.w - q.w) + Math.abs(p.h - q.h) < 0.1;
}

class View {
  camera = new Camera();
  shown = null;            // region of the frame now on screen
  wanted = null;           // last request
  hasPicture = false;
  quality = 'auto';
  frames = 0;
  #track = new RegionTrack();
  #seq = 0;
  #asked = 0;
  #movedAt = 0;
  #moving = false;
  #anim = null;
  #anchor = null;
  #cover = 'off';          // off, on, leaving, fading
  #coverRegion = null;
  #leaveIn = 0;
  #unplaced = 0;
  #held = false;           // the line is gone: whatever the video shows now is not the Mac
  #stamped = false;        // this browser tells the RTP timestamps of frames
  #dirty = true;
  #display = 0;
  #home = null;            // camera to go back to when the keyboard closes
  #pan = null;
  #before = [];            // camera and home at the start of a pinch

  /** on: {ask(message) -> sent?, picture(first), frame(now, meta), moved()} */
  constructor(stage, on) {
    this.stage = stage; this.on = on;
    this.video = stage.querySelector('video');
    this.still = stage.querySelector('.still');
    this.wide = stage.querySelector('.wide');
    this.stillCtx = this.still.getContext('2d', { alpha: false });
    this.wideCtx = this.wide.getContext('2d', { alpha: false });
    this.video.muted = true;
    this.camera.set(this.camera.fit());
    onFrame((now) => this.#frame(now));
  }

  // ---- layout ----

  setPort(port) {
    const before = this.camera.port, shape = ({ w, h, top, left, right, room }) => JSON.stringify([w, h, top, left, right, room]);
    if (shape(port) !== shape(before)) {
      this.#anim = null; this.#home = null;
      this.camera.reshape(port);
      this.#touch(false);
    } else this.camera.port = port;
    this.#size();
  }

  setDisplay({ id, w, h }) {
    const changed = id !== this.#display, same = w === this.camera.disp.w && h === this.camera.disp.h;
    if (!changed && same) return;
    if (!this.#display && same) { this.#display = id; if (this.wanted) this.wanted.d = id; return; }
    this.#display = id; this.#anim = null; this.#home = null;
    this.camera.reshape(this.camera.port, { w, h });
    if (changed) this.camera.set(this.camera.fit());
    this.#room();
    this.#touch(false);
  }

  /** The overview canvas has the shape of the display. */
  #room() {
    const { w, h } = this.camera.disp, cw = Math.round(w * WIDE), ch = Math.round(h * WIDE);
    if (this.wide.width !== cw || this.wide.height !== ch) { this.wide.width = cw; this.wide.height = ch; }
  }

  get display() { return this.#display; }

  /** The size the Mac's screen had last time. Usually it still has it, and the first picture can be asked for at once. */
  expect({ w, h }) { if (!this.#display && w > 0 && h > 0) this.camera.reshape(this.camera.port, { w, h }); }

  setQuality(q) { this.quality = q; this.#size(); this.#touch(false); }

  #size() {
    const { w, h } = this.camera.port;
    this.out = outputSize(w, h, Math.min(devicePixelRatio || 1, 3), this.quality);
    for (const el of [this.video, this.still]) { el.style.width = `${w}px`; el.style.height = `${h}px`; }
    this.#dirty = true; wake();
  }

  // ---- connection ----

  /** A new session: nothing the last one said about its frames counts any more. Call before anything is received. */
  begin() {
    this.freeze();
    this.#track.clear(); this.shown = null; this.wanted = null; this.#unplaced = 0; this.#asked = 0;
    this.video.classList.add('unplaced');
  }

  /** A new stream; the old picture stays on top until the new one is in place. */
  attach(track) {
    this.#held = false;
    this.video.srcObject = new MediaStream([track]);
    this.#listen();
    return this.play();
  }

  play() { return this.video.play(); }

  /** The video shows the Mac, and where it belongs. */
  get placed() { return this.hasPicture && !this.video.classList.contains('unplaced'); }

  /** The line is gone: keep what can be seen. Browsers paint a black frame when a stream ends. */
  freeze() {
    if (this.hasPicture && !this.#held && this.#cover !== 'on') this.#copy(this.shown);
    this.#held = true;
  }

  /** Back in front with the same connection: the copy may go as soon as a frame has arrived. */
  thaw() {
    this.#held = false;
    if (this.#cover === 'on') this.#asked = Math.min(this.#asked, performance.now() - GIVE_UP_MS + 200);
  }

  dim(on) { this.stage.classList.toggle('dim', on); }

  /** The person said goodbye: nothing of the Mac stays on the glass. */
  forget() {
    this.video.srcObject = null;
    this.video.classList.add('unplaced');
    this.still.hidden = true; this.#cover = 'off'; this.#coverRegion = null;
    this.wideCtx.fillRect(0, 0, this.wide.width, this.wide.height);
    this.hasPicture = false; this.shown = null; this.wanted = null;
    this.dim(false);
  }

  /** First request on a new connection. */
  askNow() { this.wanted = null; this.#ask(performance.now(), true); }

  onRegion(r) {
    if (!this.#track.add(r)) return;
    // Usually the copy is up since the request. If the Mac changed the view by itself, cover before the frame arrives.
    if (this.hasPicture && this.shown && this.#cover !== 'on' && !sameMapping(r, this.shown)) this.#copy(this.shown);
  }

  // ---- moving the view ----

  #touch(moving = true) {
    this.#dirty = true;
    if (moving) { this.#movedAt = performance.now(); this.#moving = true; } else { this.#movedAt = 0; this.#moving = true; }
    this.on.moved?.();
    wake();
  }

  stop() { this.#anim = null; }

  /** Fingers inside the picture: that point stays under them. Beside it (portrait): zoom into the pointer. */
  pinchStart(x, y, focus) {
    this.#before = [this.#anim?.to ?? this.camera.state, this.#home];
    this.#anim = null; this.#home = null;
    const [mx, my] = this.camera.toMac(x, y), { w, h } = this.camera.disp, slack = 12 / this.camera.s;
    const inside = mx > -slack && my > -slack && mx < w + slack && my < h + slack;
    this.#anchor = inside ? null : focus;
    this.#pan = { vx: 0, vy: 0, t: performance.now() };
  }

  pinch(x, y, k, dx, dy) {
    const c = this.camera;
    if (!this.#anchor) c.pinch(x, y, k, dx, dy);
    else {
      const [ax, ay] = c.toPhone(...this.#anchor), u = c.usable();
      c.pinch(ax, ay, k);
      const pull = Math.min(1, Math.max(0, Math.log2(k) * 1.1));
      c.ox += ((u.x0 + u.x1) / 2 - ax) * pull + dx; c.oy += ((u.y0 + u.y1) / 2 - ay) * pull + dy;
      if (c.zoom > 1) {
        const r = c.range();
        c.ox = Math.min(Math.max(c.ox, r.x[0]), r.x[1]); c.oy = Math.min(Math.max(c.oy, r.y[0]), r.y[1]);
      }
    }
    const now = performance.now(), p = this.#pan, dt = Math.max(1, now - p.t), mix = Math.min(1, dt / 40);
    p.vx += (dx / dt - p.vx) * mix; p.vy += (dy / dt - p.vy) * mix; p.t = now;
    this.#touch();
  }

  pinchEnd(glide = false) {
    const c = this.camera, p = this.#pan, aim = c.copy();
    if (glide && p && performance.now() - p.t < 60 && Math.hypot(p.vx, p.vy) > 0.25) { aim.ox += p.vx * 220; aim.oy += p.vy * 220; }
    this.#anchor = null; this.#pan = null;
    this.glideTo(aim.settled(), glide ? 420 : 260);
  }

  /** It was not meant as a pinch. */
  pinchUndo() {
    const [camera, home] = this.#before;
    this.#anchor = null; this.#pan = null; this.#home = home;
    this.glideTo(camera, 160);
  }

  follow(x, y) {
    if (this.#anim) return;
    if (this.camera.follow(x, y)) { this.#home = null; this.#touch(); }
  }

  glideTo(to, ms = 260) {
    const from = this.camera.state;
    if (Math.abs(to.s - from.s) < 1e-6 && Math.abs(to.ox - from.ox) < 0.05 && Math.abs(to.oy - from.oy) < 0.05) { this.camera.set(to); return this.#touch(false); }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 1;
    this.#anim = { from, to, t0: 0, ms };
    this.#dirty = true;
    // The destination is known already, so the Mac can start on it now.
    this.#ask(performance.now(), true, to);
    wake();
  }

  /** Zoom by a step around a point, for the hardware keyboard and VoiceOver. */
  zoomBy(k, focus) {
    const c = this.camera.copy(), [x, y] = c.toPhone(...focus);
    c.pinch(x, y, k);
    this.glideTo(c.settled());
  }

  /** The keyboard came up or went away. */
  keepVisible(point) {
    if (point) {
      this.#home ??= this.camera.state;
      this.glideTo(this.camera.revealing(...point));
    } else {
      const c = this.camera.copy();
      if (this.#home) c.set(this.#home);
      this.#home = null;
      this.glideTo(c.settled());
    }
  }

  // ---- talking to the Mac ----

  #ask(now, exact, at = null) {
    if (!this.out) return;
    const c = at ? this.camera.copy().set(at) : this.camera;
    const margin = !exact && c.zoom > 1.02 ? 0.1 : 0;
    const v = { d: this.#display, ...c.viewRect(this.out, margin), pw: this.out.pw, ph: this.out.ph };
    for (const k of ['x', 'y', 'w', 'h']) v[k] = round(v[k]);
    if (sameView(v, this.wanted)) return;
    if (!this.on.ask({ t: 'view', seq: ++this.#seq, ...v })) return;
    this.wanted = v; this.#asked = now;
    if (this.hasPicture && this.shown && this.#cover !== 'on') this.#copy(this.shown);
  }

  // ---- video frames ----

  #listen() {
    const v = this.video;
    if (!v.requestVideoFrameCallback) return this.#listenWithoutFrames();
    if (this.#ticket) v.cancelVideoFrameCallback(this.#ticket);
    const each = (now, meta) => {
      this.#ticket = v.requestVideoFrameCallback(each);
      this.#shownFrame(now, meta);
    };
    this.#ticket = v.requestVideoFrameCallback(each);
  }
  #ticket = 0;

  /** Very old browsers: poll the clock of the video instead. */
  #listenWithoutFrames() {
    clearInterval(this.#ticket);
    let last = -1;
    this.#ticket = setInterval(() => {
      if (this.video.currentTime === last || this.video.readyState < 2) return;
      last = this.video.currentTime;
      this.#shownFrame(performance.now(), {});
    }, 16);
  }

  #shownFrame(now, meta) {
    if (this.#held) return;
    const rtp = meta.rtpTimestamp;
    if (rtp !== undefined) this.#stamped = true;
    else if (this.#stamped) return; // painted by the browser, not by the Mac
    this.frames++;
    this.on.frame?.(now, meta);
    let region = this.#track.at(rtp);
    if (!region) {
      // A picture nobody described. Wait a little for the description, then believe in the request.
      if (!this.wanted || ++this.#unplaced < 20) return;
      region = { ...this.wanted, fx: 0, fy: 0, fw: 1, fh: 1 };
    }
    const moved = region !== this.shown;
    if (moved) { this.shown = region; this.#dirty = true; wake(); }
    if (!this.placed) {
      this.video.classList.remove('unplaced');
      const first = !this.hasPicture;
      this.hasPicture = true;
      if (first) this.#remember();
      this.on.picture?.(first);
    }
    if (this.#cover !== 'on') return;
    const answered = !this.#track.aheadOf(rtp)
      && (!this.wanted || answers(region, this.wanted) || now - this.#asked > GIVE_UP_MS);
    if (answered) { this.#cover = 'leaving'; this.#leaveIn = 2; wake(); }
    else if (moved) this.#copy(region);
    // Pixels and position of the copy have to change in the same instant.
    if (this.#dirty) this.#place();
  }

  /** Still copy of the current frame on top of the video. */
  #copy(region) {
    const { videoWidth: w, videoHeight: h } = this.video;
    if (!region || !w || !h) return;
    if (this.still.width !== w || this.still.height !== h) { this.still.width = w; this.still.height = h; }
    try { this.stillCtx.drawImage(this.video, 0, 0, w, h); } catch { return; }
    if (this.#cover === 'off') this.#remember();
    this.#coverRegion = region;
    this.#cover = 'on';
    this.still.classList.remove('fade');
    this.still.hidden = false;
    this.#place();
    wake();
  }

  /** Keeps a small picture of the whole display behind the video, so that zooming out or panning never meets black. */
  #remember() {
    const r = this.shown, v = this.video;
    if (!r || !v.videoWidth) return;
    this.#room();
    const { videoWidth: vw, videoHeight: vh } = v;
    try {
      this.wideCtx.imageSmoothingQuality = 'medium';
      this.wideCtx.drawImage(v, r.fx * vw, r.fy * vh, r.fw * vw, r.fh * vh, r.x * WIDE, r.y * WIDE, r.w * WIDE, r.h * WIDE);
    } catch { /* no picture yet */ }
  }

  // ---- every animation frame ----

  #frame(now) {
    let more = false;
    if (this.#anim) {
      const a = this.#anim;
      a.t0 ||= now;
      const u = Math.min(1, (now - a.t0) / a.ms), e = easeOut(u);
      const mix = (p, q) => p + (q - p) * e;
      this.camera.set(u < 1 ? { s: mix(a.from.s, a.to.s), ox: mix(a.from.ox, a.to.ox), oy: mix(a.from.oy, a.to.oy) } : a.to);
      this.#dirty = true;
      this.on.moved?.();
      if (u < 1) more = true; else { this.#anim = null; this.#moving = true; this.#movedAt = 0; }
    }
    if (this.#moving && !this.#anim) {
      const still = now - this.#movedAt >= STILL_MS;
      if (still) { this.#moving = false; this.#ask(now, true); }
      else { more = true; if (now - this.#asked >= ASK_MS) this.#ask(now, false); }
    }
    if (this.#cover === 'leaving') {
      more = true;
      // The new transform needs to be on the glass before the copy may go.
      if (!this.#dirty && --this.#leaveIn <= 0) {
        this.#cover = 'fading'; this.#fadeT = now;
        this.still.classList.add('fade');
        if (this.camera.zoom > 1.02) this.#remember();
      }
    } else if (this.#cover === 'fading') {
      if (now - this.#fadeT > FADE_MS + 20) { this.#cover = 'off'; this.still.hidden = true; } else more = true;
    }
    if (this.#dirty) this.#place();
    return more;
  }
  #fadeT = 0;

  #place() {
    this.#dirty = false;
    const { w, h } = this.camera.port, c = this.camera;
    if (this.shown) this.video.style.transform = c.place(frameRect(this.shown), w, h);
    if (this.#coverRegion) this.still.style.transform = c.place(frameRect(this.#coverRegion), w, h);
    this.wide.style.transform = c.place({ x: 0, y: 0, w: c.disp.w, h: c.disp.h }, this.wide.width, this.wide.height);
  }

  /** For tests and statistics. */
  get state() {
    return { cover: this.#cover, moving: this.#moving, animating: !!this.#anim, wanted: this.wanted, shown: this.shown, camera: this.camera.state, zoom: this.camera.zoom };
  }
}

return { View };
})();

// crypto.js
const $crypto_js = (() => {
// Everything secret: pairing math, derived keys and the envelopes that cross the meeting servers.
const subtle = globalThis.crypto.subtle;
const utf8 = new TextEncoder();
const text = new TextDecoder('utf-8', { fatal: true });

const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

function concat(...parts) {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
}

function toB64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromB64url(s) {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('not base64url');
  const raw = atob(s.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function fromB64(s) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

const sha256 = async (bytes) => new Uint8Array(await subtle.digest('SHA-256', bytes));
const hkdf = (salt, info) => ({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8.encode(info) });
const EMPTY = new Uint8Array(0);

// ---- Pairing (DESIGN.md 5.5) ----

async function newPairingKeys() {
  const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  return { privateKey: pair.privateKey, pub: new Uint8Array(await subtle.exportKey('raw', pair.publicKey)) };
}

async function commitment(pubMac, nb) {
  return sha256(concat(pubMac, nb));
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function pairingCode(pubPhone, pubMac, na, nb) {
  const h = await sha256(concat(utf8.encode('suishen1 code'), pubPhone, pubMac, na, nb));
  const n = new DataView(h.buffer).getUint32(0) % 1000000;
  return String(n).padStart(6, '0');
}

async function deviceId(pubPhone) {
  return hex((await sha256(pubPhone)).subarray(0, 8));
}

/** The shared secret, usable for deriving but never readable again. */
async function pairingRoot(privateKey, pubPhone, pubMac, na, nb) {
  const peer = await subtle.importKey('raw', pubMac, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const x = await subtle.deriveBits({ name: 'ECDH', public: peer }, privateKey, 256);
  const ikm = await subtle.importKey('raw', x, 'HKDF', false, ['deriveBits']);
  const salt = await sha256(concat(pubPhone, pubMac, na, nb));
  return importRoot(await subtle.deriveBits(hkdf(salt, 'suishen1 root'), ikm, 256));
}

const importRoot = (raw) => subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits', 'deriveKey']);

// ---- Meeting keys and envelopes (DESIGN.md 5.3) ----

async function meetingKeys(root) {
  const aes = { name: 'AES-GCM', length: 256 };
  const topic = async (dir) => hex(new Uint8Array(await subtle.deriveBits(hkdf(EMPTY, `suishen1 topic ${dir}`), root, 128)));
  const [toMac, toPhone, topicToMac, topicToPhone] = await Promise.all([
    subtle.deriveKey(hkdf(EMPTY, 'suishen1 key phone>mac'), root, aes, false, ['encrypt', 'decrypt']),
    subtle.deriveKey(hkdf(EMPTY, 'suishen1 key mac>phone'), root, aes, false, ['encrypt', 'decrypt']),
    topic('phone>mac'), topic('mac>phone'),
  ]);
  return { toMac, toPhone, topicToMac, topicToPhone };
}

const MAX_ENVELOPE = 3800;
const DEFLATED = 1;
const CLOCK_SLACK_MS = 120_000;

async function pipe(bytes, transform) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(transform));
  return new Uint8Array(await out.arrayBuffer());
}

async function seal(key, topic, message) {
  let body = utf8.encode(JSON.stringify(message));
  let flags = 0;
  if (typeof CompressionStream === 'function') {
    try {
      const small = await pipe(body, new CompressionStream('deflate-raw'));
      if (small.length < body.length) { body = small; flags |= DEFLATED; }
    } catch { /* older engines: send it uncompressed */ }
  }
  const nonce = randomBytes(12);
  const sealed = await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: utf8.encode(topic) }, key, body);
  const env = toB64url(concat(Uint8Array.of(flags), nonce, new Uint8Array(sealed)));
  if (env.length > MAX_ENVELOPE) throw new Error(`envelope too long: ${env.length}`);
  return env;
}

async function open(key, topic, envelope) {
  const raw = fromB64url(envelope.trim());
  if (raw.length < 29) throw new Error('envelope too short');
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: raw.subarray(1, 13), additionalData: utf8.encode(topic) }, key, raw.subarray(13));
  let body = new Uint8Array(plain);
  if (raw[0] & DEFLATED) body = await pipe(body, new DecompressionStream('deflate-raw'));
  return JSON.parse(text.decode(body));
}

/** Drops repeats and stale messages; one per meeting. */
class FreshOnly {
  #seen = new Map();
  accept(m, now = Date.now()) {
    if (!m || typeof m.id !== 'string' || typeof m.ts !== 'number') return false;
    if (Math.abs(now - m.ts) > CLOCK_SLACK_MS) return false;
    for (const [id, at] of this.#seen) if (now - at > 300_000) this.#seen.delete(id);
    if (this.#seen.has(m.id)) return false;
    this.#seen.set(m.id, now);
    return true;
  }
}

return { randomBytes, hex, concat, toB64url, fromB64url, fromB64, newPairingKeys, commitment, sameBytes, pairingCode, deviceId, pairingRoot, importRoot, meetingKeys, MAX_ENVELOPE, seal, open, FreshOnly };
})();

// pointer.js
const $pointer_js = (() => {
// The pointer lives on the phone: it moves with the finger in the same frame, and the Mac follows.
const { onFrame, wake } = $loop_js;
const { fromB64 } = $crypto_js;

const IDLE_MS = 300;      // the phone has the last word until it has been still this long
const SOON_MS = 4;        // moves closer together than this go with the next frame
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const fine = (n) => Math.round(n * 100) / 100;

/** A Mac arrow drawn as shapes, sharp at any size, until the Mac sends its own. */
const ARROW = { w: 17, h: 24, hx: 3, hy: 3 };
const ARROW_PATH = [[0, 0], [0, 15.6], [3.55, 12.2], [5.95, 17.75], [8.6, 16.6], [6.25, 11.15], [11.2, 11.15]];

class Pointer {
  x = 0; y = 0;
  held = false;
  wanted = true;           // the mode wants a pointer on screen
  seq = 0;                 // shared by moves and scrolls, always rising
  #sent = 0;               // seq of the last move
  #sentAt = 0;
  #acked = 0;
  #again = 0;
  #movedAt = -1e9;
  #dirtyMove = false;
  #soon = false;
  #dirty = true;
  #before = null;
  #truth = null;
  #glide = null;
  #images = new Map();
  #image = null;
  #drawnFor = '';
  #known = false;          // a real position was heard or made
  #shownUntil = 0;

  /** out(message) -> sent? for the loose channel; view for geometry */
  constructor(layer, view, out) {
    this.layer = layer; this.view = view; this.out = out;
    this.canvas = layer.querySelector('canvas');
    this.ring = layer.querySelector('.ring');
    this.ctx = this.canvas.getContext('2d');
    onFrame((now) => this.#frame(now));
  }

  get size() { return this.view.camera.disp; }
  get at() { return [this.x, this.y]; }

  // ---- moving ----

  /** Remember the place before a touch: a tap that slips must click there. */
  mark() { this.#before = [this.x, this.y]; this.#glide = null; }
  backToMark() { if (this.#before) this.moveTo(...this.#before); }

  moveBy(dx, dy) { this.moveTo(this.x + dx, this.y + dy); }

  moveTo(x, y) {
    const { w, h } = this.size;
    this.x = clamp(x, 0, w - 0.01); this.y = clamp(y, 0, h - 0.01);
    this.#known = true; this.#glide = null; this.#dirtyMove = true; this.#dirty = true; this.#again = 3;
    this.#movedAt = performance.now();
    this.#shownUntil = this.#movedAt + 1500;
    wake();
    // The Mac hears of it at once and not with the next frame: an iPad that saves power draws only 30 a second.
    if (this.#soon) return;
    this.#soon = true;
    queueMicrotask(() => { this.#soon = false; const now = performance.now(); if (this.#dirtyMove && now - this.#sentAt >= SOON_MS) this.#tell(now); });
  }

  #tell(now) {
    const seq = ++this.seq;
    if (!this.out({ t: 'm', s: seq, x: fine(this.x), y: fine(this.y) })) return false;
    this.#sent = seq; this.#sentAt = now; this.#dirtyMove = false;
    return true;
  }

  /** When it was left behind by zooming, it comes to where the person looks. */
  comeIntoView() {
    const c = this.view.camera, u = c.usable(), [px, py] = c.toPhone(this.x, this.y);
    const inset = Math.min(40, (u.x1 - u.x0) / 4, (u.y1 - u.y0) / 4);
    const qx = clamp(px, u.x0 + inset, u.x1 - inset), qy = clamp(py, u.y0 + inset, u.y1 - inset);
    if (px < u.x0 - 1 || px > u.x1 + 1 || py < u.y0 - 1 || py > u.y1 + 1) this.moveTo(...c.toMac(qx, qy));
  }

  // ---- what the Mac says ----

  truth({ x, y, d, vis, id, ack }) {
    this.#acked = Math.max(this.#acked, ack ?? 0);
    if (d && this.view.display && d !== this.view.display) vis = false; // it is on another display
    else this.#truth = { x, y, at: performance.now(), upToDate: ack === undefined || ack >= this.#sent };
    if (vis !== undefined && vis !== this.macShows) { this.macShows = vis; this.#dirty = true; }
    if (id !== undefined && id !== this.imageId) { this.imageId = id; this.#use(this.#images.get(id)); }
    if (!this.#known && vis !== false) { this.#known = true; this.x = x; this.y = y; this.#dirty = true; }
    wake();
  }
  macShows = true;
  imageId = undefined;

  async addImage({ id, png, w, h, hx, hy }) {
    try {
      const bitmap = await createImageBitmap(new Blob([fromB64(png)], { type: 'image/png' }));
      if (!(w > 0 && h > 0 && w <= 256 && h <= 256)) return;
      this.#images.set(id, { bitmap, w, h, hx, hy });
      if (this.#images.size > 80) this.#images.delete(this.#images.keys().next().value);
      if (id === this.imageId || this.imageId === undefined) this.#use(this.#images.get(id));
    } catch { /* keep the arrow */ }
  }

  #use(image) { if (image) { this.#image = image; this.#drawnFor = ''; this.#dirty = true; wake(); } }

  /** New connection: the Mac starts from scratch. */
  reset() { this.#truth = null; this.#images.clear(); this.imageId = undefined; this.#acked = 0; this.#sent = 0; this.held = false; }

  // ---- signs ----

  offer(on) { this.layer.classList.toggle('offer', on); this.#dirty = true; wake(); }
  hold(on) { this.held = on; this.layer.classList.toggle('held', on); this.#dirty = true; wake(); }
  redraw() { this.#dirty = true; wake(); }
  show(ms = 1500) { this.#shownUntil = performance.now() + ms; this.#dirty = true; wake(); }

  // ---- every animation frame ----

  #frame(now) {
    let more = false;
    if (this.#dirtyMove) {
      if (!this.#tell(now)) more = this.view.hasPicture;
    } else if (this.#again > 0 && this.#sent > this.#acked) {
      // The last position must arrive even if its packet was lost.
      if (now - this.#sentAt > 90) { this.#again--; this.#dirtyMove = true; }
      more = true;
    }
    more = this.#agree(now) || more;
    if (this.#dirty) this.#place(now);
    if (!this.wanted && now < this.#shownUntil) more = true;
    return more;
  }

  /** Something else moved the Mac's pointer: glide there once the phone has been still. */
  #agree(now) {
    const t = this.#truth;
    if (!t) return false;
    const idle = now - this.#movedAt;
    if (this.held || !(t.upToDate || idle > 1500)) return false;
    const off = Math.hypot(t.x - this.x, t.y - this.y);
    if (off < (this.#glide ? 0.01 : 0.75) || t.at < this.#movedAt) { this.#glide = null; return false; }
    if (idle < IDLE_MS) return true;
    if (!this.#glide || this.#glide.x !== t.x || this.#glide.y !== t.y) this.#glide = { x: t.x, y: t.y, t: now };
    const dt = Math.min(50, now - this.#glide.t) || 8, k = 1 - Math.exp(-dt / 30);
    this.#glide.t = now;
    this.x += (t.x - this.x) * k; this.y += (t.y - this.y) * k;
    if (Math.hypot(t.x - this.x, t.y - this.y) < 0.4) { this.x = t.x; this.y = t.y; }
    this.#shownUntil = now + 1500;
    this.#dirty = true;
    return true;
  }

  #place(now) {
    this.#dirty = false;
    const c = this.view.camera, dpr = Math.min(devicePixelRatio || 1, 3);
    const size = clamp(0.86 + c.s * 0.34, 0.95, 1.7);
    this.#paint(size, dpr);
    const { hx, hy } = this.#image ?? ARROW, snap = (v) => Math.round(v * dpr) / dpr;
    const [px, py] = c.toPhone(this.x, this.y);
    const show = this.#known && this.view.hasPicture && (this.wanted ? this.macShows || now - this.#movedAt < 2000 : now < this.#shownUntil || this.held);
    this.layer.classList.toggle('gone', !show);
    if (!this.wanted && show) this.#dirty = true;
    this.canvas.style.transform = `translate3d(${snap(px - hx * size)}px, ${snap(py - hy * size)}px, 0)`;
    this.ring.style.transform = `translate3d(${px.toFixed(2)}px, ${py.toFixed(2)}px, 0)`;
  }

  #paint(size, dpr) {
    const img = this.#image, key = `${img ? this.imageId : 'arrow'} ${size.toFixed(2)} ${dpr}`;
    if (key === this.#drawnFor) return;
    this.#drawnFor = key;
    const { w, h } = img ?? ARROW, k = size * dpr, cv = this.canvas, g = this.ctx;
    cv.width = Math.ceil(w * k); cv.height = Math.ceil(h * k);
    cv.style.width = `${cv.width / dpr}px`; cv.style.height = `${cv.height / dpr}px`;
    g.imageSmoothingQuality = 'high';
    if (img) { g.drawImage(img.bitmap, 0, 0, w * k, h * k); return; }
    g.setTransform(k, 0, 0, k, ARROW.hx * k, ARROW.hy * k);
    g.beginPath();
    ARROW_PATH.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.lineJoin = 'round';
    g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 2.2 * k; g.shadowOffsetY = 0.8 * k;
    g.lineWidth = 2.3; g.strokeStyle = '#fff'; g.stroke();
    g.shadowColor = 'transparent';
    g.fillStyle = '#000'; g.fill();
  }

  get debug() { return { sent: this.#sent, acked: this.#acked, truth: this.#truth, known: this.#known, image: this.#image && this.imageId }; }
}

/** Small rings where a click happened. */
class Ripples {
  #pool = [];
  #next = 0;
  constructor(layer) {
    for (let i = 0; i < 4; i++) { const el = document.createElement('i'); el.className = 'ripple'; layer.append(el); this.#pool.push(el); }
  }
  at(px, py, kind = 'left') {
    const el = this.#pool[this.#next = (this.#next + 1) % this.#pool.length];
    el.getAnimations().forEach((a) => a.cancel());
    el.dataset.kind = kind;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const place = `translate3d(${px}px, ${py}px, 0)`;
    el.animate(calm
      ? [{ transform: `${place} scale(.8)`, opacity: 0.8 }, { transform: `${place} scale(.8)`, opacity: 0 }]
      : [{ transform: `${place} scale(.25)`, opacity: 0.95 }, { transform: `${place} scale(1)`, opacity: 0 }],
    { duration: kind === 'left' ? 280 : 380, easing: 'cubic-bezier(.2,.7,.3,1)' });
  }
}

return { Pointer, Ripples };
})();

// gestures.js
const $gestures_js = (() => {
// Pure state machine: touches in, intentions out. No DOM, no clock of its own (times are passed in, in ms),
// so every rule here is unit tested.
//
// Two modes. 'pad': the glass is a trackpad and moves the pointer relatively. 'touch': fingers act where they land.

const TUNE = {
  tapMs: 230,        // longest contact that still is a tap
  tapSlop: 9,        // how far a tapping finger may slip
  moveSlop: 2.5,     // before the pointer starts to follow
  againMs: 300,      // gap between two taps that belong together
  promptMs: 160,     // a gap this short is always meant as "tap and drag"
  againSlop: 42,
  graspMs: 110,      // resting this long after a tap offers a drag
  pressMs: 450,      // long press (pad: offers a drag, touch: right click)
  offerMs: 1500,     // an offered drag is withdrawn after this, a resting thumb must not drag things
  manyTapMs: 330,    // tap with two or three fingers
  manyTapSlop: 16,
  thirdMs: 150,      // three fingers never land at once: this late the third one still belongs to the first two
  thirdTravel: 36,   // how far three fingers go until it is a swipe
  scrollSlop: 4,
  pinchSlop: 9,
  dragSlop: 7,       // touch mode: finger movement that becomes a scroll
  tailMs: 150,       // after a two-finger gesture one finger may go on as pointer, but not at once
  tailSlop: 8,
  velocityMs: 90,
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

class Gestures {
  #emit; #halt;
  #f = new Map();         // finger id -> {x, y, x0, y0, bx, by}: now, where it landed, where the present gesture counts from
  #phase = 'idle';
  #t0 = 0;                // first finger down
  #deadline = Infinity;
  #lastTap = null;        // {t, x, y, n}
  #again = false;         // this contact follows a tap
  #prompt = false;
  #muted = false;         // this contact only stopped a coasting scroll
  #offer = '';            // 'press' | 'again'
  #far = 0;               // farthest any finger got from where it landed
  #base = null;           // {x, y, d} middle and distance of two fingers
  #axis = '';
  #trail = [];            // recent scroll positions for the release speed
  #near = null;           // {t, x, y}: the last place before a movement became a scroll
  #tail = null;
  #most = 0;
  mode;

  /** emit(action) receives intentions; halt() stops a coasting scroll and says whether there was one. */
  constructor(emit, { mode = 'pad', halt = () => false } = {}) {
    this.#emit = emit; this.#halt = halt; this.mode = mode;
  }

  get phase() { return this.#phase; }
  get deadline() { return this.#deadline; }
  get busy() { return this.#f.size > 0; }
  get count() { return this.#f.size; }
  get began() { return this.#t0; }

  setMode(mode, t = 0) {
    if (mode === this.mode) return;
    this.cancel(t);
    this.mode = mode;
    this.#lastTap = null;
  }

  down(id, x, y, t) {
    if (this.#deadline <= t) this.tick(t);
    this.#f.set(id, { x, y, x0: x, y0: y, bx: x, by: y });
    const n = this.#f.size;
    if (n === 1) return this.#first(x, y, t);
    this.#most = Math.max(this.#most, n);
    const p = this.#phase;
    if (n === 2) {
      if (p === 'drag' || p === 'dead') return;
      if (p === 'offer') this.#withdraw();
      if (p === 'swipe') this.#endScroll(t, false);
      // The first finger may slip a little before the second one lands; that still is a two-finger tap.
      const early = (p === 'one' || p === 'move') && t - this.#t0 <= TUNE.manyTapMs && this.#far <= TUNE.tapSlop;
      if (p === 'move') this.#emit({ do: 'moved', t });
      this.#to('two');
      this.#base = this.#pair();
      this.#near = { t, x: this.#base.x, y: this.#base.y };
      this.#base.early = early && !this.#muted;
      this.#base.slipped = p === 'move';
      this.#base.fresh = t - this.#t0 <= TUNE.manyTapMs;
      return;
    }
    if (n === 3) return this.#third(t);
    if (n > 3 && (p === 'three' || p === 'two')) this.#to('dead');
  }

  /** changed: [{id, x, y}] */
  move(changed, t) {
    if (this.#deadline <= t) this.tick(t);
    let dx = 0, dy = 0;
    const [firstId] = this.#f.keys();
    for (const c of changed) {
      const f = this.#f.get(c.id);
      if (!f) continue;
      if (c.id === firstId) { dx = c.x - f.x; dy = c.y - f.y; }
      f.x = c.x; f.y = c.y;
      this.#far = Math.max(this.#far, Math.hypot(f.x - f.x0, f.y - f.y0));
    }
    const f = this.#f.get(firstId);
    if (!f) return;
    switch (this.#phase) {
      case 'one': return this.#undecided(f, t);
      case 'move': if (dx || dy) this.#emit({ do: 'move', dx, dy, x: f.x, y: f.y, t }); return;
      case 'drag': if (dx || dy) this.#emit({ do: 'drag', dx, dy, x: f.x, y: f.y, t }); return;
      case 'offer': if (dist(f, { x: f.bx, y: f.by }) > TUNE.moveSlop) { this.#grab(f, t); this.#resume(f, t); } return;
      case 'rest': if (dist(f, { x: f.bx, y: f.by }) > TUNE.moveSlop) this.#startMoving(f, t); return;
      case 'swipe': return this.#scrollTo(f.x, f.y, t);
      case 'two': return this.#decideTwo(t);
      case 'scroll': { const p = this.#pair(); if (p) this.#scrollTo(p.x, p.y, t); return; }
      case 'pinch': return this.#pinchTo();
      case 'three': return this.#swipeThree();
      case 'tail': return this.#afterwards(f, t);
    }
  }

  up(id, t) {
    if (this.#deadline <= t) this.tick(t);
    const f = this.#f.get(id);
    if (!f) return;
    const [firstId] = this.#f.keys();
    this.#f.delete(id);
    const left = this.#f.size;
    switch (this.#phase) {
      case 'one': this.#liftOne(f, t, false); break;
      case 'move':
        if (t - this.#t0 <= TUNE.tapMs && this.#far <= TUNE.tapSlop && this.#most === 1) this.#liftOne(f, t, true);
        else { this.#lastTap = null; this.#emit({ do: 'moved', t }); }
        break;
      case 'offer':
        this.#withdraw();
        if (this.#offer === 'again' && this.#far <= TUNE.tapSlop) this.#click(f, t);
        break;
      case 'drag':
        if (id !== firstId) return;
        this.#emit({ do: 'drop', x: f.x, y: f.y, t });
        this.#lastTap = null;
        this.#to(left ? 'dead' : 'idle');
        break;
      case 'swipe': this.#endScroll(t, true); break;
      case 'scroll': this.#endScroll(t, true); this.#beginTail(t); break;
      case 'pinch': this.#emit({ do: 'pinchEnd', t }); this.#beginTail(t); break;
      case 'two':
        if (left === 0) {
          if (this.#base.early && t - this.#t0 <= TUNE.manyTapMs && this.#far <= TUNE.manyTapSlop) {
            this.#emit({ do: 'click', b: 1, n: 1, x: this.#base.x, y: this.#base.y, t, slipped: this.#base.slipped });
          }
          this.#lastTap = null;
        }
        break;
      case 'three':
        if (left === 0 && t - this.#t0 <= TUNE.manyTapMs && this.#far <= TUNE.manyTapSlop) this.#emit({ do: 'keyboard', t });
        break;
    }
    if (left === 0) { this.#to('idle'); this.#base = null; }
  }

  /** The system took the touches away: let go of everything, click nothing. */
  cancel(t) {
    const p = this.#phase;
    if (p === 'offer') this.#withdraw();
    if (p === 'drag') { const [f] = this.#f.values(); this.#emit({ do: 'drop', x: f?.x, y: f?.y, t, cancelled: true }); }
    if (p === 'swipe' || p === 'scroll') this.#endScroll(t, false);
    if (p === 'pinch') this.#emit({ do: 'pinchEnd', t });
    if (p === 'move') this.#emit({ do: 'moved', t });
    this.#f.clear(); this.#lastTap = null; this.#to('idle');
  }

  tick(t) {
    if (t < this.#deadline) return;
    const [f] = this.#f.values();
    this.#deadline = Infinity;
    if (!f) return;
    if (this.#phase === 'one') {
      if (this.#again) {
        this.#offer = 'again'; this.#to('offer');
        this.#deadline = this.#t0 + TUNE.tapMs + 20;
      } else if (this.mode === 'pad') {
        this.#offer = 'press'; this.#to('offer');
        this.#deadline = t + TUNE.offerMs;
      } else {
        this.#lastTap = null; this.#to('dead');
        if (!this.#muted) this.#emit({ do: 'click', b: 1, n: 1, x: f.x0, y: f.y0, t, held: true });
        return;
      }
      f.bx = f.x; f.by = f.y;
      this.#emit({ do: 'offer', x: f.x0, y: f.y0, t });
    } else if (this.#phase === 'offer') {
      if (this.#offer === 'again') this.#grab(f, t); // too long for a double tap: press and hold
      else { this.#withdraw(); this.#to('rest'); }
    }
  }

  // ---- one finger ----

  #first(x, y, t) {
    this.#t0 = t; this.#near = { t, x, y }; this.#far = 0; this.#most = 1; this.#tail = null; this.#offer = '';
    this.#muted = this.#halt() === true;
    const l = this.#lastTap;
    const gap = l ? t - l.t : Infinity;
    this.#again = !this.#muted && gap <= TUNE.againMs && Math.hypot(x - l.x, y - l.y) <= TUNE.againSlop;
    this.#prompt = this.#again && gap <= TUNE.promptMs;
    if (!this.#again) this.#lastTap = null;
    this.#to('one');
    this.#deadline = t + (this.#again ? TUNE.graspMs : TUNE.pressMs);
  }

  #undecided(f, t) {
    const d = Math.hypot(f.x - f.x0, f.y - f.y0);
    if (this.mode === 'pad') {
      if (d <= TUNE.moveSlop) return;
      if (!this.#prompt) return this.#startMoving(f, t);
      // A hasty double tap slips; only a real movement turns it into a drag.
      if (d > TUNE.tapSlop) { this.#grab(f, t); this.#resume(f, t); }
      return;
    }
    if (d <= (this.#prompt ? TUNE.tapSlop : TUNE.dragSlop)) { this.#near = { t, x: f.x, y: f.y }; return; }
    if (this.#prompt) { this.#grab(f, t); this.#resume(f, t); return; }
    this.#lastTap = null;
    this.#beginScroll('swipe', f.x0, f.y0, f.x, f.y, f.x - f.x0, f.y - f.y0, TUNE.dragSlop, t);
  }

  #startMoving(f, t) {
    this.#to('move');
    this.#again = false;
    this.#emit({ do: 'moving', x: f.x, y: f.y, t });
  }

  #liftOne(f, t, slipped) {
    const quick = t - this.#t0 <= TUNE.tapMs && this.#far <= TUNE.tapSlop;
    if (!quick || this.#muted) { this.#lastTap = null; return; }
    this.#click(f, t, slipped);
  }

  #click(f, t, slipped = false) {
    const l = this.#lastTap;
    const n = this.#again && l ? Math.min(l.n + 1, 3) : 1;
    // Clicks that belong together happen at one spot, however sloppy the second tap was.
    const x = n > 1 ? l.x : f.x0, y = n > 1 ? l.y : f.y0;
    this.#lastTap = { t, x, y, n };
    this.#emit({ do: 'click', b: 0, n, x, y, t, slipped });
  }

  #grab(f, t) {
    this.#withdraw();
    this.#to('drag');
    this.#emit({ do: 'grab', x: f.x0, y: f.y0, t });
  }

  /** The way travelled before the drag was recognised belongs to it, otherwise the thing lags behind the finger. */
  #resume(f, t) {
    const dx = f.x - f.bx, dy = f.y - f.by;
    if (dx || dy) this.#emit({ do: 'drag', dx, dy, x: f.x, y: f.y, t });
  }

  #withdraw() {
    if (this.#phase === 'offer') this.#emit({ do: 'offerEnd' });
  }

  // ---- two fingers ----

  #pair() {
    const [a, b] = this.#f.values();
    if (!b) return null;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, dist(a, b)) };
  }

  #decideTwo(t) {
    const p = this.#pair();
    if (!p) { if (this.#far > TUNE.manyTapSlop || t - this.#t0 > TUNE.manyTapMs) this.#beginTail(t); return; }
    const b = this.#base;
    const travel = Math.hypot(p.x - b.x, p.y - b.y), spread = Math.abs(p.d - b.d);
    if (this.mode === 'touch') {
      if (travel > TUNE.scrollSlop || spread > TUNE.scrollSlop) this.#beginPinch(p, t);
      return;
    }
    // One still finger and one moving finger make travel = spread / 2: that is a pinch, not a scroll.
    if (spread > TUNE.pinchSlop && spread > travel * 1.1) return this.#beginPinch(p, t);
    if (travel > TUNE.scrollSlop && travel > spread * 0.9) this.#beginScroll('scroll', b.x, b.y, p.x, p.y, p.x - b.x, p.y - b.y, TUNE.scrollSlop, t);
    else this.#near = { t, x: p.x, y: p.y };
  }

  #beginPinch(p, t) {
    this.#to('pinch');
    this.#lastTap = null;
    // Start from where the fingers are now, so nothing jumps.
    this.#base = p;
    this.#emit({ do: 'pinchStart', x: p.x, y: p.y, t });
  }

  #pinchTo() {
    const p = this.#pair(), b = this.#base;
    if (!p || (p.x === b.x && p.y === b.y && p.d === b.d)) return;
    this.#emit({ do: 'pinch', x: b.x, y: b.y, k: p.d / b.d, dx: p.x - b.x, dy: p.y - b.y });
    this.#base = p;
  }

  // ---- three fingers ----

  #third(t) {
    const p = this.#phase, together = t - this.#t0 <= TUNE.thirdMs;
    // Two that join a thumb resting on the glass are two.
    if (p === 'two' ? !this.#base.fresh : !(together && (p === 'scroll' || p === 'pinch'))) return;
    // The first two were already on their way and had been taken for something else.
    if (p === 'scroll') this.#endScroll(t, false);
    if (p === 'pinch') this.#emit({ do: 'pinchEnd', t, undo: true });
    if (!together) for (const f of this.#f.values()) { f.bx = f.x; f.by = f.y; }
    this.#lastTap = null;
    this.#to('three');
  }

  /** Once the way is clear it counts, a single time, and until the last finger has gone nothing else does. */
  #swipeThree() {
    const all = [...this.#f.values()];
    if (all.length !== 3) return;
    const ways = [all.map((f) => f.x - f.bx), all.map((f) => f.y - f.by)], [dx, dy] = ways.map((w) => (w[0] + w[1] + w[2]) / 3);
    const flat = Math.abs(dx) > Math.abs(dy), far = flat ? dx : dy;
    if (Math.abs(far) < TUNE.thirdTravel || Math.abs(far) < 1.5 * Math.abs(flat ? dy : dx)) return;
    // One finger that moves while two rest is no swipe.
    if (ways[flat ? 0 : 1].some((d) => d * Math.sign(far) < TUNE.thirdTravel / 3)) return;
    this.#to('dead');
    this.#emit({ do: 'sys', a: flat ? (far < 0 ? 'spaceRight' : 'spaceLeft') : far < 0 ? 'missionControl' : 'appWindows' });
  }

  // ---- scrolling ----

  #beginScroll(phase, x0, y0, x, y, dx, dy, slop, t) {
    this.#to(phase);
    this.#lastTap = null;
    this.#axis = Math.abs(dy) > 1.6 * Math.abs(dx) ? 'y' : Math.abs(dx) > 1.6 * Math.abs(dy) ? 'x' : '';
    // Only the slop itself is lost: a fast finger is far beyond it at its first report.
    const k = 1 - slop / Math.max(slop, Math.hypot(dx, dy));
    const fx = this.#axis === 'y' ? 0 : dx * k, fy = this.#axis === 'x' ? 0 : dy * k;
    this.#base = { x, y, d: 1 };
    this.#trail = [{ t, x: fx, y: fy }];
    // From where the fingers were just before. All there is when a busy page hears of a whole flick in one step.
    const n = this.#near;
    this.#near = { t: n.t, x: this.#axis === 'y' ? fx : fx - (x - n.x), y: this.#axis === 'x' ? fy : fy - (y - n.y) };
    this.#emit({ do: 'scrollStart', x: x0, y: y0, axis: this.#axis, t });
    if (fx || fy) this.#emit({ do: 'scroll', dx: fx, dy: fy, t });
  }

  #scrollTo(x, y, t) {
    const b = this.#base;
    const dx = this.#axis === 'y' ? 0 : x - b.x, dy = this.#axis === 'x' ? 0 : y - b.y;
    b.x = x; b.y = y;
    const last = this.#trail.at(-1);
    this.#trail.push({ t, x: last.x + dx, y: last.y + dy });
    while (this.#trail.length > 2 && t - this.#trail[1].t >= TUNE.velocityMs) this.#trail.shift();
    if (dx || dy) this.#emit({ do: 'scroll', dx, dy, t });
  }

  #endScroll(t, coast) {
    const z = this.#trail.at(-1), a = this.#trail.length > 1 ? this.#trail[0] : this.#near;
    let vx = 0, vy = 0;
    // A finger that rested before lifting means "stay here".
    if (coast && z && t - z.t < 50 && z.t > a.t) {
      const span = Math.max(z.t - a.t, 8);
      vx = (z.x - a.x) / span; vy = (z.y - a.y) / span;
    }
    this.#trail = [];
    this.#emit({ do: 'scrollEnd', vx, vy, t });
  }

  // ---- one finger left over ----

  #beginTail(t) {
    if (!this.#f.size) return;
    this.#to('tail');
    this.#tail = { t, x: null, y: null };
  }

  #afterwards(f, t) {
    const l = this.#tail;
    if (this.mode !== 'pad' || t - l.t < TUNE.tailMs) return;
    if (l.x === null) { l.x = f.x; l.y = f.y; return; }
    if (Math.hypot(f.x - l.x, f.y - l.y) > TUNE.tailSlop) this.#startMoving(f, t);
  }

  #to(phase) { this.#phase = phase; this.#deadline = Infinity; }
}

return { TUNE, Gestures };
})();

// input.js
const $input_js = (() => {
// Turns intentions (gestures, mouse, trackpad) into pointer movement, view changes and messages for the Mac.
const { Gestures, TUNE } = $gestures_js;
const { gain, Speed, Coast } = $motion_js;
const { onFrame, wake } = $loop_js;

const fine = (n) => Math.round(n * 100) / 100;
const exact = (n) => Math.round(n * 1e4) / 1e4;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const STROKE_MS = 250;
const SOON_MS = 4;                    // steps closer together than this go with the next frame
const CLICK = { ms: 1000, far: 40 };  // the pointer has been moved, and now comes the click
const TWICE = { ms: 350, far: 24 };   // a tap, and one more

class Input {
  #speed = new Speed();
  #coast = new Coast();
  #total = { x: 0, y: 0 };     // scrolled so far, in display points, never reset
  #scrolling = false;
  #scrollDirty = false; #scrollSoon = false; #scrollTold = -Infinity;
  #scrollAt = [0, 0];
  #fingerAt = 0;               // when the finger was where the scroll is now
  #timer = 0;
  #down = new Set();
  #stroke = -Infinity;         // when the last stroke that moved the pointer ended
  #last = { x: 0, y: 0, t: -Infinity, ...TWICE }; // where the last finger left the glass, and how soon and how near one belongs to it
  enabled = false;             // connected and a picture is there

  /** parts: {stage, view, pointer, ripples, send, sendLoose, modifiers, lend(t, ms) -> fingers, onKeyboard, onActivity} */
  constructor(parts) {
    Object.assign(this, parts);
    this.gestures = new Gestures((a) => this[`on_${a.do}`]?.(a), { mode: 'pad', halt: () => this.halt() });
    const s = this.stage, opts = { passive: false };
    s.addEventListener('touchstart', (e) => this.#touch(e, 'down'), opts);
    s.addEventListener('touchmove', (e) => this.#touch(e, 'move'), opts);
    s.addEventListener('touchend', (e) => this.#touch(e, 'up'), opts);
    s.addEventListener('touchcancel', (e) => this.cancel(e.timeStamp), opts);
    // Safari's own pinch, double-tap zoom, loupe and menus have no place here.
    for (const t of ['gesturestart', 'gesturechange', 'gestureend', 'contextmenu', 'selectstart', 'dragstart']) {
      document.addEventListener(t, (e) => { if (!e.target.closest?.('.selectable')) e.preventDefault(); }, opts);
    }
    onFrame((now) => this.#frame(now));
  }

  get mode() { return this.gestures.mode; }
  setMode(mode) { this.gestures.setMode(mode, performance.now()); this.pointer.wanted = mode === 'pad'; this.pointer.redraw(); }

  #touch(e, what) {
    e.preventDefault();
    const t = e.timeStamp || performance.now(), first = !this.gestures.busy;
    // One finger beside that on the control has to come soon. With a second one it is clear that they belong together.
    if (what === 'down' && this.enabled) for (const f of this.lend(t, first ? TUNE.thirdMs : TUNE.manyTapMs)) this.fingers([f], 'down', first ? f.t : t);
    this.fingers(e.changedTouches, what, t);
  }

  /** Also for those that came down on the control although they belong to the others beside it. */
  fingers(list, what, t) {
    const g = this.gestures;
    if (!this.enabled && !g.busy) return;
    this.onActivity?.();
    if (what === 'move') g.move(Array.from(list, (c) => ({ id: c.identifier, x: c.clientX, y: c.clientY })), t);
    else for (const { identifier, clientX: x, clientY: y } of list) {
      if (what === 'down') { g.down(identifier, x, y, t); continue; }
      g.up(identifier, t);
      this.#last = { x, y, t, ...(this.#stroke === t ? CLICK : TWICE) };
    }
    this.#arm();
  }

  cancel(t) { this.gestures.cancel(t); this.#arm(); }

  /** Whoever moves the pointer far does it in several strokes, one right behind the other. */
  strokes(t) { return this.enabled && this.mode === 'pad' && t - this.#stroke < STROKE_MS; }

  /** Does this finger come back to where the last one has left the glass? Then it means what is below the pointer there, whatever else lies at this place. */
  returns(t, { clientX, clientY }) { const { x, y, t: then, ms, far } = this.#last; return this.enabled && t - then < ms && Math.hypot(clientX - x, clientY - y) < far; }

  /** Does a finger that lands on the control now belong to those on the glass? A single one can be a thumb that rests there. */
  joins(t) { const g = this.gestures; return this.enabled && (g.count > 1 || g.busy && t - g.began <= TUNE.thirdMs); }

  #arm() {
    clearTimeout(this.#timer);
    const d = this.gestures.deadline;
    if (d < Infinity) this.#timer = setTimeout(() => { this.gestures.tick(Math.max(performance.now(), d)); this.#arm(); }, Math.max(0, d - performance.now()));
  }

  /** Connection lost: forget everything half done. The Mac releases its side by itself. */
  drop() {
    this.gestures.cancel(performance.now());
    this.#coast.stop(); this.#scrolling = false; this.#scrollDirty = false; this.#down.clear();
    this.pointer.hold(false); this.pointer.offer(false);
    clearTimeout(this.#timer);
  }

  // ---- buttons ----

  press(b, n, [x, y] = this.pointer.at) {
    this.modifiers.begin();
    this.#down.add(b);
    this.send({ t: 'down', b, x: fine(x), y: fine(y), n });
  }
  release(b, n, [x, y] = this.pointer.at) {
    if (!this.#down.delete(b)) return;
    this.send({ t: 'up', b, x: fine(x), y: fine(y), n });
    this.modifiers.end();
  }
  click(b, n, at = this.pointer.at) {
    this.press(b, n, at); this.release(b, n, at);
    this.ripples.at(...this.view.camera.toPhone(...at), b === 1 ? 'right' : 'left');
  }

  /** The display point under a place on the glass, or null beside the picture. */
  #hit(x, y) {
    const { w, h } = this.view.camera.disp, [mx, my] = this.view.camera.toMac(x, y), slack = 10 / this.view.camera.s;
    if (mx < -slack || my < -slack || mx > w + slack || my > h + slack) return null;
    return [clamp(mx, 0, w - 0.01), clamp(my, 0, h - 0.01)];
  }

  // ---- intentions ----

  on_click(a) {
    if (this.mode === 'pad') { if (a.slipped) this.pointer.backToMark(); return this.click(a.b, a.n); }
    const at = this.#hit(a.x, a.y);
    if (!at) return;
    this.pointer.moveTo(...at);
    this.click(a.b, a.n, at);
    this.view.follow(...at);
  }

  on_moving(a) {
    this.pointer.mark();
    this.pointer.comeIntoView();
    this.#speed.begin(a.x, a.y, a.t);
  }

  on_move(a) {
    const c = this.view.camera, g = gain(this.#speed.add(a.x, a.y, a.t), c.s, c.disp.w, c.port.w);
    this.pointer.moveBy(a.dx * g, a.dy * g);
    this.view.follow(...this.pointer.at);
  }

  on_moved({ t }) { this.#stroke = t; }

  on_offer(a) {
    if (this.mode === 'touch') { const at = this.#hit(a.x, a.y); if (at) this.pointer.moveTo(...at); }
    else this.pointer.comeIntoView();
    this.pointer.offer(true);
  }
  on_offerEnd() { this.pointer.offer(false); }

  on_grab(a) {
    if (this.mode === 'touch') { const at = this.#hit(a.x, a.y); if (!at) return; this.pointer.moveTo(...at); }
    this.#speed.begin(a.x, a.y, a.t);
    this.pointer.hold(true);
    this.press(0, 1);
  }
  on_drag(a) {
    if (!this.pointer.held) return;
    if (this.mode === 'touch') { this.pointer.moveTo(...this.view.camera.toMac(a.x, a.y)); this.view.follow(...this.pointer.at); }
    else this.on_move(a);
  }
  on_drop() { if (this.pointer.held) { this.pointer.hold(false); this.release(0, 1); } }

  on_scrollStart(a) {
    const at = this.mode === 'pad' ? this.pointer.at : this.#hit(a.x, a.y) ?? this.pointer.at;
    this.scrollBegin(at);
  }
  on_scroll(a) { const { s } = this.view.camera; this.scrollBy(a.dx / s, a.dy / s, a.t); }
  on_scrollEnd(a) {
    if (!this.#scrolling) return;
    // "lift" lets the Mac tell the finger from the coasting after it, as a trackpad does. With the speed the Mac runs on by itself,
    // evenly, whatever the line does. What is sent meanwhile is for a Mac that cannot do that.
    if (this.#coast.start(a.vx, a.vy, performance.now())) {
      const { s } = this.view.camera, { vx, vy, ms } = this.#coast.plan;
      this.#wheel('lift', { vx: exact(vx / s), vy: exact(vy / s), ms: Math.round(ms) });
    } else this.scrollEnd();
    wake();
  }

  on_pinchStart(a) { this.view.pinchStart(a.x, a.y, this.mode === 'pad' ? this.pointer.at : this.view.camera.centre()); }
  on_pinch(a) { this.view.pinch(a.x, a.y, a.k, a.dx, a.dy); }
  on_pinchEnd(a) { if (a.undo) this.view.pinchUndo(); else this.view.pinchEnd(this.mode === 'touch'); }

  on_keyboard() { this.onKeyboard(); }
  on_sys({ a }) { this.send({ t: 'sys', a }); }

  // ---- scrolling ----

  scrollBegin(at) {
    if (this.#scrolling) this.scrollEnd(this.#coast.active);
    this.#scrolling = true; this.#scrollAt = at.map(fine);
    this.modifiers.begin();
    this.#wheel('begin');
  }
  /** t: when the finger was there. */
  scrollBy(dx, dy, t = performance.now()) {
    if (!this.#scrolling) return;
    this.#fingerAt = t;
    this.#total.x += dx; this.#total.y += dy; this.#scrollDirty = true;
    wake();
    // At once, not with the next frame (see Pointer.moveTo). What one touch does in several calls is still one step.
    if (this.#scrollSoon) return;
    this.#scrollSoon = true;
    queueMicrotask(() => { this.#scrollSoon = false; const now = performance.now(); if (this.#scrollDirty && now - this.#scrollTold >= SOON_MS) this.#tellScroll(now); });
  }
  #tellScroll(now) {
    this.#scrollDirty = false; this.#scrollTold = now;
    this.sendLoose({ t: 'w', s: ++this.pointer.seq, at: Math.round(this.#fingerAt * 10) / 10, cx: fine(this.#total.x), cy: fine(this.#total.y) });
  }
  /** cut: a finger has stopped it while it was coasting. */
  scrollEnd(cut = false) {
    if (!this.#scrolling) return;
    this.#coast.stop(); this.#scrolling = false; this.#scrollDirty = false;
    this.#wheel('end', cut ? { cut } : {});
    this.modifiers.end();
  }
  #wheel(ph, more = {}) {
    // Steps and these messages go different ways and overtake each other. The number says what belongs to which scroll.
    this.send({ t: 'wheel', ph, s: ++this.pointer.seq, cx: fine(this.#total.x), cy: fine(this.#total.y), x: this.#scrollAt[0], y: this.#scrollAt[1], ...more });
  }
  /** Stops a coasting scroll; true if there was one. */
  halt() {
    if (!this.#coast.active) return false;
    this.scrollEnd(true);
    return true;
  }
  get coasting() { return this.#coast.active; }
  get scrolled() { return { ...this.#total }; }

  #frame(now) {
    if (this.#coast.active) {
      const { s } = this.view.camera, d = this.#coast.step(now);
      this.#total.x += d.dx / s; this.#total.y += d.dy / s; this.#scrollDirty = true; this.#fingerAt = now;
      if (!this.#coast.active) { this.scrollEnd(); return false; }
    }
    if (this.#scrollDirty) this.#tellScroll(now);
    return this.#coast.active;
  }
}

return { Input };
})();

// mouse.js
const $mouse_js = (() => {
// Mouse and trackpad of an iPad: the pointer is where the hand puts it, buttons and wheel are real.
const BUTTON = [0, 2, 1]; // browser order is left, middle, right
const REST_MS = 140;
const TWICE_MS = 420;
// The system tells a page neither that the fingers have left the trackpad nor how a scroll coasts after that: its steps just stop.
// So the page goes on by itself when they stop at speed. Fingers that come to rest get slower first.
const GLIDE = {
  recentMs: 90, lastMs: 45,  // the speed is that of the whole stroke's end or of its very last steps, whichever is less
  steps: 4, gapMs: 34,       // a trackpad tells many small steps, the notches of a wheel come one by one
  speed: 0.15,               // points per ms
  waitMs: [22, 40],          // so long after the last step it is clear that no other follows
  lateMs: 90,                // a step that comes after all so soon was only late: the fingers are still there
  moved: 6,                  // the pointer goes this far: somebody has touched the trackpad to stop it
};

class Mouse {
  #n = 0; #last = { t: -1e9, x: 0, y: 0, b: 0 };
  #timer = 0;
  #scrolling = false;
  #scale = 1;
  #pinching = false;
  #trail = [];         // the last steps of a scroll: {t, x, y}
  #silence = 0;
  #from = null;        // where the pointer was when it began to coast
  #left = null;        // {t, x, y}: the last step before it, and what had been scrolled by then
  #ahead = { x: 0, y: 0 }; // what coasting has done already of the steps that are still to come

  constructor(input) {
    const { stage, view, pointer, modifiers } = input;
    this.view = view; this.pointer = pointer; this.input = input; this.modifiers = modifiers;
    const mine = (fn) => (e) => { if (e.pointerType !== 'mouse' || !input.enabled) return; e.preventDefault(); modifiers.physical(e); fn(e); };
    stage.addEventListener('pointermove', mine((e) => this.#move(e)));
    stage.addEventListener('pointerdown', mine((e) => this.#press(e)));
    stage.addEventListener('pointerup', mine((e) => this.#lift(e)));
    stage.addEventListener('pointercancel', mine((e) => this.#lift(e)));
    stage.addEventListener('wheel', (e) => { e.preventDefault(); if (input.enabled) this.#wheel(e); }, { passive: false });
    // Safari reports a trackpad pinch only this way. Fingers on the glass send the same events and are handled elsewhere.
    document.addEventListener('gesturestart', (e) => { if (!input.gestures.busy && input.enabled) this.#pinchStart(e); });
    document.addEventListener('gesturechange', (e) => { if (this.#pinching) this.#pinchTo(e); });
    document.addEventListener('gestureend', () => { if (this.#pinching) { this.#pinching = false; view.pinchEnd(); } });
  }

  #to(e) { this.pointer.moveTo(...this.view.camera.toMac(e.clientX, e.clientY)); }

  #move(e) {
    if (this.#from) {
      if (!this.input.coasting) this.#from = null;
      else if (Math.hypot(e.clientX - this.#from.x, e.clientY - this.#from.y) > GLIDE.moved) { this.#from = null; this.input.halt(); }
    }
    this.#to(e);
    if (e.buttons) this.view.follow(...this.pointer.at);
  }

  #press(e) {
    clearTimeout(this.#silence);
    this.view.stage.setPointerCapture?.(e.pointerId);
    this.input.halt();
    this.#to(e);
    const b = BUTTON[e.button] ?? 0, l = this.#last;
    const again = b === l.b && e.timeStamp - l.t < TWICE_MS && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 6;
    this.#n = again ? this.#n % 3 + 1 : 1;
    this.#last = { t: e.timeStamp, x: e.clientX, y: e.clientY, b };
    if (b === 0) this.pointer.hold(true);
    this.input.press(b, this.#n);
  }

  #lift(e) {
    this.#to(e);
    const b = BUTTON[e.button] ?? 0;
    if (b === 0) this.pointer.hold(false);
    this.input.release(b, this.#n);
  }

  #wheel(e) {
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 400 : 1;
    if (e.ctrlKey && !e.metaKey) return this.#zoom(e, Math.exp(-e.deltaY * unit / 180));
    const { s } = this.view.camera, t = e.timeStamp || performance.now(), l = this.#left, ran = this.input.halt();
    this.#left = null;
    if (!this.#scrolling) {
      const { x, y } = this.input.scrolled;
      this.#ahead = ran && l && t - l.t < GLIDE.lateMs ? { x: x - l.x, y: y - l.y } : { x: 0, y: 0 };
      this.#scrolling = true; this.modifiers.physical(e); this.input.scrollBegin(this.pointer.at);
    }
    this.input.scrollBy(this.#undone('x', -e.deltaX * unit / s), this.#undone('y', -e.deltaY * unit / s), t);
    this.#rest(() => { this.#scrolling = false; this.input.scrollEnd(); });
    clearTimeout(this.#silence);
    if (this.#trail.length && t - this.#trail.at(-1).t > GLIDE.gapMs) this.#trail = [];
    this.#trail.push({ t, x: -e.deltaX * unit, y: -e.deltaY * unit });
    while (t - this.#trail[0].t > GLIDE.recentMs) this.#trail.shift();
    if (this.#trail.length < GLIDE.steps) return;
    const usual = (t - this.#trail[0].t) / (this.#trail.length - 1), [least, most] = GLIDE.waitMs, { clientX: x, clientY: y } = e;
    this.#silence = setTimeout(() => this.#glide({ x, y }), Math.min(most, Math.max(least, usual * 1.6 + 5)));
  }

  /** Of a step what has not been done yet. The page neither goes twice nor back. */
  #undone(k, d) {
    const a = this.#ahead[k];
    if (a * d <= 0) { if (d) this.#ahead[k] = 0; return d; }
    const done = Math.sign(d) * Math.min(Math.abs(d), Math.abs(a));
    this.#ahead[k] -= done;
    return d - done;
  }

  /** No more steps: on with the speed they had, unless they had become slow before. */
  #glide(from) {
    const all = this.#trail, end = all.at(-1).t;
    this.#trail = [];
    if (!this.#scrolling) return;
    const speed = (list) => {
      const span = list.at(-1).t - list[0].t, v = { x: 0, y: 0 };
      if (span > 0) for (const p of list.slice(1)) { v.x += p.x / span; v.y += p.y / span; }
      return v;
    };
    const size = (v) => Math.hypot(v.x, v.y), whole = speed(all), last = speed(all.filter((p, i) => end - p.t <= GLIDE.lastMs || i >= all.length - 3));
    const v = size(last) < size(whole) ? last : whole;
    if (size(v) < GLIDE.speed) return;                // it ends as before, when nothing has come for a while
    // Straight on, as with fingers on the glass.
    if (Math.abs(v.y) > 1.6 * Math.abs(v.x)) v.x = 0; else if (Math.abs(v.x) > 1.6 * Math.abs(v.y)) v.y = 0;
    clearTimeout(this.#timer); this.#scrolling = false; this.#from = from; this.#left = { t: end, ...this.input.scrolled };
    this.input.on_scrollEnd({ vx: v.x, vy: v.y });
  }

  #zoom(e, k) {
    if (!this.#pinching) { this.#pinching = true; this.view.pinchStart(e.clientX, e.clientY, this.pointer.at); }
    this.view.pinch(e.clientX, e.clientY, k, 0, 0);
    this.#rest(() => { this.#pinching = false; this.view.pinchEnd(); });
  }

  #rest(done) { clearTimeout(this.#timer); this.#timer = setTimeout(done, REST_MS); }

  #pinchStart(e) { this.#pinching = true; this.#scale = 1; this.view.pinchStart(e.clientX, e.clientY, this.pointer.at); }
  #pinchTo(e) { this.view.pinch(e.clientX, e.clientY, e.scale / this.#scale, 0, 0); this.#scale = e.scale; }
}

return { Mouse };
})();

// modifiers.js
const $modifiers_js = (() => {
// ⌃ ⌥ ⇧ ⌘ from the key bar (next key only, or locked) and from a hardware keyboard.
const ORDER = ['ctrl', 'alt', 'shift', 'meta'];
const KEY = { ctrl: 'ControlLeft', alt: 'AltLeft', shift: 'ShiftLeft', meta: 'MetaLeft' };
const TWICE_MS = 350;

class Modifiers {
  #state = { ctrl: 0, alt: 0, shift: 0, meta: 0 }; // 0 off, 1 next key only, 2 locked
  #tapped = { mod: '', t: 0 };
  #physical = new Set();
  #held = [];
  #depth = 0;

  constructor(send, changed) { this.send = send; this.changed = changed; }

  state(mod) { return this.#state[mod]; }
  get active() { return ORDER.filter((m) => this.#state[m] || this.#physical.has(m)); }
  /** Something besides shift: letters become shortcuts. */
  get command() { return this.active.some((m) => m !== 'shift'); }

  tap(mod, now = performance.now()) {
    const twice = this.#tapped.mod === mod && now - this.#tapped.t < TWICE_MS;
    this.#state[mod] = this.#state[mod] === 0 ? 1 : this.#state[mod] === 1 && twice ? 2 : 0;
    this.#tapped = { mod, t: now };
    this.changed();
  }

  /** A key went out: what was meant for one key is over. */
  used() {
    if (!ORDER.some((m) => this.#state[m] === 1)) return;
    for (const m of ORDER) if (this.#state[m] === 1) this.#state[m] = 0;
    this.changed();
  }

  /** ⌘ or ⌃ of a real keyboard is down, and when it was let go. */
  get chord() { return this.#physical.has('meta') || this.#physical.has('ctrl'); }
  letGoAt = -Infinity;
  /** Called when the last of ⌃ ⌥ ⌘ is let go on a real keyboard. */
  letGo = null;

  physical({ ctrlKey, altKey, shiftKey, metaKey }) {
    const was = this.command;
    if (this.chord && !metaKey && !ctrlKey) this.letGoAt = performance.now();
    this.#physical = new Set([ctrlKey && 'ctrl', altKey && 'alt', shiftKey && 'shift', metaKey && 'meta'].filter(Boolean));
    if (was && !this.command) this.letGo?.();
  }

  /** Around clicks and scrolls the keys are really held down on the Mac. */
  begin() {
    if (this.#depth++ > 0) return;
    for (const m of this.active) { this.#held.push(m); this.send({ t: 'key', code: KEY[m], down: true, mods: [...this.#held] }); }
  }
  end() {
    if (this.#depth === 0 || --this.#depth > 0) return;
    while (this.#held.length) { const m = this.#held.pop(); this.send({ t: 'key', code: KEY[m], down: false, mods: [...this.#held] }); }
    this.used();
  }

  clear() {
    this.#depth = 0; this.#held = []; this.#physical.clear();
    for (const m of ORDER) this.#state[m] = 0;
    this.changed();
  }
}

return { Modifiers };
})();

// dom.js
const $dom_js = (() => {
// Small helpers to build the interface without markup strings.
const SVG = 'http://www.w3.org/2000/svg';

function fill(el, props, kids) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'css') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string' && el.namespaceURI !== SVG) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

const h = (tag, props, ...kids) => fill(document.createElement(tag), props, kids);
const s = (tag, props, ...kids) => fill(document.createElementNS(SVG, tag), props, kids);

/** Text with line breaks where the strings have them. */
const lines = (text) => text.split('\n').flatMap((t, i) => (i ? [h('br'), t] : [t]));

const SLIP = 14;

/**
 * Makes an element act like a native key: it lights up at once and acts when the finger leaves it.
 * The event is taken away from the browser, so the keyboard stays open and nothing fires twice.
 * mode 'down' acts on contact; with repeat, holding repeats like a real key.
 */
function onTap(el, act, { mode = 'up', repeat = null, release = null } = {}) {
  let start = null, timer = 0;
  const stop = () => { clearTimeout(timer); el.classList.remove('lit'); if (start && release) release(); start = null; };
  const again = (ms) => { timer = setTimeout(() => { repeat(); again(75); }, ms); };
  el.addEventListener('touchstart', (e) => {
    if (el.disabled || start) return;
    const t = e.changedTouches[0];
    start = { x: t.clientX, y: t.clientY, id: t.identifier };
    el.classList.add('lit');
    if (mode === 'down') { e.preventDefault(); act(e); if (repeat) again(420); }
  }, { passive: false });
  el.addEventListener('touchmove', (e) => {
    if (!start || mode === 'down') return;
    const t = Array.from(e.changedTouches).find((x) => x.identifier === start.id);
    if (t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > SLIP) stop();
  }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (!start) return;
    if (e.cancelable) e.preventDefault();
    stop();
    if (mode === 'up') act(e);
  }, { passive: false });
  el.addEventListener('touchcancel', stop);
  // Mouse, hardware keyboard and VoiceOver.
  el.addEventListener('mousedown', (e) => e.preventDefault());
  el.addEventListener('click', (e) => { act(e); if (mode === 'down') release?.(); });
  return el;
}

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Says something to VoiceOver. */
let voice = null;
function say(text) {
  voice ??= document.body.appendChild(h('div', { class: 'voice', role: 'status', 'aria-live': 'polite' }));
  voice.textContent = '';
  setTimeout(() => { voice.textContent = text; }, 60);
}

return { h, s, lines, onTap, calm, say };
})();

// problem.js
const $problem_js = (() => {
/** Why a pairing came to nothing: away, offline, clock, busy, danger, denied or late. text is what the Mac says about it, when it says anything. */
class Problem extends Error { constructor(kind, text = '') { super(kind); this.kind = kind; this.text = text; } }

/** This page lies at a public address, not on the Mac. dev/public.mjs writes that into it. */
const FAR = globalThis.document?.documentElement?.hasAttribute('data-far') ?? false;

return { Problem, FAR };
})();

// words.js
const $words_js = (() => {
// The texts speak of the phone. On an iPad the same sentences say iPad.

/** An iPad calls itself a Mac, but a Mac has no touch screen. */
const isPad = (ua, touchPoints = 0) => /iPad/.test(ua) || /Macintosh/.test(ua) && touchPoints > 1;

/** Chinese puts a space between its own characters and foreign words. */
const padText = (text) => text
  .replace(/(\p{Script=Han}?)手机(?=(\p{Script=Han}?))/gu, (_, before, after) => `${before}${before && ' '}iPad${after && ' '}`)
  .replace(/iPhone( 自带|设置)/g, 'iPad$1')
  .replace(/iOS版本/g, 'iPadOS版本');

function every(value, change) {
  if (typeof value === 'string') return change(value);
  if (typeof value === 'function') return (...a) => every(value(...a), change);
  if (Array.isArray(value)) return value.map((v) => every(v, change));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, every(v, change)]));
  return value;
}

const forThisDevice = (texts, nav = globalThis.navigator) => (isPad(nav?.userAgent ?? '', nav?.maxTouchPoints) ? every(texts, padText) : texts);

return { isPad, padText, forThisDevice };
})();

// strings.js
const $strings_js = (() => {
// Every word a person can read. Plain Chinese, no jargon.
const { FAR } = $problem_js;
const { forThisDevice } = $words_js;

const HOME = {
  app: '我的电脑',

  seeking: '正在找你的电脑',
  joining: '正在建立直连',
  seekingLong: '还在找，电脑可能刚睡醒',
  joiningLong: '这个网络不太好穿过，再等几秒',
  ready: '好了',
  starting: '正在打开',
  saving: '正在存到手机',
  lost: '连接断了，正在接回来',
  resuming: '正在接回来',
  tapToGo: '点一下继续',
  tapToGoWhy: '手机开着低电量模式，要点一下画面才会动',

  trouble: {
    absent: {
      title: '没找到你的电脑',
      text: '它可能睡着了、关机了，或者没连上网。',
      tips: ['确认电脑开着、插着电源', '确认电脑连着网', '看看电脑菜单栏里有没有“随身电脑”'],
    },
    offline: {
      title: '手机没有网络',
      text: '连上 Wi‑Fi 或打开移动数据，\n就会自动接上。',
      tips: ['如果手机开着 VPN，先关掉再试'],
    },
    unasked: {
      title: '问不到你的电脑在哪',
      text: '手机有网，但找电脑用的服务器连不上。\n多半是这个网络拦住了，换一个试试。',
      tips: ['Wi‑Fi 和移动数据，换另一个试试', '如果手机开着 VPN，先关掉再试', '在家连着自己的 Wi‑Fi 时不受影响'],
    },
    blocked: {
      title: '找到电脑了，但连不过去',
      text: '你现在用的网络不让两台设备直接相连。\n换一个网络通常就好了。',
      tips: ['Wi‑Fi 和移动数据，换另一个试试', '移动数据：开一下飞行模式再关掉', '如果手机开着 VPN，先关掉再试'],
    },
    strict: {
      title: '找到电脑了，还在接着连',
      text: '你现在用的网络不太容易直接连到电脑，\n手机会自己接着试，有时要多试几次。',
      tips: ['换个网络会容易很多：Wi‑Fi 或移动数据', '移动数据：开一下飞行模式再关掉', '如果手机开着 VPN，先关掉再试'],
    },
    sealed: {
      title: '找到电脑了，但网络不放行',
      text: '它只让手机上网页，不让直接连电脑。\n要换一个网络才行。',
      tips: ['Wi‑Fi 和移动数据，换另一个试试', '公司、学校、酒店的 Wi‑Fi 常常这样', '如果手机开着 VPN，先关掉再试'],
    },
    paused: {
      title: '电脑上按了暂停',
      text: '在电脑菜单栏的“随身电脑”里恢复，\n就会自动接上。',
      tips: [],
    },
    refused: {
      title: '电脑没有接受连接',
      text: '看看电脑上有没有提示，\n过一会儿会自动再试。',
      tips: [],
    },
    clock: {
      title: '手机和电脑的时间不一样',
      text: '两边时间差太多，\n为了安全不能连接。',
      tips: ['手机：设置 → 通用 → 日期与时间，打开“自动设置”'],
    },
  },
  stillTrying: '好了会自动连上，不用一直点。',
  retry: '再试一次',

  replaced: { title: '另一台设备正在用', text: '同一时间只能有一台设备连着电脑。', button: '改用这台' },
  stopped: { title: '已断开', text: '', button: '重新连接' },
  sentAway: { title: '电脑上断开了连接', text: '还想用的话，随时可以再连。', button: '重新连接' },
  stranger: { title: '需要重新配对', text: '电脑已经不认识这台手机了。\n连上家里的 Wi‑Fi，重新配对一次就好。', button: '重新配对' },

  unread: {
    title: '没读到配对记录', text: '它多半还好好地存在手机里，\n只是这一次没有读出来。',
    tips: ['还是不行的话，把“我的电脑”从后台划掉，再从主屏幕打开'], button: '再读一次', anew: '我在家，重新配对',
  },
  unsaved: {
    title: '配对成功了，但没存下来', text: '不存下来的话，\n下次打开又要重新配对。',
    tips: ['手机空间满了的话，先删掉一些东西'], button: '再存一次',
  },

  noPicture: {
    title: '连上了，但还没有画面', text: '电脑上可能有个窗口在等人点“Allow”，\n点了以后画面就会出现。',
    tips: ['不在电脑旁边的话，请家里人去看一眼'], button: '重新连接', note: '电脑会自己一直试，画面一来就显示。',
  },
  permScreen: { title: '还差一步：让手机看到屏幕', text: '到电脑上打开“随身电脑”，\n按第 1 步的提示允许。', wait: '允许后画面会自动出现' },
  permInput: '还不能控制鼠标和键盘。到电脑上打开“随身电脑”，按第 1 步的提示允许。',
  locked: '电脑锁屏了，点密码框，输入电脑的开机密码',

  pair: {
    hello: '和你的电脑配对',
    helloText: '只要做这一次。\n手机和电脑要连着同一个 Wi‑Fi。',
    busy: '正在联系电脑',
    code: '在电脑上输入这 6 位数字',
    codeText: '电脑上会弹出一个窗口，填进去就好。\n只要做这一次，以后点图标就能连。',
    waiting: '等你在电脑上输入',
    where: '没看到窗口？点电脑屏幕最上面的“随身电脑”图标，\n再点“设置…”或“继续设置…”。',
    done: '配对好了',
    denied: '电脑没有接受配对',
    deniedText: '再来一次，会有一组新的数字。',
    away: '找不到电脑',
    awayText: '配对要在家里做：\n手机和电脑连着同一个 Wi‑Fi，\n电脑上开着“随身电脑”。',
    danger: '这次配对不安全，已经停下',
    dangerText: '有东西插在手机和电脑中间。\n换个可靠的 Wi‑Fi 再试。',
    notNow: '现在还不能配对',
    late: '等太久了',
    lateText: '这组数字已经过期了，\n再来一次会有新的。',
    again: '再试一次',
  },

  menu: {
    open: '打开菜单', close: '关闭',
    keyboard: '键盘', switch: '切换', desktop: '桌面', shot: '截屏', menu: '菜单', apps: '切换软件', keys: '快捷键', clip: '剪贴板', sound: '声音',
    toDesktop: '返回电脑桌面', takeShot: '给电脑截屏', shotTaken: '截屏存到电脑桌面了',
    soundOn: '声音已打开', soundOff: '声音已关闭',
    fingers: '手指', pad: '触控板', touch: '直接点',
    padHint: '手指滑动来移动指针', touchHint: '点哪里就是哪里',
    quality: '画质', auto: '自动', sharp: '清晰', smooth: '流畅', save: '省流量', fast: '120 帧', best: '最高',
    fastHint: '滑动更顺，字会稍微软一点',
    bestHint: '最清晰，每秒 120 帧，更费流量和电',
    // Safari's own name for the switch is English in every language.
    fastBlocked: '这台设备的网页现在每秒只画 60 次。要到 120：打开“设置”→“App”→“Safari 浏览器”→“高级”→“功能标志”，关掉“Prefer Page Rendering Updates near 60fps”，再把这里关掉重开。只有带 120 屏幕的型号才行。',
    display: '显示器', main: '主屏', other: '副屏',
    guide: '手势说明', disconnect: '断开', back: '返回',
    lan: '同一个网络', direct: '直接相连',
    ms: '毫秒', delay: '延迟', storing: '正在存到手机，存好后出门也能打开',
  },

  keys: {
    missionControl: '调度中心', appWindows: '应用窗口', showDesktop: '显示桌面', launchpad: '所有应用', spotlight: '聚焦搜索',
    nextApp: '下一个应用', prevApp: '上一个应用', lock: '锁定屏幕',
    copy: '复制', paste: '粘贴', cut: '剪切', undo: '撤销', redo: '重做', selectAll: '全选', save: '保存', find: '查找',
    close: '关闭窗口', newTab: '新标签页', screenshot: '截一部分', switchApp: '切换应用',
    system: '电脑', edit: '编辑',
  },

  apps: { inUse: '正在用', left: '上一屏', right: '下一屏', all: '所有窗口', missed: '没切过去，再点一下' },

  bar: {
    meta: 'Command 键', alt: 'Option 键', ctrl: 'Control 键', shift: 'Shift 键', once: '对下一个键有效', locked: '已锁定',
    esc: 'Esc 键', tab: 'Tab 键', left: '左箭头键', right: '右箭头键', up: '上箭头键', down: '下箭头键', hide: '收起键盘', more: '更多按键', fewer: '收起按键',
    field: '在电脑上打字',
  },

  clip: {
    title: '剪贴板',
    give: '手机 → 电脑', giveText: '把手机上复制的内容放到电脑',
    take: '电脑 → 手机', takeText: '把电脑上复制的内容拿到手机',
    given: '已放到电脑，按 ⌘V 粘贴', giveAndPaste: '放过去并粘贴',
    taken: '已拿到手机，可以粘贴了', cut: '内容太长，只拿到前面一部分',
    empty: '电脑的剪贴板是空的', emptyHere: '手机上没有复制文字',
    refused: '没有读到。弹出“粘贴”时点一下它', failed: '没有拿到，再试一次', copy: '拷贝', long: '内容太长，放不过去',
  },

  stored: '已经存到手机里，出门也能打开了',
  // Where the row of programs is.
  howToSwitch: { bottom: '点底下的图标就能换软件，左右滑也行', left: '点左边的图标就能换软件，上下滑也行', right: '点右边的图标就能换软件，上下滑也行' },
  ownKeys: '键盘快捷键：Option+D 回桌面，Option+Tab 换软件，Option+A 看所有窗口，Option+S 截屏',
  noBest: '这台设备放不了“最高”，先换成“120 帧”。',
  slow: '延迟有点高。如果手机开着 VPN，关掉会快很多。',
  halved: '这台设备多半开着低电量模式，画面少了一半。\n在“设置”→“电池”里关掉，会更跟手。',
  soundBlocked: '点一下打开声音',

  guide: {
    title: '一看就会', next: '下一步', start: '开始用', skip: '跳过', progress: (i, n) => `第 ${i} 张，共 ${n} 张`,
    row: (at) => `${{ bottom: '底下', left: '左边', right: '右边' }[at]}这一排，是电脑上开着的软件。\n点一下就换过去，${at === 'bottom' ? '左右' : '上下'}滑换到旁边那个。`,
    pad: [
      { art: 'move', title: '整块屏幕就是触控板', text: '一根手指滑动，指针跟着走。\n滑得慢走得准，滑得快走得远。' },
      { art: 'tap', title: '轻点就是点击', text: '点两下是双击。\n两根手指点一下是右键。' },
      { art: 'scroll', title: '两根手指滚动和放大', text: '一起滑动来滚动，\n张开捏合来放大缩小。' },
      { art: 'drag', title: '拖动和打字', text: '点一下，再按住滑动，就能拖东西。\n三根手指点一下打开键盘。' },
      { art: 'change', title: '切换软件' },
    ],
    touch: [
      { art: 'point', title: '点哪里就是哪里', text: '手指点到的地方，就是点击的地方。\n点两下是双击。' },
      { art: 'hold', title: '长按是右键', text: '按住不动半秒，\n就会弹出右键菜单。' },
      { art: 'swipe', title: '滑动和放大', text: '一根手指滑动来滚动，\n两根手指张开来放大，一起滑来挪动画面。' },
      { art: 'dragTouch', title: '拖动和打字', text: '点一下，再按住滑动，就能拖东西。\n三根手指点一下打开键盘。' },
      { art: 'changeTouch', title: '切换软件' },
    ],
  },

  install: {
    title: '从主屏幕打开再用', text: '这样才是全屏，也才能在外面用。\n主屏幕上还没有它的话，这样放上去：',
    // Each step with the icon to look for.
    steps: [
      ['pageMenu', '点网址左边的这个图标'],
      ['share', '点“共享”(Share)，再点“查看更多”(View More)'],
      ['plusBox', '点“添加到主屏幕”(Add to Home Screen)，再点“添加”(Add)'],
      ['phone', '以后都从主屏幕打开“我的电脑”'],
    ],
    stepsPad: [
      ['share', '点右上角的“共享”(Share)'],
      ['plusBox', '点“添加到主屏幕”(Add to Home Screen)，没看到就先点“查看更多”(View More)'],
      ['check', '点“添加”(Add)'],
      ['phone', '以后都从主屏幕打开“我的电脑”'],
    ],
    here: '先在这里用',
    warning: '打开时出现“此连接非私人连接”的话，不要继续。先看看证书的信任开关开了没有，连的是不是自己家的 Wi‑Fi。',
  },

  padHint: '在这里滑动手指',
};

// What is different at the public address: pairing works in any network, and there is no certificate.
const AWAY = {
  noCode: {
    title: '先扫电脑上的码', text: '在电脑上点菜单栏里的“随身电脑”，\n选“再配对一台手机…”，\n用手机的相机扫那个码。',
    tips: ['主屏幕上已经有“我的电脑”的话，先删掉它，扫码以后再放一次'],
  },
  stranger: { ...HOME.stranger, text: '电脑已经不认识这台手机了。\n在电脑上打开一个新的码，重新扫一次。' },
  unread: { ...HOME.unread, anew: '重新配对' },
  pair: {
    ...HOME.pair,
    helloText: '只要做这一次，用什么网络都行。',
    where: '人不在电脑旁边？用另一台配对过的设备连上电脑，\n在“随身电脑”的窗口里输入。',
    awayText: '电脑没有回答。这个码可能已经过期了，\n在电脑上打开一个新的，再扫一次。\n也看看电脑有没有开着、连着网。',
    offline: '手机现在上不了网', offlineText: '连上 Wi‑Fi 或打开移动数据，再试一次。',
    clock: '手机和电脑的时间不一样', clockText: '到手机的“设置” → “通用” → “日期与时间”，\n打开“自动设置”，再试一次。',
    dangerText: '有东西插在手机和电脑中间。\n在电脑上打开一个新的码，再扫一次。',
  },
  install: {
    ...HOME.install,
    title: '先放到主屏幕，再配对', text: '这样才是全屏，也不会丢掉配对。\n这样放上去：',
    steps: [...HOME.install.steps.slice(0, -1), ['phone', '从主屏幕打开“我的电脑”，照着提示配对']],
    stepsPad: [...HOME.install.stepsPad.slice(0, -1), ['phone', '从主屏幕打开“我的电脑”，照着提示配对']],
    warning: '这个码一小时内有效，只能配对一台。',
  },
};

const S = forThisDevice(FAR ? { ...HOME, ...AWAY } : HOME);

return { S };
})();

// typing.js
const $typing_js = (() => {
// Pure text maths: what changed in the hidden field, and which key makes which character.

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null;

/** What a person sees as single characters: one press of delete removes one of these. */
function characters(s) {
  if (/^[\x20-\x7e\u3000-\u303f\u4e00-\u9fff\uff00-\uffef\n]*$/.test(s)) return Array.from(s);
  return segmenter ? Array.from(segmenter.segment(s), (x) => x.segment) : Array.from(s);
}

/**
 * The edit that turns `before` into `after`, as seen from the caret.
 * left: characters to step back first, del: to delete, ins: text to type, right: to step forward again.
 */
function edit(before, after, caret = before.length) {
  if (before === after) return { left: 0, del: 0, ins: '', right: 0 };
  const a = characters(before), b = characters(after);
  const at = characters(before.slice(0, caret)).length;
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  // In runs of equal characters the place is ambiguous; an edit at the caret is what the keyboard meant.
  while (head > 0 && a.length - tail > at && a[head - 1] === a[a.length - tail - 1] && a.length - tail > head - 1
    && b[head - 1] === b[b.length - tail - 1]) { head--; tail++; }
  const from = head, to = a.length - tail;
  const back = Math.max(0, at - to);
  // Close to the caret, retyping the few characters in between is sturdier than walking there with arrow keys.
  if (back > 0 && back <= 60) return { left: 0, del: at - from, ins: b.slice(head, b.length - (a.length - at)).join(''), right: 0 };
  return { left: back, del: to - from, ins: b.slice(head, b.length - tail).join(''), right: back };
}

const bare = (s) => s.replace(/[\p{P}\p{Z}\s]/gu, '').toLowerCase();

/**
 * Is `ins`, put behind `said` in one go, the same words once more? Dictation does that when it cannot find what it has
 * written before and wants to correct. Gives how many characters of `said` it stands for, 0 if it is something new.
 */
function saidAgain(said, ins) {
  const b = Array.from(bare(ins));
  if (b.length < 5) return 0;
  // The end of what was said with as many signs as the new text has, give or take what a correction changes.
  const s = characters(said);
  let best = 0, bestAt = 0, signs = 0;
  const room = Math.ceil(b.length * 0.2);
  for (let i = s.length - 1; i >= 0 && signs <= b.length + room; i--) {
    const n = Array.from(bare(s[i])).length;
    if (!n) continue;
    signs += n;
    if (signs < b.length - room) continue;
    const alike = common(Array.from(bare(s.slice(i).join(''))), b) / Math.max(signs, b.length);
    if (alike > best) { best = alike; bestAt = i; }
  }
  return best === 1 || best >= 0.8 && b.length >= 8 ? s.length - bestAt : 0;
}

/** Length of the longest common subsequence. */
function common(a, b) {
  if (a.length > 600) return a.join('') === b.join('') ? a.length : 0;
  let row = new Uint16Array(b.length + 1);
  for (const x of a) {
    const next = new Uint16Array(b.length + 1);
    for (let j = 0; j < b.length; j++) next[j + 1] = x === b[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]);
    row = next;
  }
  return row[b.length];
}

const CODE = {};
for (const c of 'abcdefghijklmnopqrstuvwxyz') CODE[c] = [`Key${c.toUpperCase()}`, false];
for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') CODE[c] = [`Key${c}`, true];
for (const c of '0123456789') CODE[c] = [`Digit${c}`, false];
Array.from(')!@#$%^&*(').forEach((c, i) => { CODE[c] = [`Digit${i}`, true]; });
for (const [plain, shifted, code] of [
  ['-', '_', 'Minus'], ['=', '+', 'Equal'], ['[', '{', 'BracketLeft'], [']', '}', 'BracketRight'], ['\\', '|', 'Backslash'],
  [';', ':', 'Semicolon'], ["'", '"', 'Quote'], [',', '<', 'Comma'], ['.', '>', 'Period'], ['/', '?', 'Slash'], ['`', '~', 'Backquote'],
]) { CODE[plain] = [code, false]; CODE[shifted] = [code, true]; }
CODE[' '] = ['Space', false]; CODE['\n'] = ['Enter', false]; CODE['\t'] = ['Tab', false];
// A Chinese keyboard gives these where the English one has the plain sign.
for (const [wide, plain] of Object.entries({
  '，': ',', '。': '.', '、': '\\', '；': ';', '：': ':', '？': '?', '！': '!', '（': '(', '）': ')', '【': '[', '】': ']',
  '《': '<', '》': '>', '“': '"', '”': '"', '‘': "'", '’': "'", '—': '-', '…': '.', '·': '`', '￥': '$', '¥': '$', '～': '~',
})) CODE[wide] = CODE[plain];

/** Key for a character on a US keyboard: {code, shift} or null when no key makes it. */
function keyFor(ch) {
  const k = CODE[ch];
  return k ? { code: k[0], shift: k[1] } : null;
}

/** Splits typed text into runs of text and presses of return, which many apps treat as "send". */
function typed(text) {
  const out = [];
  for (const part of text.replace(/\r\n?/g, '\n').split(/(\n)/)) {
    if (part === '\n') out.push({ key: 'Enter' });
    else if (part) out.push({ text: part });
  }
  return out;
}

/** Pieces of at most `max` UTF-16 units that never cut a character in two. */
function pieces(text, max) {
  if (text.length <= max) return [text];
  const out = [];
  let cur = '';
  for (const c of characters(text)) {
    if (cur && cur.length + c.length > max) { out.push(cur); cur = ''; }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

return { characters, edit, saidAgain, keyFor, typed, pieces };
})();

// keyboard.js
const $keyboard_js = (() => {
// The phone's own keyboard in any language. A hidden field takes what is typed, dictated or pasted, and what it
// changed goes to the Mac. The field always holds some text, so that backspace has something to delete.
const { h } = $dom_js;
const { S } = $strings_js;
const { edit, keyFor, typed, pieces, characters, saidAgain } = $typing_js;

const LEAD = `${'x '.repeat(200)}\n`; // enough for the longest press of backspace
const LOW = 30;
const IDLE_MS = 1500;
const STAY_MS = 700;                  // iOS selects first and then replaces: the caret is left alone for so long
const AGAIN_MS = 12_000;              // dictation may still correct itself
const TRAIL_MS = 4000;                // so long after a shortcut its letter may still trail in
const HELD_MS = 400;                  // a finger may still be on the letter so long after it has left ⌘
const ECHO_MS = 150;                  // nobody presses the same letter again so soon
const WATCH_MS = 3000;
const PATIENCE_MS = 2500;             // the system may keep the end of ⌘ to itself, as after ⌘Space
const LONG = 1600;                    // characters kept, for corrections while dictating
const SPECIAL = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Tab', 'Home', 'End', 'PageUp', 'PageDown', 'Delete',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12']);

/** Our own shortcuts: ⌥ and a key. iPadOS keeps ⌘H, ⌘Tab and the like for itself. */
const OWN = { KeyD: 'showDesktop', Tab: 'nextApp', KeyA: 'missionControl', KeyS: 'shot' };

class Keyboard {
  isOpen = false;
  #fields;
  #now = 0;           // which of the two fields is in use
  #value = LEAD;      // what the Mac has been told about
  #composing = false;
  #kind = '';
  #idle = 0;
  #swapping = false;
  #real = false;      // the field is being opened by a real key
  #unwanted = false;  // the word iOS has begun was a shortcut
  #down = new Set();  // hardware keys
  #struck = new Map(); // code: {at, up, left}, the shortcuts of a real keyboard. Their letters must not be written as well.
  #barred = null;     // the one of them whose letter iOS has begun a word with
  #owed = 0;
  #resting = false;   // open, but out of the field as long as ⌘ is on
  #patience = 0;
  #word = '';         // what the input method shows as unfinished
  #ghost = false;     // it finishes a word that was a shortcut
  #staying = 0;
  #said = { text: '', at: -Infinity }; // the last words that went to the Mac, also when the field has been emptied since
  #committed = false; // the change comes from an input method and not from dictation
  /** A real keyboard is there: the field stays ready, or the first letter would come before the input method. */
  real = false;
  /** Out of the field as soon as ⌘ or ⌥ goes down. Off only in tests of what happens if a letter is quicker than that. */
  early = true;

  /** on: {send(m), paste(text), opened(real), closed(), preview(text), zoom(k), own(what), real(is), keysUp(), free()}; `real`: by a key of a real keyboard. */
  constructor(root, modifiers, on) {
    this.modifiers = modifiers;
    this.on = { ...on, send: (m) => { this.#saw(`>${m.t}${m.t === 'text' ? this.#alike(m.s) : m.t === 'bksp' ? m.n : m.down === false ? '-up' : ''}`); return on.send(m); } };
    this.#fields = [0, 1].map((i) => {
      const f = h('textarea', {
        class: 'typing-field', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', writingsuggestions: 'false',
        enterkeyhint: 'enter', ...(i ? { inputmode: 'email' } : {}), 'aria-label': S.bar.field, tabindex: '-1', rows: '1',
      });
      f.value = LEAD;
      f.addEventListener('compositionstart', () => this.#saw('cs'));
      f.addEventListener('compositionupdate', (e) => this.#saw(`cu${this.#alike(e.data)}`));
      f.addEventListener('compositionend', (e) => this.#saw(`ce${this.#alike(e.data)}`));
      f.addEventListener('input', (e) => this.#saw(`in:${e.inputType || '?'}${this.#alike(e.data)}${this.#is(i) ? '' : '!'}`));
      f.addEventListener('focus', () => this.#saw(`focus${i}`));
      f.addEventListener('blur', () => this.#saw(`blur${i}`));
      f.addEventListener('beforeinput', (e) => { if (this.#is(i)) this.#kind = e.inputType; });
      f.addEventListener('input', (e) => { if (this.#is(i)) this.#input(e); });
      f.addEventListener('compositionstart', () => { if (this.#is(i)) { this.#composing = true; this.#word = ''; } });
      f.addEventListener('compositionupdate', (e) => { if (this.#is(i)) this.#compose(e.data ?? ''); });
      f.addEventListener('compositionend', (e) => {
        if (!this.#is(i)) return;
        this.#word = '';
        if (this.#ghost) { this.#ghost = this.#composing = false; return this.#seed(); }
        if (this.#unwanted) return this.#abandon();
        this.#composing = false; this.on.preview('', this.enabled && !this.modifiers.active.length ? e.data ?? '' : '');
        this.#committed = true; this.#changed('insertText'); this.#committed = false;
      });
      f.addEventListener('focus', () => { if (this.#is(i)) this.#opened(); });
      f.addEventListener('blur', () => { if (this.#is(i) && !this.#swapping) this.#closed(); });
      root.append(f);
      return f;
    });
    document.addEventListener('selectionchange', () => this.#stay());
    document.addEventListener('keydown', (e) => this.#keydown(e));
    document.addEventListener('keyup', (e) => this.#keyup(e));
    addEventListener('blur', () => { this.modifiers.physical({}); this.#down.clear(); });
    modifiers.letGo = () => { if (this.#resting && document.hasFocus()) this.#wake(); };
  }

  #is(i) { return i === this.#now; }

  // ---- what happened after a shortcut ----

  /**
   * iPads differ in what they make of the letter of a shortcut, and only the real one can tell. For a moment after ⌘ and a letter the order of
   * events is noted for the log of the Mac: which kind, and whether it was this letter. What else is typed is told by its length only.
   */
  #watch = null;
  #watchFrom(e) {
    if (this.#watch || !/^Key[A-Z]$/.test(e.code)) return;
    this.#watch = { letter: e.code.slice(3).toLowerCase(), t: performance.now(), list: [] };
    setTimeout(() => { const w = this.#watch; this.#watch = null; this.on.watched?.(`${w.letter}${this.real ? ' real' : ''}: ${w.list.join(' ')}`.slice(0, 700)); }, WATCH_MS);
  }
  #saw(what) { const w = this.#watch; if (w) w.list.push(`${Math.round(performance.now() - w.t)} ${what}`); }
  #alike(s) { const w = this.#watch; return !w ? '' : typeof s !== 'string' ? '(-)' : s.toLowerCase() === w.letter ? '(same)' : `(${s.length})`; }
  #sawKey(what, e) {
    const w = this.#watch;
    if (w) this.#saw(`${what}${/^(Meta|Control|Alt|Shift)/.test(e.code) ? `:${e.code}` : e.code === `Key${w.letter.toUpperCase()}` ? '(same)' : e.code ? '(other)' : '(none)'}${e.metaKey ? '+m' : ''}${e.ctrlKey ? '+c' : ''}${e.repeat ? '+r' : ''}/${e.keyCode === 229 ? 'im' : e.keyCode ? 'k' : 0}${e.isComposing ? '+ic' : ''}`);
  }
  get field() { return this.#fields[this.#now]; }

  // ---- open and close ----

  /** Has to be called inside a touch or key handler, or iOS does not show the keyboard. */
  open() {
    this.#seed();
    this.field.focus({ preventScroll: true });
    this.#end();
  }
  close() { if (this.#resting) { this.#resting = false; this.#closed(); } else this.field.blur(); }
  toggle() {
    if (!this.isOpen) return this.open();
    // Ready for a real keyboard, and now somebody wants the one on the glass.
    const again = this.real && !this.on.keysUp();
    this.hold(false); this.close();
    if (again) this.open();
  }

  /** A real keyboard is there, or is no more. */
  hold(real) { if (this.real !== real) { this.real = real; this.on.real(real); } }

  /** Ready before the first key. Without a real keyboard this would bring up the one on the glass. */
  ready() {
    if (this.#resting && !this.modifiers.command) return this.#wake();
    if (!this.real || !this.enabled || this.isOpen || !document.hasFocus() || !this.on.free()) return;
    this.#real = true; this.open(); this.#real = false;
  }

  /**
   * ⌘, ⌃ or ⌥ on the glass has gone on or off. With it a letter is a key and no word, and it must not get to an input method: what
   * iOS has once begun it does not forget, but puts it before the next word or writes it half a second later, in whatever field.
   * Without a field the letters of a real keyboard come as keys. The keys on the glass need one: it asks for Latin ones.
   */
  shift() {
    const on = this.modifiers.command, real = this.real && !this.on.keysUp();
    if (on && (!this.isOpen || this.#composing || this.#resting)) return;
    if (on && real) {
      this.#resting = this.#swapping = true;
      this.#seed(); this.field.blur();
      this.#swapping = false;
    } else if (this.#resting) this.#wake();
    else if (!real && !this.#composing && this.#now !== +on) this.#swap(+on);
  }
  /**
   * ⌘ or ⌥ of a real keyboard: the letter that follows must not get to the input method either. Taking it away again afterwards
   * shows: the list of candidates opens, in the corner first, and then where it belongs. Not with ⌃, for ⌃Space changes the
   * iPad's own keyboard, and not in the middle of a word.
   */
  #leave() {
    if (!this.early || !this.real || !this.isOpen || this.#composing || this.#resting || this.on.keysUp()) return;
    this.#resting = this.#swapping = true;
    this.#seed(); this.field.blur();
    this.#swapping = false;
    this.#patience = setTimeout(() => { if (this.#resting) this.#wake(); }, PATIENCE_MS);
  }
  #wake() {
    clearTimeout(this.#patience);
    this.#resting = false;
    if (this.isOpen && (!document.activeElement || document.activeElement === document.body)) { this.field.focus({ preventScroll: true }); this.#end(); }
  }
  /** Goes on in the other field, without anybody noticing. */
  #swap(to) {
    const old = this.field, open = document.activeElement === old;
    this.#swapping = true;
    this.#now = to;
    this.#seed();
    if (open) { this.field.focus({ preventScroll: true }); this.#end(); }
    old.value = LEAD;
    this.#swapping = false;
  }

  #opened() {
    if (this.isOpen) return;
    this.isOpen = true; this.on.opened(this.#real);
    if (this.modifiers.command && !this.modifiers.chord) this.shift();
  }
  #closed() {
    clearTimeout(this.#patience);
    this.#resting = this.#ghost = false; this.#word = '';
    if (this.on.keysUp()) this.hold(false); // somebody has folded away the keys on the glass, and they stay away
    this.#composing = this.#unwanted = false; this.on.preview('');
    this.#seed();
    if (this.isOpen) { this.isOpen = false; this.on.closed(); }
    // A click on something else takes the field away.
    if (this.real) setTimeout(() => this.ready(), 30);
  }

  /** The candidate window of a hardware keyboard opens beside the field, so it has to be where the Mac writes. */
  moveTo(x, y) { for (const f of this.#fields) f.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`; }

  /** The Mac's caret went somewhere else: what the field holds has no meaning there. */
  forget() { if (!this.#composing) this.#seed(); }

  #seed() {
    clearTimeout(this.#idle); clearTimeout(this.#staying);
    if (this.field.value !== LEAD) this.field.value = LEAD;
    this.#value = LEAD;
    this.#end();
  }
  #end() { const f = this.field; if (document.activeElement === f) f.setSelectionRange(f.value.length, f.value.length); }

  /**
   * Dragging on the space bar moves the caret in the field, which nobody sees: back to the end. But not at once. iOS corrects
   * dictated words by selecting them and then writing over them; with the caret back in between they would be there twice.
   */
  #stay() {
    clearTimeout(this.#staying);
    if (this.#composing || document.activeElement !== this.field) return;
    this.#staying = setTimeout(() => this.#stayNow(), STAY_MS);
  }
  #stayNow() {
    const f = this.field;
    if (this.#composing || document.activeElement !== f || f.value !== this.#value) return;
    if (f.selectionStart !== f.value.length || f.selectionEnd !== f.value.length) this.#end();
  }

  // ---- what changed ----

  #input(e) {
    if (this.#ghost && this.#composing) return;
    if (this.#unwanted) return this.#abandon();
    const kind = e.inputType || this.#kind;
    if (e.isComposing && this.#composing) return;
    this.#changed(kind);
  }

  #changed(kind) {
    const before = this.#value, after = this.field.value;
    if (after === before) return;
    if (/^history/.test(kind)) return this.#seed(); // the phone's own undo is none for the Mac, which has one in the menu
    this.#value = after;
    clearTimeout(this.#staying);
    const own = before.length - LEAD.length;
    const e = edit(before, after);
    if (e.ins && this.#trails(e.ins)) {
      this.field.value = this.#value = before;
      return this.#end();
    }
    if (this.#again(kind, e, before)) return;
    const intoLead = !after.startsWith(LEAD);
    if (/^deleteWord/.test(kind) && intoLead) this.#wipe(own, 'alt');
    else if (/^delete(Soft|Hard|Entire)?Line|^deleteEntire/.test(kind) && intoLead) this.#wipe(own, 'meta');
    else {
      // What an input method finishes because ⌘ went down is a word and no shortcut.
      const mods = this.#committed && this.modifiers.chord ? [] : this.modifiers.active;
      if (e.del && !e.ins && mods.length) { this.on.send({ t: 'combo', mods, code: 'Backspace' }); this.modifiers.used(); }
      else {
        for (let i = 0; i < e.left; i++) this.press('ArrowLeft');
        // At most 60 beyond our own text in one go: somebody may have selected everything in the field.
        this.#backspace(Math.min(e.del, Math.max(own, 0) + 60));
        if (e.ins) this.#insert(e.ins, kind);
        for (let i = 0; i < e.right; i++) this.press('ArrowRight');
      }
    }
    if (after.length < LOW && !this.#composing) return this.#seed();
    clearTimeout(this.#idle);
    const refill = () => {
      if (this.#composing) { this.#idle = setTimeout(refill, IDLE_MS); return; }
      if (this.#value.length > LEAD.length + LONG || !this.#value.startsWith(LEAD)) this.#seed();
    };
    this.#idle = setTimeout(refill, IDLE_MS);
  }

  /** The same words once more, all at once: only what is different about them goes to the Mac. */
  #again(kind, e, before) {
    const now = performance.now(), inField = before.startsWith(LEAD) ? before.slice(LEAD.length) : '', late = now - this.#said.at > AGAIN_MS;
    // Emptied since, or not: a click elsewhere empties it, and then there is nothing to correct at the new place.
    const said = inField || (late ? '' : this.#said.text), spoken = !this.#committed && !/^insert(FromPaste|FromDrop|ReplacementText|LineBreak)/.test(kind);
    const n = spoken && !late && e.ins && !e.del && !e.left && !this.modifiers.active.length ? saidAgain(said, e.ins) : 0;
    if (n && inField) {
      const old = characters(said).slice(-n).join(''), d = edit(old, e.ins);
      for (let i = 0; i < d.left; i++) this.press('ArrowLeft');
      this.#backspace(d.del);
      if (d.ins) this.type(d.ins);
      for (let i = 0; i < d.right; i++) this.press('ArrowRight');
    }
    if (this.enabled) this.#said = { text: n ? e.ins : (inField ? this.#value.slice(LEAD.length) : e.ins).slice(-LONG), at: now };
    else this.#said = { text: '', at: -Infinity }; // it never got there
    if (n) {
      clearTimeout(this.#idle);
      this.#idle = setTimeout(() => { if (!this.#composing) this.#seed(); }, IDLE_MS); // it holds the words twice now
    }
    return n > 0;
  }

  /** Deleting a word or line that began before our own text: the Mac knows its words better. */
  #wipe(own, mod) {
    this.#backspace(Math.max(0, own));
    if (own <= 0) this.on.send({ t: 'combo', mods: [mod], code: 'Backspace' });
  }

  #backspace(n) { for (; n > 0; n -= 100) this.on.send({ t: 'bksp', n: Math.min(n, 100) }); }

  #insert(text, kind) {
    // Several lines as key presses would send a chat message after the first one.
    if (/^insertFrom(Paste|Drop)/.test(kind) && (/\n./.test(text) || text.length > 400)) this.on.paste(text);
    else this.type(text);
  }

  /** Text as if typed, with the modifiers that are on. */
  type(text) {
    const mods = this.#committed && this.modifiers.chord ? [] : this.modifiers.active;
    if (mods.length) {
      const [first] = text, key = keyFor(first);
      if (mods.length === 1 && mods[0] === 'shift' && /\p{L}/u.test(first)) text = text.toUpperCase();
      else if (key) {
        this.on.send({ t: 'combo', mods: key.shift && !mods.includes('shift') ? [...mods, 'shift'] : mods, code: key.code });
        text = text.slice(first.length);
      }
      this.modifiers.used();
    }
    for (const part of typed(text)) {
      if (part.key) this.press(part.key);
      else for (const piece of pieces(part.text, 4000)) this.on.send({ t: 'text', s: piece });
    }
  }

  press(code, mods = []) { this.on.send({ t: 'combo', mods, code }); }

  // ---- composition ----

  #compose(text) {
    if (this.#unwanted) return;
    const begins = !this.#word, trails = begins ? this.#trails(text) : null;
    this.#word = text;
    if (this.#ghost = !!trails?.left) return;
    // Only a word that begins under ⌘ is a shortcut. One that is under way stays with the input method.
    if (trails || begins && this.modifiers.command && characters(text).length === 1) {
      // ⌘ and a letter on a Chinese keyboard: iOS starts a word, but a shortcut is meant.
      const key = keyFor(text.at(-1).toLowerCase()), mods = this.modifiers.active;
      const strike = () => { this.#owed = 0; this.on.send({ t: 'combo', mods, code: key.code }); };
      this.#barred = trails;
      if (key && !trails) {
        this.#struck.set(key.code, this.#barred = { at: performance.now() });
        // The key itself may be told right after the word it has begun.
        if (this.modifiers.chord) { clearTimeout(this.#owed); this.#owed = setTimeout(strike, 60); } else strike();
      }
      this.modifiers.used();
      // The letter itself only gets into the field after this event.
      this.#unwanted = true;
      return;
    }
    this.on.preview(text);
  }

  /**
   * The letter of a shortcut that has been pressed on a real keyboard, and not a letter somebody writes: for that one its key would have
   * been pressed again. iOS may take its time with it, so other keys and other shortcuts in between change nothing.
   */
  #trails(text) {
    const l = characters(text).length === 1 && this.#struck.get(keyFor(text.toLowerCase())?.code);
    return l && (this.modifiers.chord || performance.now() - Math.max(l.at, this.modifiers.letGoAt) < TRAIL_MS) ? l : null;
  }

  /** Leaves an unfinished word behind. */
  #abandon() {
    const { real, field } = this;
    this.#composing = this.#unwanted = false; this.#word = '';
    this.on.preview('');
    if (!real || this.on.keysUp()) return this.#swap(1 - this.#now);
    // iOS finishes it in the field that comes next, and then has forgotten it. Nobody needs to see that.
    if (this.#barred) this.#barred.left = true;
    this.#swapping = this.#resting = true;
    this.#seed(); field.blur();
    this.#swapping = false;
    setTimeout(() => { if (this.#resting && !(this.modifiers.command && !this.modifiers.chord)) this.#wake(); }, 60);
  }

  // ---- hardware keyboard ----

  #keydown(e) {
    const at = document.activeElement, typing = at === this.field; // before anything below goes back into the field
    this.modifiers.physical(e);
    if (e.metaKey || e.ctrlKey || e.altKey) this.#watchFrom(e);
    this.#sawKey('kd', e);
    // The keys on the glass have no place on a board.
    if (e.isTrusted && e.code && e.keyCode !== 229 && !this.on.keysUp()) this.hold(true);
    if (e.defaultPrevented || !this.enabled) return;
    // Buttons keep their own keys.
    if (!typing && at && at !== document.body) return;
    const { code } = e, mods = this.modifiers.active, theirs = e.isComposing || e.keyCode === 229;
    if (typing && /^(Meta|Alt)/.test(code)) this.#leave();
    if (!code || /^(Meta|Control|Alt|Shift)/.test(code) || code === 'CapsLock') return;
    const chord = e.metaKey || e.ctrlKey;
    // ⌘ was let go first: what the letter of the shortcut goes on repeating is no writing. It may be told as a new press, too.
    const l = this.#struck.get(code), now = performance.now();
    if (l && !chord && (e.repeat ? !l.up : now - this.modifiers.letGoAt < (l.up ? ECHO_MS : HELD_MS))) { l.at = now; return e.preventDefault(); }
    if (!e.repeat) if (chord) this.#struck.set(code, { at: now }); else this.#struck.delete(code);
    // The keys of an input method are its own, but it has no shortcuts: with ⌘ only a word that is under way is left to it.
    if (theirs && (this.#composing && !this.#unwanted || !chord && !(e.altKey && Object.hasOwn(OWN, code)))) return;
    clearTimeout(this.#owed);
    if (e.altKey && !chord && !e.shiftKey && Object.hasOwn(OWN, code)) {
      e.preventDefault();
      if (!e.repeat || code === 'Tab') this.on.own(OWN[code]);
      return;
    }
    if (e.metaKey && (code === 'Equal' || code === 'Minus' || code === 'Digit0') && e.ctrlKey) {
      e.preventDefault(); this.on.zoom(code === 'Equal' ? 1.25 : code === 'Minus' ? 0.8 : 0); return;
    }
    if (chord || SPECIAL.has(e.key) || e.altKey && e.key.length > 1) {
      e.preventDefault();
      this.#down.add(code);
      this.on.send({ t: 'key', code, down: true, mods });
      if (!e.repeat) this.modifiers.used();
      this.forget();
      return;
    }
    if (typing) return;
    e.preventDefault();
    if (this.#resting && !this.modifiers.command) this.#wake();
    else if (!this.#resting) {
      // The first key wakes the field; its own character is sent by hand.
      this.#real = true;
      this.open();
      this.#real = false;
    }
    if (e.key === 'Enter' || e.key === 'Backspace') { this.press(e.key, mods); this.modifiers.used(); } else if (e.key.length === 1) this.type(e.key);
  }

  #keyup(e) {
    this.modifiers.physical(e);
    this.#sawKey('ku', e);
    const l = this.#struck.get(e.code);
    if (l) l.up = true;
    if (this.#down.delete(e.code)) this.on.send({ t: 'key', code: e.code, down: false, mods: this.modifiers.active });
  }

  enabled = false;

  /** For tests. */
  get state() { return { open: this.isOpen, value: this.field.value.slice(LEAD.length), lead: this.field.value.startsWith(LEAD), composing: this.#composing }; }
}

return { OWN, Keyboard };
})();

// icons.js
const $icons_js = (() => {
// One family of line icons: 24 x 24, round ends, same weight everywhere.
const { s } = $dom_js;
const { isPad } = $words_js;

const P = {
  keyboard: ['M4.5 6h15A2.5 2.5 0 0 1 22 8.5v7a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 15.5v-7A2.5 2.5 0 0 1 4.5 6Z', 'M8.5 14.6h7', '.6 9.9', '.9 9.9', '.12 9.9', '.15 9.9', '.18 9.9'],
  hideKeyboard: ['M4.5 4h15A2.5 2.5 0 0 1 22 6.5v5a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 11.5v-5A2.5 2.5 0 0 1 4.5 4Z', 'M8.8 10.8h6.4', '.6 7.4', '.9 7.4', '.12 7.4', '.15 7.4', '.18 7.4', 'm9.3 18 2.7 2.6 2.7-2.6'],
  menu: ['M5 7.5h8.2M18.8 7.5H19M5 16.5h.2M10.8 16.5H19', 'o16 7.5 2.4', 'o8 16.5 2.4'],
  switch: ['M4.8 3h5a1.8 1.8 0 0 1 1.8 1.8v5a1.8 1.8 0 0 1-1.8 1.8h-5A1.8 1.8 0 0 1 3 9.8v-5A1.8 1.8 0 0 1 4.8 3Z', 'M14.2 12.4h5a1.8 1.8 0 0 1 1.8 1.8v5a1.8 1.8 0 0 1-1.8 1.8h-5a1.8 1.8 0 0 1-1.8-1.8v-5a1.8 1.8 0 0 1 1.8-1.8Z', 'M15 5.2h1a2.4 2.4 0 0 1 2.4 2.4v1.6m-2.2-1.9 2.2 2.2 2.2-2.2', 'M9 18.8H8a2.4 2.4 0 0 1-2.4-2.4v-1.6m2.2 1.9-2.2-2.2-2.2 2.2'],
  command: ['M9 9V6.3A2.7 2.7 0 1 0 6.3 9H9Zm0 0h6m-6 0v6m6-6V6.3A2.7 2.7 0 1 1 17.7 9H15Zm0 0v6m0 0v2.7a2.7 2.7 0 1 0 2.7-2.7H15Zm0 0H9m0 0v2.7A2.7 2.7 0 1 1 6.3 15H9Z'],
  ctrl: ['m6.5 14 5.5-5.5 5.5 5.5'],
  alt: ['M4 6.8h4.4l7 10.4H20', 'M14 6.8h6'],
  shift: ['M12 4.6 4.7 12.2h3.7v6.6h7.2v-6.6h3.7L12 4.6Z'],
  clip: ['M8.5 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-1.5', 'M9.7 3h4.6a1.2 1.2 0 0 1 1.2 1.2v1.6A1.2 1.2 0 0 1 14.3 7H9.7a1.2 1.2 0 0 1-1.2-1.2V4.2A1.2 1.2 0 0 1 9.7 3Z', 'M9 12h6M9 16h4'],
  sound: ['M11.5 5.2 7.4 8.6H4.8A1.3 1.3 0 0 0 3.5 9.9v4.2a1.3 1.3 0 0 0 1.3 1.3h2.6l4.1 3.4V5.2Z', 'M15.2 9.2a4 4 0 0 1 0 5.6M17.9 6.6a7.7 7.7 0 0 1 0 10.8'],
  mute: ['M11.5 5.2 7.4 8.6H4.8A1.3 1.3 0 0 0 3.5 9.9v4.2a1.3 1.3 0 0 0 1.3 1.3h2.6l4.1 3.4V5.2Z', 'm16 9.6 4.8 4.8M20.8 9.6 16 14.4'],
  close: ['m6.5 6.5 11 11M17.5 6.5l-11 11'],
  back: ['m14.5 5.5-6.5 6.5 6.5 6.5'],
  forward: ['m9.5 5.5 6.5 6.5-6.5 6.5'],
  check: ['m5 12.8 4.6 4.6L19.2 7'],
  left: ['M19 12H5.4m5.4-5.6L5.2 12l5.6 5.6'],
  right: ['M5 12h13.6m-5.4-5.6 5.6 5.6-5.6 5.6'],
  up: ['M12 19V5.4M6.4 10.8 12 5.2l5.6 5.6'],
  down: ['M12 5v13.6m-5.6-5.4 5.6 5.6 5.6-5.6'],
  hand: ['M8.6 12.6V5.3a1.55 1.55 0 0 1 3.1 0v5.2m0-.6V9.2a1.5 1.5 0 0 1 3 0v1.7m0-.6a1.45 1.45 0 0 1 2.9 0v1.6m0-.7a1.4 1.4 0 0 1 2.8 0v4.1c0 3.2-2.4 5.7-5.7 5.7h-1.2c-2 0-3.4-.8-4.6-2.4l-3.6-4.8a1.5 1.5 0 0 1 2.3-1.9l1 1.1'],
  unlink: ['M12 3.5v8', 'M7.3 6.6a7.6 7.6 0 1 0 9.4 0'],
  missionControl: ['M3.5 4.5h7.2v5.2H3.5zM13.3 4.5h7.2v5.2h-7.2z', 'M3.5 12.6h9.4v6.9H3.5zM15.5 12.6h5v6.9h-5z'],
  appWindows: ['M7 4h11.5A1.5 1.5 0 0 1 20 5.5V14', 'M4.5 7.5h10A1.5 1.5 0 0 1 16 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 3 18.5V9a1.5 1.5 0 0 1 1.5-1.5Z', 'M3.2 11h12.6'],
  showDesktop: ['M4.5 4.5h15A1.5 1.5 0 0 1 21 6v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 15.5V6a1.5 1.5 0 0 1 1.5-1.5Z', 'M9 20.5h6M12 17v3.5'],
  camera: ['M4.6 7h2.9l1.6-2.4h5.8L16.5 7h2.9a1.9 1.9 0 0 1 1.9 1.9v8.4a1.9 1.9 0 0 1-1.9 1.9H4.6a1.9 1.9 0 0 1-1.9-1.9V8.9A1.9 1.9 0 0 1 4.6 7Z', 'o12 12.9 3.5'],
  launchpad: ['o6 6 1.7', 'o12 6 1.7', 'o18 6 1.7', 'o6 12 1.7', 'o12 12 1.7', 'o18 12 1.7', 'o6 18 1.7', 'o12 18 1.7', 'o18 18 1.7'],
  spotlight: ['o10.5 10.5 6.2', 'm15.2 15.2 5 5'],
  nextApp: ['M4.5 5h9A1.5 1.5 0 0 1 15 6.5v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 13.5v-7A1.5 1.5 0 0 1 4.5 5Z', 'M18 9.5h1.5A1.5 1.5 0 0 1 21 11v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 9 18'],
  lock: ['M6.8 10.5h10.4a1.8 1.8 0 0 1 1.8 1.8v6.4a1.8 1.8 0 0 1-1.8 1.8H6.8A1.8 1.8 0 0 1 5 18.7v-6.4a1.8 1.8 0 0 1 1.8-1.8Z', 'M8 10.5V7.6a4 4 0 0 1 8 0v2.9'],
  phone: ['M8 2.8h8a2.2 2.2 0 0 1 2.2 2.2v14a2.2 2.2 0 0 1-2.2 2.2H8A2.2 2.2 0 0 1 5.8 19V5A2.2 2.2 0 0 1 8 2.8Z', 'M10.6 5.6h2.8'],
  pad: ['M6.8 2.8h10.4A2.2 2.2 0 0 1 19.4 5v14a2.2 2.2 0 0 1-2.2 2.2H6.8A2.2 2.2 0 0 1 4.6 19V5A2.2 2.2 0 0 1 6.8 2.8Z', 'M10.2 18.3h3.6'],
  laptop: ['M6 5h12a1.6 1.6 0 0 1 1.6 1.6V15H4.4V6.6A1.6 1.6 0 0 1 6 5Z', 'M2.5 18.4h19'],
  refresh: ['M19.6 12a7.6 7.6 0 1 1-2.3-5.4', 'M19.8 3.6v4h-4'],
  moon: ['M19.8 14.2A8 8 0 0 1 9.8 4.2a8 8 0 1 0 10 10Z'],
  offline: ['M3.2 9.4a13 13 0 0 1 4-2.5M20.8 9.4A13 13 0 0 0 11 6M6.4 13a8.4 8.4 0 0 1 3.4-2M17.6 13a8.4 8.4 0 0 0-2-1.4M9.6 16.4a3.8 3.8 0 0 1 4.8 0', 'M4 4l16 16', '.12 19.6'],
  wall: ['M4 6.5h16v11H4zM4 12h16M12 6.5V12M8 12v5.5M16 12v5.5'],
  pause: ['o12 12 8.5', 'M9.8 9v6M14.2 9v6'],
  clock: ['o12 12 8.5', 'M12 7.3V12l3.2 2'],
  key: ['o8.2 12 4.2', 'M12.4 12H21v3M17.4 12v2.4'],
  eye: ['M2.8 12S6.2 5.8 12 5.8 21.2 12 21.2 12 17.8 18.2 12 18.2 2.8 12 2.8 12Z', 'o12 12 2.7'],
  pageMenu: ['M4 7h16M4 12h16M4 17h10'],
  share: ['M12 14.5V3.6M8.2 7.2 12 3.4l3.8 3.8', 'M8.5 10.5H7a1.8 1.8 0 0 0-1.8 1.8v6.4A1.8 1.8 0 0 0 7 20.5h10a1.8 1.8 0 0 0 1.8-1.8v-6.4a1.8 1.8 0 0 0-1.8-1.8h-1.5'],
  plusBox: ['M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z', 'M12 8.5v7M8.5 12h7'],
  play: ['M8.5 5.8v12.4a.6.6 0 0 0 .9.5l9.6-6.2a.6.6 0 0 0 0-1l-9.6-6.2a.6.6 0 0 0-.9.5Z'],
  copy: ['M9.5 8.5h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z', 'M4.5 15.5v-10a2 2 0 0 1 2-2h8.5'],
  warn: ['M10.4 4.6 2.9 17.5A1.8 1.8 0 0 0 4.5 20.2h15a1.8 1.8 0 0 0 1.6-2.7L13.6 4.6a1.8 1.8 0 0 0-3.2 0Z', 'M12 9.4v4.4', '.12 16.8'],
  gear: ['o12 12 3', 'M12 3.4v2.3M12 18.3v2.3M3.4 12h2.3M18.3 12h2.3M5.9 5.9l1.7 1.7M16.4 16.4l1.7 1.7M18.1 5.9l-1.7 1.7M7.6 16.4l-1.7 1.7', 'o12 12 6.3'],
  wifi: ['M4 9.8a12 12 0 0 1 16 0M7 13.2a7.6 7.6 0 0 1 10 0', '.12 17.4'],
  cell: ['M5.5 18v-3M10 18v-6M14.5 18V9M19 18V6'],
  sun: ['o12 12 3.6', 'M12 3.8v1.8M12 18.4v1.8M3.8 12h1.8M18.4 12h1.8M6.2 6.2l1.3 1.3M16.5 16.5l1.3 1.3M17.8 6.2l-1.3 1.3M7.5 16.5l-1.3 1.3'],
  compass: ['o12 12 8.8', 'm15.6 8.4-2 5.2-5.2 2 2-5.2 5.2-2Z'],
  user: ['o12 8.4 3.9', 'M4.8 20.2a7.3 7.3 0 0 1 14.4 0'],
};

const OWN = isPad(globalThis.navigator?.userAgent ?? '', globalThis.navigator?.maxTouchPoints) ? { phone: 'pad' } : {}; // this device

/** Path data; "o x y r" is a circle and ".x y" a dot. */
function icon(name, cls = '') {
  return s('svg', { viewBox: '0 0 24 24', class: `icon ${cls}`.trim(), 'aria-hidden': 'true' }, ...P[OWN[name] ?? name].map(shape));
}

function shape(d) {
  if (d[0] === 'o') { const [cx, cy, r] = d.slice(1).split(' '); return s('circle', { cx, cy, r }); }
  if (d[0] === '.') {
    const at = d.slice(1).lastIndexOf(' ') + 1;
    return s('circle', { cx: d.slice(1, at), cy: d.slice(at + 1), r: '1.05', class: 'dot' });
  }
  return s('path', { d });
}

return { icon };
})();

// keybar.js
const $keybar_js = (() => {
// The keys a phone keyboard lacks, right above it.
const { h, onTap } = $dom_js;
const { icon } = $icons_js;
const { S } = $strings_js;

const MODS = [['ctrl', 'ctrl'], ['alt', 'alt'], ['meta', 'command'], ['shift', 'shift']];
const ACTIONS = [
  ['copy', 'KeyC'], ['paste', 'KeyV'], ['cut', 'KeyX'], ['undo', 'KeyZ'], ['selectAll', 'KeyA'], ['save', 'KeyS'],
  ['switchApp', null, 'nextApp'], ['spotlight', null, 'spotlight'], ['missionControl', null, 'missionControl'],
];

const HOLD_MS = 500; // at most, if the Mac does not say where its caret is

class KeyBar {
  /** on: {send(m), hide(), acted(), fold(folded)}. Folded, a phone held sideways keeps the room above its keyboard for the picture. */
  constructor(root, modifiers, on, folded = true) {
    this.modifiers = modifiers; this.on = on; this.folded = folded;
    this.mods = {};
    const key = (label, face, code) => {
      const press = (down) => on.send({ t: 'key', code, down, mods: modifiers.active });
      const el = h('button', { class: 'key', type: 'button', 'aria-label': label, tabindex: '-1' }, face);
      return onTap(el, () => { press(true); on.acted(); }, { mode: 'down', repeat: () => press(true), release: () => { press(false); modifiers.used(); } });
    };
    const mod = ([name, picture]) => {
      const el = this.mods[name] = h('button', { class: 'key mod', type: 'button', tabindex: '-1' }, icon(picture));
      return onTap(el, () => modifiers.tap(name), { mode: 'down' });
    };
    const chip = ([name, code, sys]) => onTap(h('button', { class: 'chip', type: 'button', text: S.keys[name], tabindex: '-1' }), () => {
      on.send(sys ? { t: 'sys', a: sys } : { t: 'combo', mods: ['meta'], code });
      modifiers.used(); on.acted();
    });
    this.el = h('div', { class: 'bar', role: 'toolbar', hidden: true },
      h('div', { class: 'chips' }, ACTIONS.map(chip)),
      this.toggle = onTap(h('button', { class: 'key more', type: 'button', tabindex: '-1' }), () => { this.folded = !this.folded; on.fold(this.folded); }),
      onTap(h('button', { class: 'key hide', type: 'button', 'aria-label': S.bar.hide, tabindex: '-1' }, icon('hideKeyboard')), () => on.hide()),
      h('div', { class: 'keys' },
        key(S.bar.esc, h('span', { class: 'word', text: 'esc' }), 'Escape'), key(S.bar.tab, h('span', { class: 'word', text: 'tab' }), 'Tab'),
        MODS.map(mod),
        key(S.bar.left, icon('left'), 'ArrowLeft'), key(S.bar.down, icon('down'), 'ArrowDown'),
        key(S.bar.up, icon('up'), 'ArrowUp'), key(S.bar.right, icon('right'), 'ArrowRight')));
    this.word = h('div', { class: 'composing', 'aria-hidden': 'true', hidden: true });
    root.append(this.word, this.el);
    this.show();
  }

  /** Reflects the modifiers. */
  show() {
    for (const [name] of MODS) {
      const el = this.mods[name], state = this.modifiers.state(name);
      el.dataset.state = ['off', 'once', 'locked'][state];
      el.setAttribute('aria-pressed', state > 0);
      el.setAttribute('aria-label', S.bar[name] + (state === 1 ? `，${S.bar.once}` : state === 2 ? `，${S.bar.locked}` : ''));
    }
  }

  /** Bottom edge at `y`, or null to go away. Returns the height it takes. An unfinished word shows above it, else above `foot`. */
  place(y, landscape, foot) {
    this.#foot = foot;
    if (y === null) { this.el.classList.remove('up'); this.#put(); return 0; }
    const tight = landscape && y < 260, folded = tight && this.folded, height = folded ? 0 : landscape ? 48 : 94;
    for (const [name, on] of Object.entries({ 'one-row': landscape, tight, folded })) this.el.classList.toggle(name, on);
    this.toggle.setAttribute('aria-label', folded ? S.bar.more : S.bar.fewer);
    this.toggle.replaceChildren(icon(folded ? 'command' : 'close'));
    this.el.hidden = false;
    this.el.style.transform = `translate3d(0, ${folded ? Math.max(4, y - 100) : y - height}px, 0)`;
    this.#foot = y - height; this.#put();
    requestAnimationFrame(() => this.el.classList.add('up'));
    return height;
  }

  /**
   * Letters of an unfinished Chinese word, which iOS shows only inside the hidden field. They stand where the Mac will write
   * the word. `done`: chosen words the Mac's picture does not show yet, so that there is no gap in between.
   */
  preview(text, done = '') {
    clearTimeout(this.#held);
    if (done) { this.#done += done; this.#held = setTimeout(() => this.settle(), HOLD_MS); } else if (!text) this.#done = '';
    this.#text = text; this.#draw();
  }

  /** The Mac has written what was chosen. */
  settle() { clearTimeout(this.#held); this.#done = ''; this.#draw(); }

  /** Where the next letter comes: left edge, top and height of the line, and the width of the glass. */
  spot(at) { this.#spot = at; this.#put(); }

  #text = ''; #done = ''; #held = 0; #spot = null; #foot = 0;
  #draw() {
    this.word.replaceChildren(this.#done, h('u', { text: this.#text }));
    this.word.hidden = !this.#text && !this.#done;
    this.#put();
  }
  #put() {
    if (this.word.hidden || !this.#spot) return;
    const { x, y, h: line, w } = this.#spot, size = Math.min(30, Math.max(15, line * 0.74));
    this.word.style.fontSize = `${size.toFixed(1)}px`;
    const high = size * 1.3 + 4, left = Math.max(6, Math.min(x - 5, w - 6 - this.word.offsetWidth));
    const top = Math.max(4, Math.min(y + (line - high) / 2, this.#foot - high - 6));
    this.word.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
  }
}

return { KeyBar };
})();

// settings.js
const $settings_js = (() => {
// Small choices, remembered between starts.
const KEY = 'suishen.settings';

const tablet = () => Math.min(screen.width, screen.height) >= 700;

const DEFAULTS = {
  mode: null,            // 'pad' | 'touch', null = decided by the device
  quality: 'auto',       // auto, sharp, smooth, save, fast
  guided: false,         // gesture cards were shown
  toldStored: false,     // "works away from home now" was said
  toldRow: 0,            // how often it was said what the row of programs is for. Whoever has used it knows
  // The floating buttons: which side, and how far down, 1 = in the corner. Until 29 December 2026 `place` said so, for a home further up.
  corner: { side: 'right', at: 1 },
  mac: null,             // {name, w, h} of the last visit, to draw the start screen in the right shape
  hintPad: true,         // "slide here" is still useful
  realKeys: false,       // a real keyboard has been used here
  toldHalved: 0,         // how often it was said that the device saves power
  toldKeys: 0,           // how often it was said which shortcuts it has
  keysFolded: true,      // a phone held sideways hides our keys until asked for
  strictAt: 0,           // when a network last needed several connections at once
  keys: null,            // {tall, wide}: height of the phone's keyboard, to move along with it next time
};

class Settings {
  #data;
  #listeners = new Map();
  constructor() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* first start or storage off */ }
    this.#data = { ...DEFAULTS, ...saved };
  }
  get(k) { return k === 'mode' ? this.#data.mode ?? (tablet() ? 'touch' : 'pad') : this.#data[k]; }
  set(k, v) {
    if (JSON.stringify(this.#data[k]) === JSON.stringify(v)) return;
    this.#data[k] = v;
    try { localStorage.setItem(KEY, JSON.stringify(this.#data)); } catch { /* works without */ }
    for (const fn of this.#listeners.get(k) ?? []) fn(v);
  }
  on(k, fn) { this.#listeners.set(k, [...(this.#listeners.get(k) ?? []), fn]); }
}

const settings = new Settings();


return { settings, tablet };
})();

// switcher.js
const $switcher_js = (() => {
// The programs that are open, as a grid: one tap and the Mac shows it.
const { h, onTap } = $dom_js;
const { S } = $strings_js;

const ASK_MS = 2000;
const PATIENCE_MS = 2000; // an older program on the Mac never answers

class Switcher {
  #tiles = new Map();     // id -> {el, picture, key}
  #el = null;             // the grid on the glass
  #since = 0;             // the answer to this question counts, and every later one
  #askedAt = -Infinity;
  #expected = 8;
  #beat = 0;
  #patience = 0;
  #rolling = false;       // the finger has come down to stop the list

  /** on: {send(m), close()} */
  constructor(apps, on) { this.apps = apps; this.on = on; }

  /** The finger is on the button already: the answer can be there before it has left it. */
  ask() { this.#since = this.apps.ask(); this.#askedAt = performance.now(); }

  open() {
    this.close();
    if (performance.now() - this.#askedAt > PATIENCE_MS) this.ask();
    const wait = Array.from({ length: this.#expected }, () => h('div', { class: 'app blank', 'aria-hidden': 'true' }, h('i'), h('span')));
    this.#el = h('div', { class: 'apps' }, wait);
    let rolled = -Infinity;
    this.#el.addEventListener('scroll', () => { rolled = performance.now(); }, { passive: true });
    this.#el.addEventListener('pointerdown', () => { this.#rolling = performance.now() - rolled < 80; }, { capture: true, passive: true });
    this.#beat = setInterval(() => this.apps.ask(), ASK_MS);
    this.#patience = setTimeout(() => this.#el.replaceChildren(), PATIENCE_MS);
    this.update();
    return this.#el;
  }

  close() { clearInterval(this.#beat); clearTimeout(this.#patience); this.#el = null; this.#tiles.clear(); }

  /** What is on the glass stays where it is, or the next tap would meet something else. */
  update() {
    if (!this.#el || this.apps.answered < this.#since) return;
    clearTimeout(this.#patience);
    const { list } = this.apps, more = list.some((a) => !this.#tiles.has(a.id));
    if (!this.#tiles.size) { this.#el.replaceChildren(); this.#expected = Math.max(4, Math.min(list.length, 12)); } else if (more) this.hold(true);
    for (const a of list) {
      const { el, name } = this.#tiles.get(a.id) ?? this.#add(a);
      el.classList.toggle('front', a.front);
      el.setAttribute('aria-label', a.front ? `${name}，${S.apps.inUse}` : name);
      el.lastChild.textContent = a.front ? S.apps.inUse : '';
    }
    for (const [id, { el }] of this.#tiles) el.disabled = !list.some((a) => a.id === id);
  }

  /** A further row makes the grid scroll and not grow. */
  hold(on) { if (this.#el) this.#el.style.maxHeight = on ? `${this.#el.offsetHeight}px` : ''; }

  #add({ id, name, icon }) {
    const letter = h('i', { text: [...name.trim()][0] ?? '' }), el = h('button', { class: 'app', type: 'button' }, letter, h('span', { text: name }), h('small'));
    const tile = { el, name, icon, letter };
    onTap(el, () => {
      if (this.#rolling || this.#tiles.get(id) !== tile) return (this.#rolling = false); // or the second tap of somebody in a hurry
      this.on.send({ t: 'app', id }); // also the one in use: its window may be closed, or be on another screen
      this.on.close();
    });
    this.#tiles.set(id, tile);
    this.#el.append(el);
    this.#dress(tile);
    return tile;
  }

  /** A picture has come. */
  picture(key) { for (const tile of this.#tiles.values()) if (tile.icon === key) this.#dress(tile); }

  #dress({ icon, letter }) {
    const src = this.apps.picture(icon);
    if (src) letter.replaceWith(h('img', { src, alt: '', draggable: 'false' }));
  }
}

return { Switcher };
})();

// hands.js
const $hands_js = (() => {
// Our own elements lie on the glass, and three fingers are as wide as half of it. One of them often comes down on such an
// element: those that land together with others beside it are no tap on it and are handed on.
const { TUNE } = $gestures_js;

class Hands {
  #glass; #own;
  #here = new Map();   // the fingers that came down here and are not lent: id -> {identifier, clientX, clientY, t}
  #lent = new Set();   // those that belong to the glass
  #mine = null;        // the first one here. Only this one counts

  /**
   * glass: {joins(t, touch), fingers(list, what, t), cancel(t)}.
   * own: {down(touch, t, event), move(touch, t), up(touch, t, lifted), left()}. lifted: false if the system took it away. left: it belongs to the glass.
   * wide: there is room for several, and two that land here together are a hand as well.
   */
  constructor(el, glass, own, { wide = false } = {}) {
    this.#glass = glass; this.#own = own;
    const on = (type, act) => el.addEventListener(type, act, { passive: false });
    const theirs = (e) => Array.from(e.changedTouches).filter((c) => this.#lent.has(c.identifier));
    on('touchstart', (e) => {
      e.preventDefault();
      const t = e.timeStamp;
      this.#tidy(e.touches);
      if (glass.joins(t, e.changedTouches[0])) { for (const c of e.changedTouches) this.#lent.add(c.identifier); return glass.fingers(e.changedTouches, 'down', t); }
      for (const c of e.changedTouches) {
        const { identifier, clientX, clientY } = c;
        this.#here.set(identifier, { identifier, clientX, clientY, t });
        if (this.#mine === null) { this.#mine = identifier; own.down(c, t, e); }
      }
      if (wide && this.#here.size > 1) for (const f of this.lend(t, TUNE.thirdMs)) glass.fingers([f], 'down', f.t);
    });
    on('touchmove', (e) => {
      e.preventDefault();
      if (theirs(e).length) glass.fingers(theirs(e), 'move', e.timeStamp);
      for (const c of e.changedTouches) if (c.identifier === this.#mine) own.move(c, e.timeStamp);
    });
    const end = (e, lifted) => {
      e.preventDefault();
      if (theirs(e).length) { if (lifted) glass.fingers(theirs(e), 'up', e.timeStamp); else glass.cancel(e.timeStamp); }
      for (const c of e.changedTouches) {
        this.#here.delete(c.identifier); this.#lent.delete(c.identifier);
        if (c.identifier === this.#mine) { this.#mine = null; own.up(c, e.timeStamp, lifted); }
      }
    };
    on('touchend', (e) => end(e, true));
    on('touchcancel', (e) => end(e, false));
  }

  /** The end of a finger can get lost, for example with a message of the phone in between. It must not keep the place of the next one. */
  #tidy(touches) {
    const there = new Set(Array.from(touches, (c) => c.identifier)), lost = (id) => !there.has(id);
    for (const list of [this.#here, this.#lent]) for (const id of [...list.keys()].filter(lost)) list.delete(id);
    if (this.#mine !== null && lost(this.#mine)) { this.#mine = null; this.#own.left(); }
  }

  /** Fingers that came down here at most `ms` ago. From now on they belong to the glass. */
  lend(t, ms) {
    const all = [...this.#here.values()];
    if (all.some((f) => t - f.t > ms)) return [];
    for (const f of all) this.#lent.add(f.identifier);
    this.#here.clear();
    if (this.#mine !== null) { this.#mine = null; this.#own.left(); }
    return all;
  }

  /** Our finger is on its way somewhere else. The glass gets it as if it had landed only now, but where it really did. */
  handOver(touch, t) {
    const from = this.#here.get(touch.identifier);
    if (!from) return;
    this.#here.delete(from.identifier); this.#lent.add(from.identifier);
    if (this.#mine === from.identifier) this.#mine = null;
    this.#glass.fingers([from], 'down', t); this.#glass.fingers([touch], 'move', t);
  }
}

return { Hands };
})();

// controls.js
const $controls_js = (() => {
// The one floating control and the menu behind it.
const { h, onTap, calm } = $dom_js;
const { icon } = $icons_js;
const { S } = $strings_js;
const { settings } = $settings_js;
const { Switcher } = $switcher_js;
const { Hands } = $hands_js;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const QUIET_MS = 3500;
const SLOW_MS = 150;
const TWICE_MS = 400;
const SNAP = 24; // so near to the corner it is meant

const SHORTCUTS = {
  system: [
    ['missionControl', 'missionControl'], ['appWindows', 'appWindows'], ['showDesktop', 'showDesktop'], ['launchpad', 'launchpad'],
    ['spotlight', 'spotlight'], ['prevApp', 'prevApp'], ['nextApp', 'nextApp'], ['lock', 'lock'],
  ],
  edit: [
    ['copy', ['meta'], 'KeyC'], ['paste', ['meta'], 'KeyV'], ['cut', ['meta'], 'KeyX'], ['selectAll', ['meta'], 'KeyA'],
    ['undo', ['meta'], 'KeyZ'], ['redo', ['meta', 'shift'], 'KeyZ'], ['save', ['meta'], 'KeyS'], ['find', ['meta'], 'KeyF'],
    ['newTab', ['meta'], 'KeyT'], ['close', ['meta'], 'KeyW'], ['screenshot', ['meta', 'shift'], 'Digit5'],
  ],
};
const SIGN = { meta: '⌘', shift: '⇧' };

class Controls {
  isOpen = false;
  #newAt = -Infinity;  // since then something else lies under the finger
  #touched = null;     // where the last finger came down
  #quiet = 0;
  #port = null;
  #page = 'root';
  #first = 'root';     // the page the sheet was opened with has no way back
  #state = { name: '', delay: null, path: '', displays: [], display: 0, sound: false, mode: 'pad', quality: 'auto', best: false, sixty: false, stored: true };

  /** on: {keyboard, send, shot, mode, quality, display, sound, guide, disconnect, give, take, copy, opened, closed, joins, fingers, cancel} */
  constructor(root, apps, on) {
    this.root = root; this.on = on;
    this.switcher = new Switcher(apps, { send: on.send, close: () => this.close() });
    this.badge = h('b', { class: 'badge' });
    this.lag = h('div', { class: 'lag', title: S.menu.delay }, this.badge);
    this.keyButton = h('button', { type: 'button', 'aria-label': S.menu.keyboard, 'aria-pressed': 'false' }, icon('keyboard'), h('span', { text: S.menu.keyboard }));
    this.appsButton = h('button', { type: 'button', 'aria-label': S.menu.apps }, icon('switch'), h('span', { text: S.menu.switch }));
    this.deskButton = h('button', { type: 'button', 'aria-label': S.menu.toDesktop }, icon('showDesktop'), h('span', { text: S.menu.desktop }));
    this.shotButton = h('button', { type: 'button', 'aria-label': S.menu.takeShot }, icon('camera'), h('span', { text: S.menu.shot }));
    this.menuButton = h('button', { type: 'button', 'aria-label': S.menu.open, 'aria-expanded': 'false' }, icon('menu'), h('span', { text: S.menu.menu }));
    this.float = h('div', { class: 'float', hidden: true }, this.lag, this.keyButton, this.appsButton, this.deskButton, this.shotButton, this.menuButton);
    this.scrim = h('div', { class: 'scrim', hidden: true });
    this.sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', hidden: true });
    root.append(this.float, this.scrim, this.sheet);
    this.#dragging();
    this.keyButton.addEventListener('click', () => on.keyboard());
    this.appsButton.addEventListener('pointerdown', () => this.switcher.ask());
    this.appsButton.addEventListener('click', () => this.open('apps'));
    this.deskButton.addEventListener('click', () => on.send({ t: 'sys', a: 'showDesktop' }));
    // The whole screen at once, as a file on the Mac's desktop. ⌘⇧5 with its own buttons stays in the menu.
    this.shotButton.addEventListener('click', () => this.shoot());
    this.menuButton.addEventListener('click', () => this.open());
    root.addEventListener('touchstart', (e) => {
      if (this.#stray(e)) { e.preventDefault(); e.stopPropagation(); return; }
      const { clientX, clientY } = e.changedTouches[0]; // not the touch itself, a phone may use it again
      this.#touched = { clientX, clientY };
    }, { capture: true, passive: false });
    onTap(this.scrim, () => this.close());
    this.#dismissing();
  }

  /** The second of two quick taps on a button meets whatever the first one has brought there. And a sheet on its way out takes none. */
  #stray({ target, changedTouches: [t] }) {
    if (!this.isOpen) return !!target.closest('.scrim, .sheet');
    const from = this.#touched;
    return !!from && performance.now() - this.#newAt < TWICE_MS && Math.hypot(t.clientX - from.clientX, t.clientY - from.clientY) < 44;
  }

  // ---- the floating control ----

  show(on) { this.float.hidden = !on; if (on) { this.#settle(false); this.wake(); } else if (this.isOpen) this.close(); }

  /** Fades away again when nobody needs it. */
  wake() {
    this.float.classList.remove('quiet');
    clearTimeout(this.#quiet);
    this.#quiet = setTimeout(() => this.float.classList.add('quiet'), QUIET_MS);
  }

  /** The buttons make room for the phone's keys. Somebody who types on a real keyboard keeps them. */
  typing(on, keys) {
    this.float.classList.toggle('away', keys);
    this.keyButton.setAttribute('aria-pressed', on);
  }

  layout(port) {
    this.#port = port;
    this.float.classList.toggle('wide', this.#wide);
    this.float.classList.toggle('flat', !this.#wide && port.h <= (port.w > port.h ? 600 : 700));
    this.#settle(false); this.#shape(); this.switcher.hold(false);
  }

  /** Where the Mac's screen lies on the glass: beside it the control can be seen well, on top of it it steps back. */
  beside(x, y, w, h) { this.#picture = [x, y, x + w, y + h]; this.#fade(); }
  #picture = [0, 0, 0, 0];
  #size = [0, 0];
  #fade() {
    const { x, y } = this.#at, [w, h] = this.#size, [x0, y0, x1, y1] = this.#picture;
    this.float.classList.toggle('over', x < x1 && x + w > x0 && y < y1 && y + h > y0);
  }

  #home() {
    const p = this.#port, { side, at } = settings.get('corner'), { offsetWidth: w, offsetHeight: height } = this.float, gap = 16;
    this.#size = [w, height];
    const top = Math.max(p.top, 12) + 4, bottom = p.h - Math.max(p.bottom + 4, 16, p.room.bottom) - height;
    const x = side === 'left' ? Math.max(p.left, gap) : p.w - Math.max(p.right, gap) - w;
    // In the corner of a tablet they lie on one line with the programs, below the picture.
    const corner = this.#wide ? p.h - (p.room.bottom - 8 + Math.max(p.bottom + 4, 16)) / 2 - height / 2 : bottom;
    return { x, y: at === 1 ? corner : clamp(top + (bottom - top) * at, top, Math.max(top, bottom)), top, bottom, corner, w, gap };
  }
  get #wide() { return Math.min(this.#port.w, this.#port.h) > 600; }

  #settle(smooth) {
    if (!this.#port) return;
    const { x, y } = this.#home();
    this.float.classList.toggle('settling', smooth && !calm());
    this.#at = { x, y };
    this.float.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    this.#fade();
    // On a phone held upright a note at the bottom would lie on top of it, so it keeps to the other side.
    const p = this.#port, [w, height] = this.#size, low = !this.#wide && p.h > p.w && y + height > p.h - p.room.bottom - 110, left = x + w / 2 < p.w / 2;
    const app = this.float.closest('#app')?.style;
    app?.setProperty('--shy-left', `${low && left ? x + w : 0}px`); app?.setProperty('--shy-right', `${low && !left ? p.w - x : 0}px`);
  }
  #at = { x: 0, y: 0 };

  /** A tap acts, a pull moves the control. */
  #dragging() {
    const el = this.float;
    let from = null, moved = false, hit = null;
    const done = () => { from = null; hit?.classList.remove('lit'); el.classList.remove('dragged'); };
    this.hands = new Hands(el, this.on, {
      down: (t, _, e) => {
        this.wake();
        from = { x: t.clientX, y: t.clientY, ox: this.#at.x, oy: this.#at.y };
        moved = false; hit = e.target.closest('button'); hit?.classList.add('lit');
      },
      move: (t) => {
        const dx = t.clientX - from.x, dy = t.clientY - from.y;
        if (!moved && Math.hypot(dx, dy) < 9) return;
        if (!moved) { moved = true; hit?.classList.remove('lit'); el.classList.remove('settling'); el.classList.add('dragged'); }
        this.#at = { x: from.ox + dx, y: from.oy + dy };
        el.style.transform = `translate3d(${this.#at.x}px, ${this.#at.y}px, 0)`;
      },
      up: (_, __, lifted) => {
        done(); this.wake();
        if (moved) {
          const { top, bottom, corner, w } = this.#home(), far = this.#at.y > (bottom + corner) / 2 - SNAP;
          settings.set('corner', { side: this.#at.x + w / 2 < this.#port.w / 2 ? 'left' : 'right', at: far ? 1 : +clamp((this.#at.y - top) / Math.max(1, bottom - top), 0, 0.99).toFixed(3) });
          this.#settle(true);
        } else if (lifted && hit) hit.click(); // still inside the touch, so the keyboard may open
      },
      // It may have pulled at the control already.
      left: () => { done(); if (moved) this.#settle(true); },
    });
    el.addEventListener('pointerenter', () => this.wake());
  }

  lend(t, ms) { return this.hands.lend(t, ms); }

  // ---- what it shows ----

  update(patch) {
    const before = this.#state;
    this.#state = { ...before, ...patch };
    const { delay } = this.#state;
    this.badge.textContent = delay === null ? '' : String(Math.round(delay));
    this.badge.classList.toggle('slow', delay > SLOW_MS);
    this.menuButton.setAttribute('aria-label', delay === null ? S.menu.open : `${S.menu.open}，${S.menu.delay} ${Math.round(delay)} ${S.menu.ms}`);
    if (!this.isOpen) return;
    if (Object.keys(patch).every((k) => ['delay', 'path', 'stored'].includes(k))) this.#headline();
    else if (this.#page !== 'apps') this.#render(); // nothing of this is on that page, and its tiles have to stay
  }

  // ---- the menu ----

  open(page = 'root') {
    this.#page = page; this.#first = page === 'apps' ? page : 'root';
    this.isOpen = true; this.#newAt = performance.now();
    this.on.opened();
    this.#shape(); this.#render();
    this.scrim.hidden = this.sheet.hidden = false;
    this.sheet.style.transform = '';
    this.menuButton.setAttribute('aria-expanded', 'true');
    void this.sheet.offsetWidth;
    this.root.classList.add('menu-open');
    this.sheet.querySelector('h2')?.focus({ preventScroll: true });
  }

  /** The phone goes into a pocket, and the programs would be those of before. The clipboard is what one leaves for another app. */
  away() { if (this.#page === 'apps') this.close(); }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.switcher.close();
    this.sheet.style.transform = '';
    this.root.classList.remove('menu-open');
    this.menuButton.setAttribute('aria-expanded', 'false');
    this.wake();
    this.on.closed();
    setTimeout(() => { if (!this.isOpen) this.scrim.hidden = this.sheet.hidden = true; }, 340);
  }

  #shape() {
    const p = this.#port;
    if (!p) return;
    const roomy = Math.min(p.w, p.h) > 600;
    this.sheet.dataset.shape = roomy ? 'card' : p.h > p.w ? 'bottom' : 'side';
    this.sheet.dataset.side = settings.get('corner').side;
  }

  /** Swipe the sheet down to put it away. */
  #dismissing() {
    let from = null, y = 0, v = 0, t = 0;
    this.sheet.addEventListener('touchstart', (e) => {
      const p = e.touches[0];
      const down = this.sheet.scrollTop > 0 || e.target.closest('.apps')?.scrollTop > 0;
      from = this.sheet.dataset.shape === 'bottom' && e.touches.length === 1 && !down ? { x: p.clientX, y: p.clientY } : null;
      y = v = 0; t = e.timeStamp;
    }, { passive: true });
    this.sheet.addEventListener('touchmove', (e) => {
      if (!from) return;
      const p = e.touches[0], dy = p.clientY - from.y;
      if (y === 0 && (dy < 6 || Math.abs(p.clientX - from.x) > dy)) return;
      if (e.cancelable) e.preventDefault();
      const next = Math.max(0, dy);
      v = (next - y) / Math.max(1, e.timeStamp - t); t = e.timeStamp; y = next;
      this.sheet.classList.add('dragged');
      this.sheet.style.transform = `translate3d(0, ${y}px, 0)`;
    }, { passive: false });
    const end = () => {
      if (!from) return;
      from = null;
      this.sheet.classList.remove('dragged');
      if (y > 110 || v > 0.6) this.close(); else this.sheet.style.transform = '';
    };
    this.sheet.addEventListener('touchend', end); this.sheet.addEventListener('touchcancel', end);
  }

  #go(page) {
    this.#page = page; this.#newAt = performance.now();
    this.#render();
    const body = this.sheet.querySelector('.page');
    body.classList.add(page === 'root' ? 'from-left' : 'from-right');
    this.sheet.querySelector('h2')?.focus({ preventScroll: true });
  }

  #headline() {
    const { delay, path, stored } = this.#state, el = this.sheet.querySelector('.sub');
    if (!el) return;
    this.sheet.querySelector('.storing').hidden = stored;
    el.replaceChildren(h('span', { text: path === 'lan' ? S.menu.lan : S.menu.direct }));
    if (delay !== null) el.append(h('span', { class: delay > SLOW_MS ? 'slow' : '', text: `${S.menu.delay} ${Math.round(delay)} ${S.menu.ms}` }));
  }

  #render() {
    const root = this.#page === 'root', back = this.#page !== this.#first;
    const title = root ? this.#state.name || S.app : S.menu[this.#page];
    this.sheet.dataset.page = this.#page;
    if (this.#page !== 'apps') this.switcher.close();
    this.sheet.setAttribute('aria-label', title);
    const head = h('header', {}, back && onTap(h('button', { class: 'round small', type: 'button', 'aria-label': S.menu.back }, icon('back')), () => this.#go('root')),
      h('div', { class: 'title' }, h('h2', { text: title, tabindex: '-1' }), root && [h('p', { class: 'sub' }), h('p', { class: 'storing', hidden: true, text: S.menu.storing })]),
      onTap(h('button', { class: 'round small', type: 'button', 'aria-label': S.menu.close }, icon('close')), () => this.close()));
    this.sheet.replaceChildren(h('i', { class: 'grip', 'aria-hidden': 'true' }), head, h('div', { class: 'page' }, this[`page_${this.#page}`]()));
    if (root) this.#headline();
  }

  #tile(name, label, act, extra = {}) { return onTap(h('button', { class: 'tile', type: 'button', ...extra }, icon(name), h('span', { text: label })), act); }

  /** One of several choices; the light slides to the chosen one. */
  #choice(label, options, value, pick, hint) {
    const n = options.findIndex(([v]) => v === value);
    return h('div', { class: 'row' }, h('div', { class: 'row-label' }, h('span', { text: label }), hint && h('small', { text: hint })),
      h('div', { class: 'choice', role: 'radiogroup', 'aria-label': label, css: { '--n': options.length, '--at': Math.max(0, n) } }, h('i', { class: 'thumb' }),
        options.map(([v, text]) => {
          const el = h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === value), text });
          return onTap(el, () => {
            const box = el.parentElement;
            box.style.setProperty('--at', options.findIndex(([o]) => o === v));
            for (const b of box.querySelectorAll('button')) b.setAttribute('aria-checked', String(b === el));
            pick(v);
          });
        })));
  }

  page_root() {
    const m = S.menu, { mode, quality, displays, display, sound } = this.#state;
    const other = displays.filter((d) => !d.main).length;
    let nth = 0;
    const names = displays.map((d) => [d.id, d.main ? m.main : m.other + (other > 1 ? ` ${++nth}` : '')]);
    return [
      h('div', { class: 'tiles' },
        this.#tile('switch', m.apps, () => this.#go('apps'), { onpointerdown: () => this.switcher.ask() }),
        this.#tile('command', m.keys, () => this.#go('keys')),
        this.#tile('clip', m.clip, () => this.#go('clip')),
        this.#tile(sound ? 'sound' : 'mute', m.sound, () => this.on.sound(!this.#state.sound), { 'aria-pressed': String(sound) })),
      this.#choice(m.fingers, [['pad', m.pad], ['touch', m.touch]], mode, (v) => this.on.mode(v), mode === 'pad' ? m.padHint : m.touchHint),
      this.#choice(m.quality, this.#qualities().map((q) => [q, m[q]]), quality, (v) => this.on.quality(v), this.#state.sixty ? null : quality === 'fast' ? m.fastHint : quality === 'best' ? m.bestHint : null),
      ['fast', 'best'].includes(quality) && this.#state.sixty && h('p', { class: 'row-note', text: m.fastBlocked }),
      displays.length > 1 && this.#choice(m.display, names, display, (v) => this.on.display(v)),
      h('footer', {},
        onTap(h('button', { class: 'foot', type: 'button' }, icon('hand'), h('span', { text: m.guide })), () => { this.close(); this.on.guide(); }),
        onTap(h('button', { class: 'foot', type: 'button' }, icon('unlink'), h('span', { text: m.disconnect })), () => { this.close(); this.on.disconnect(); })),
    ];
  }

  /** 120 pictures a second only where the Mac has a screen that shows them. Whoever has chosen it may always go back. */
  #qualities() {
    const { quality, displays, best } = this.#state, rapid = displays.some((d) => d.hz >= 100), all = ['auto', 'sharp', 'smooth', 'save'];
    if (rapid || quality === 'fast') all.push('fast');
    // On a phone the other one shows every pixel already.
    if (best && rapid && Math.min(this.#port?.w ?? 0, this.#port?.h ?? 0) > 600 || quality === 'best') all.push('best');
    return all;
  }

  shoot() { if (this.on.send({ t: 'combo', mods: ['meta', 'shift'], code: 'Digit3' })) this.on.shot(); }

  /** With a real keyboard the menu says which shortcuts there are. */
  real(is) { this.#board = is; }
  #board = false;

  page_apps() {
    const sys = (picture, label, a, then) => this.#tile(picture, label, () => { if (this.on.send({ t: 'sys', a })) then?.(); });
    return [
      this.switcher.open(),
      // Going from screen to screen takes several taps, so the sheet stays.
      h('div', { class: 'tiles' }, sys('left', S.apps.left, 'spaceLeft'), sys('right', S.apps.right, 'spaceRight'), sys('missionControl', S.apps.all, 'missionControl', () => this.close())),
    ];
  }

  page_keys() {
    const sys = SHORTCUTS.system.map(([name, a]) => this.#tile(name === 'prevApp' ? 'left' : name, S.keys[name], () => {
      this.on.send({ t: 'sys', a });
      // Stepping through the apps takes several taps, everything else is wanted once.
      if (!/App$/.test(a)) this.close();
    }));
    const edit = SHORTCUTS.edit.map(([name, mods, code]) => onTap(h('button', { class: 'short', type: 'button' }, h('span', { text: S.keys[name] }),
      h('kbd', { 'aria-hidden': 'true', text: [...mods].reverse().map((x) => SIGN[x]).join('') + code.replace(/^(Key|Digit)/, '') })), () => { this.on.send({ t: 'combo', mods, code }); this.close(); }));
    const own = this.#board && h('p', { class: 'own-keys', text: S.ownKeys });
    return [own, h('div', { class: 'tiles' }, sys), h('div', { class: 'shorts' }, edit)].filter(Boolean);
  }

  page_clip() {
    const c = S.clip, status = h('p', { class: 'clip-status', role: 'status' });
    const card = (from, to, title, text, act) => onTap(h('button', { class: 'clip-card', type: 'button' },
      h('span', { class: 'way', 'aria-hidden': 'true' }, icon(from), icon('forward', 'thin'), icon(to)), h('b', { text: title }), h('small', { text })), act);
    const tell = (text, ...more) => { status.replaceChildren(h('span', { text }), ...more.filter(Boolean)); status.classList.add('on'); };
    return [
      h('div', { class: 'clip-cards' },
        card('phone', 'laptop', c.give, c.giveText, async () => {
          const r = await this.on.give();
          if (r !== 'ok') return tell({ empty: c.emptyHere, refused: c.refused, long: c.long, failed: c.failed }[r]);
          tell(c.given, onTap(h('button', { class: 'text-button', type: 'button', text: c.giveAndPaste }), () => { this.on.send({ t: 'combo', mods: ['meta'], code: 'KeyV' }); this.close(); }));
        }),
        card('laptop', 'phone', c.take, c.takeText, async () => {
          const r = await this.on.take();
          if (r.state === 'failed') return tell(c.failed);
          if (r.state === 'empty') return tell(c.empty);
          const seen = h('q', { text: r.text.length > 90 ? `${r.text.slice(0, 90)}…` : r.text });
          if (r.state === 'ok') return tell(r.cut ? c.cut : c.taken, seen);
          status.replaceChildren(seen, onTap(h('button', { class: 'main-button small', type: 'button', text: c.copy }), async () => { tell(await this.on.copy(r.text) ? r.cut ? c.cut : c.taken : c.failed, seen); }));
          status.classList.add('on');
        })),
      status,
    ];
  }

  get debug() { return { page: this.#page, state: this.#state, at: this.#at }; }
}

return { Controls };
})();

// row.js
const $row_js = (() => {
// The row of open programs: where it lies, who has a place in it, and what a finger on it means. Pure, in points and milliseconds.

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/** The buttons when they lie side by side on a tablet, as in app.css. */
const BUTTONS = { w: 302, h: 66 };

/** Room between the ends of the bar and the first and the last program. */
const INSET = 4;

const NONE = { left: 0, right: 0, bottom: 0 };
const places = (long, [least]) => Math.max(1, Math.floor((long - 2 * INSET) / least));

/** The small bar of iPadOS beside a real keyboard: half its width, and how high it reaches. */
const HELD = { half: 125, high: 66 };

/**
 * Along the bottom, clear of the stripe with which the phone itself goes from app to app. On a phone held sideways the
 * Mac's picture needs the bottom, so the row stands in the free band beside it, opposite the control (`side`).
 * x, y: its middle. long: as long as it may get. most: so many programs. cell: the least and the most one of them takes.
 * docked: the buttons are in the corner.
 * room: what the whole picture leaves free for it, from each edge of the glass.
 */
function berth({ w, h, top, right, bottom, left }, side = 'right', docked = false, held = false) {
  const roomy = Math.min(w, h) > 600;
  if (w > h && !roomy) {
    const at = side === 'left' ? 'right' : 'left', edge = at === 'left' ? left : right, cell = [44, 50];
    const y0 = Math.max(top, 12) + 2, y1 = h - Math.max(bottom + 7, 14), long = y1 - y0;
    return { standing: true, at, thick: 52, long, cell, most: Math.min(8, places(long, cell)), x: at === 'left' ? edge + 32 : w - edge - 32, y: (y0 + y1) / 2, room: { ...NONE, [at]: edge + 64 } };
  }
  const [thick, cell, most, gap] = roomy ? [72, [60, 60], 10, Math.max(bottom + 4, 16)] : [60, [44, 56], 8, bottom ? bottom + 12 : 10];
  // On a tablet the buttons lie in the corner on the same line. The row moves aside as far as it has to.
  const taken = roomy && docked ? Math.max(side === 'left' ? left : right, 16) + BUTTONS.w + 12 : 0;
  // iPadOS puts a small bar of its own in the middle below, as long as a real keyboard is in use. Beside it there is enough room on wide glass.
  if (roomy && held && w > h) {
    const long = Math.min(w / 2 - HELD.half - 16 - Math.max(side === 'left' ? right : left, 16), most * cell[1] + 2 * INSET), x = Math.max(side === 'left' ? right : left, 16) + long / 2;
    return { standing: false, at: 'bottom', thick, long, cell, most: Math.min(most, Math.floor((long - 2 * INSET) / 44)), x: side === 'left' ? w - x : x, y: h - gap - thick / 2, room: { ...NONE, bottom: gap + thick + 8 } };
  }
  const long = Math.min(w - taken - (taken ? 16 : 24), most * cell[1] + 2 * INSET), middle = Math.min(w / 2, w - taken - long / 2);
  return { standing: false, at: 'bottom', thick, long, cell, most: Math.min(most, places(long, cell)), x: side === 'left' ? w - middle : middle, y: h - gap - thick / 2, room: { ...NONE, bottom: gap + thick + 8 } };
}

/**
 * The programs of the row in their order. list: all of them, the one used last first. before: who had a place.
 * waited: the one in front has been there for a while, so that it gets one even without a window.
 *
 * Whoever has a place keeps it. If the one in front needs it, one without a window gets up, else the one that nobody has
 * used for the longest time. The order is that of the Mac's own Dock, so nobody changes places by being used.
 */
function seats(list, before, most, waited = true) {
  const rank = (a) => {
    const had = before.includes(a.id);
    if (a.front && (a.window || had || waited)) return 0;
    return a.window ? (had ? 1 : 3) : had ? 2 : 4;
  };
  return list.filter((a) => rank(a) < 4).sort((a, b) => rank(a) - rank(b)).slice(0, most).sort((a, b) => a.dock - b.dock);
}

const SLIDE = {
  slop: 14,       // a finger that slips less has not moved
  back: 8,        // and one that comes back so near has changed its mind
  lookMs: 350,    // a finger that rests on a program wants to know its name
  tapMs: 700,     // whoever holds longer only looks
  restSlop: 24,   // and has to mean it then
  quickMs: 350,   // so long after it has started it gets one place further at most: a flick is one, however wide
  lean: 8,        // the light shows that there is more to come
  grip: 6,        // beyond the middle between two places, or the choice would tremble there
  cross: 24,      // a flick to the side on a standing row
  away: 90,       // never mind
};

/**
 * One finger on the row. Wherever it lies, it moves the light away from the program that has it now. But whoever has
 * rested until a name came goes on reading: from then on the light is where the finger is.
 */
class Slide {
  phase = 'press';   // press, slide, cross (on a standing row to the side), off (none of ours)
  // Both are to be set from outside, as long as it is a press.
  reading = false;   // the name of the program below it is on the glass
  beyond = 0;        // so many places from the light to where the finger came down
  steps = 0;         // so many places further, the ends not considered
  lean = 0;          // where the light is, in points from where it was
  away = false;
  #x; #y; #t0; #began = 0;
  #along = 0; #side = 0;

  /** cell: from one program to the next. */
  constructor({ cell, standing }, x, y, t) { this.cell = cell; this.standing = standing; this.#x = x; this.#y = y; this.#t0 = t; }

  move(x, y, t) {
    const dx = x - this.#x, dy = y - this.#y;
    [this.#along, this.#side] = this.standing ? [dy, dx] : [dx, dy];
    if (this.phase === 'press') {
      if (Math.hypot(dx, dy) < (t - this.#t0 > SLIDE.tapMs ? SLIDE.restSlop : SLIDE.slop)) return;
      this.phase = Math.abs(this.#along) >= Math.abs(this.#side) || this.standing && this.reading ? 'slide' : this.standing ? 'cross' : 'off';
      if (this.reading) this.steps = Math.round(this.beyond);
      this.#began = t;
    }
    this.look(t);
  }

  /** What it means at this moment: a finger that stays where it is may mean something else a little later. */
  look(t) {
    const { cell } = this, d = this.#along, n = Math.abs(d), side = Math.abs(this.#side);
    if (this.phase === 'cross') {
      this.steps = side >= (this.steps ? SLIDE.slop : SLIDE.cross) ? Math.sign(this.#side) : 0;
      this.lean = this.steps * cell;
    }
    if (this.phase !== 'slide') return;
    this.away = side > SLIDE.away;
    if (!this.reading && t - this.#began < SLIDE.quickMs) {
      this.steps = n < SLIDE.back ? 0 : Math.sign(d);
      this.lean = this.steps ? this.steps * (cell + Math.min(SLIDE.lean, n / 16)) : d;
      return;
    }
    const at = d / cell + (this.reading ? this.beyond : 0);
    if (Math.abs(at - this.steps) > 0.5 + SLIDE.grip / cell) this.steps = Math.round(at);
    this.lean = at * cell;
  }

  /**
   * The finger has gone: 'tap', or so many places. What counts is what could be seen last. But a flick is one by the clock of
   * the finger: a page that stood still for a moment, and heard of its end later, must not make two places of it.
   */
  lift(t) {
    if (this.phase === 'press') return t - this.#t0 <= SLIDE.tapMs ? 'tap' : 0;
    if (t - this.#began < SLIDE.quickMs) this.look(t);
    return this.away ? 0 : this.steps;
  }
}

/** Beyond the ends the light gives way a little, and no further. */
function held(at, end) {
  const x = clamp(at, 0, end), over = at - x;
  return x + Math.sign(over) * 12 * (1 - Math.exp(-Math.abs(over) / 30));
}

return { BUTTONS, INSET, HELD, berth, seats, SLIDE, Slide, held };
})();

// dock.js
const $dock_js = (() => {
// The open programs as a row at the bottom of the glass, in the order of the Mac's Dock: a tap goes to one, a flick to the
// one beside it, a slow slide further. On a phone held sideways the row stands beside the picture.
const { h } = $dom_js;
const { S } = $strings_js;
const { settings } = $settings_js;
const { onFrame, wake: nextFrame } = $loop_js;
const { Hands } = $hands_js;
const { berth, seats, held, Slide, SLIDE, INSET } = $row_js;

const QUIET_MS = 3500;
const STILL_MS = 1000;   // nobody changes places while a finger is there, and a moment longer
const SETTLED_MS = 1000; // a program without a window has to be in front for so long to get a place
const READ_MS = 400;     // a name has to stay so long to be read
const SOON_MS = 500;     // after a tap words are needed only if the Mac takes its time
const BUSY_MS = 700;     // so long the Mac may be on its way from one screen to another
const MISSED_MS = 2000;  // it has heard of the choice, and still shows another program
const TWICE_MS = 400;
const REACH = 14;        // beside a picture still is on it
const PALM = 40;
const EASE_MS = 28;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

class Dock {
  place = null;            // see berth()
  #glass = [0, 0];         // the size of the glass it was made for
  #box = [0, 0, 0, 0];     // the bar on it
  #row = [];               // the programs in it, from left to right or from top to bottom
  #cells = new Map();      // id -> {el, key, face, letter}
  #cell = 0;               // from one to the next
  #front = 0; #since = 0;  // the one in front on the Mac, and since when
  #fresh = true;           // a new visit: whoever was used last has a place
  #want = null;            // {id, at}: chosen here, and the Mac does not show it yet
  #sent = null;            // {id, receipt, at, again}: what the Mac has been asked for. again: and once more whether it is there
  #sorry = 0;              // the program of which the row has said that it did not come
  #slide = null;           // the finger on it
  #under = null;           // the program below that finger
  #from = 0;               // the place the light had when it came
  #spot = 0;               // and where on the row it came down, 0 being the middle of the first place
  #low = false;            // it came from below the bar
  #hot = false;            // it follows close on a stroke that moved the pointer
  #aim = -1;               // the place meant at the moment, none if nothing slides
  #at = 0; #then = 0;      // where the light is while a finger moves it, and when that was
  #tapped = { id: 0, at: -Infinity };
  #wanted = false;
  #picture = [0, 0, 0, 0];
  #told = 0;               // since when there is a name on the glass
  #still = 0; #join = 0; #hold = 0; #soon = 0; #later = 0; #patience = 0; #quiet = 0; #gone = 0; // timers

  /**
   * on: {send(m) -> went, used(), joins(t, touch), fingers(list, what, t), cancel(t),
   *   trackpad() -> is the glass one?, strokes(t) -> has the pointer been moved a moment ago?}
   */
  constructor(root, apps, on) {
    this.apps = apps; this.on = on;
    this.light = h('i', { class: 'light' });
    this.bar = h('div', { class: 'dock-bar' }, this.light);
    this.el = h('div', { class: 'dock', role: 'toolbar', 'aria-label': S.menu.apps, hidden: true }, this.bar);
    this.card = h('div', { class: 'going', 'aria-hidden': 'true', hidden: true });
    root.append(this.el, this.card);
    this.hands = new Hands(this.el, on, {
      down: (c, t) => this.#down(c, t),
      move: (c, t) => this.#move(c, t),
      up: (c, t, lifted) => this.#up(t, lifted),
      left: () => this.#up(0, false),
    }, { wide: true });
    this.el.addEventListener('mousedown', (e) => e.preventDefault());
    this.el.addEventListener('click', ({ target, clientX, clientY }) => { // mouse, keys and VoiceOver
      const id = target.closest('.seat')?.dataset.id, a = id ? this.#row.find((x) => String(x.id) === id) : this.#below(clientX, clientY);
      if (a) this.#tap(a.id);
    });
    this.el.addEventListener('pointerenter', () => this.wake());
    onFrame((now) => this.#frame(now));
  }

  lend(t, ms) { return this.hands.lend(t, ms); }

  // ---- where it is ----

  /** Takes its place and says what the picture has to leave free for it. */
  /** A real keyboard is in use, see HELD. */
  held = false;

  layout(port) {
    const [w, h] = this.#glass, before = this.place;
    // While the phone's keys are up iOS may say that nothing is covered at the bottom.
    if (w === port.w && h === port.h && port.floor < port.h - 1) return before.room;
    const place = berth(port, settings.get('corner').side, settings.get('corner').at === 1, this.held);
    if (before && JSON.stringify([w, h, before]) === JSON.stringify([port.w, port.h, place])) return before.room;
    this.#glass = [port.w, port.h]; this.place = place;
    this.#up(0, false);
    this.el.classList.toggle('standing', place.standing); this.el.classList.toggle('large', place.thick > 60);
    this.el.setAttribute('aria-orientation', place.standing ? 'vertical' : 'horizontal');
    // To a new place it goes at once, and not on a journey across the glass.
    this.el.classList.add('moving'); this.#seat(); void this.el.offsetWidth; this.el.classList.remove('moving');
    if (before && before.at !== place.at) this.el.animate([{ opacity: 0 }, { opacity: 1 }], 260);
    return place.room;
  }

  show(on) {
    this.#wanted = on;
    this.el.hidden = !on || !this.#row.length;
    if (on) this.wake(); else { this.#up(0, false); this.drop(); }
  }

  /** The phone's keys take its place. */
  typing(keys) { this.el.classList.toggle('away', keys); }

  /** On top of the picture it steps back when nobody needs it. Beside it there is no reason to. */
  beside(x, y, w, h) { this.#picture = [x, y, x + w, y + h]; this.#over(); }
  #over() {
    const [x0, y0, x1, y1] = this.#picture, [a, b, c, d] = this.#box;
    this.el.classList.toggle('over', a < x1 && c > x0 && b < y1 && d > y0);
  }

  wake() {
    this.el.classList.remove('quiet');
    clearTimeout(this.#quiet);
    this.#quiet = setTimeout(() => this.el.classList.add('quiet'), QUIET_MS);
  }

  /** The bar is as long as its programs. What takes fingers reaches a little beyond it: one that misses a picture by a hair must not click on the Mac. */
  #arrange() {
    const { standing, thick, long, cell, x, y } = this.place, n = this.#row.length;
    if (!n) return;
    this.#cell = Math.min(cell[1], (long - 2 * INSET) / n);
    const length = n * this.#cell + 2 * INSET, [bw, bh] = standing ? [thick, length] : [length, thick], [w, h] = this.#glass;
    const [x0, y0, x1, y1] = this.#box = [x - bw / 2, y - bh / 2, x + bw / 2, y + bh / 2];
    const [l, t, r, b] = standing ? [x0 - 6, y0 - 6, x1 + 6, y1 + 6] : thick > 60 ? [x0 - REACH, y0 - 4, x1 + REACH, h] : [0, y0 - 4, w, h];
    const put = (el, ...at) => ['left', 'top', 'width', 'height'].forEach((k, i) => { el.style[k] = `${at[i]}px`; });
    put(this.el, l, t, r - l, b - t); put(this.bar, x0 - l, y0 - t, bw, bh);
    this.el.style.setProperty('--cell', `${this.#cell}px`);
    this.#row.forEach((a, i) => { this.#cells.get(a.id).el.style.transform = this.#shift(i * this.#cell); });
    this.#over(); this.#settle();
  }

  #shift(d) { return this.place.standing ? `translate3d(0, ${d}px, 0)` : `translate3d(${d}px, 0, 0)`; }

  // ---- the programs ----

  /** News from the Mac. */
  update() {
    const { list, answered } = this.apps, front = list.find((a) => a.front)?.id ?? 0, sent = this.#sent;
    if (front !== this.#front) {
      this.#front = front; this.#since = performance.now();
      clearTimeout(this.#patience); this.#patience = 0; // the Mac is on its way
    }
    if (front && front === this.#sorry) { this.#sorry = 0; if (!this.#slide) this.#hush(); } // it has come after all
    if (sent && answered >= sent.receipt) {
      if (sent.id === front) this.#arrived(); else if (sent.again) this.#missed(); else this.#patience ||= setTimeout(() => this.#doubt(), MISSED_MS);
    }
    if (this.#slide || this.#still) this.#settle(); else this.#seat();
  }

  #seat() {
    if (!this.place) return;
    const { list } = this.apps, wait = this.#since + SETTLED_MS - performance.now();
    const row = seats(list, this.#fresh ? [] : this.#row.map((a) => a.id), this.place.most, wait <= 0);
    clearTimeout(this.#join);
    if (wait > 0) this.#join = setTimeout(() => { if (!this.#slide && !this.#still) this.#seat(); }, wait);
    if (list.length) this.#fresh = false;
    const stay = new Set(row.map((a) => a.id));
    for (const [id, { el }] of this.#cells) {
      if (stay.has(id)) continue;
      this.#cells.delete(id);
      el.classList.add('gone'); el.disabled = true; setTimeout(() => el.remove(), 260);
    }
    this.#row = row;
    const els = row.map((a) => {
      const cell = this.#cells.get(a.id) ?? this.#add(a);
      if (cell.key !== a.icon) { cell.key = a.icon; this.#dress(cell); }
      cell.el.classList.toggle('empty', !a.window && !a.front);
      return cell.el;
    });
    // Whoever listens or uses keys meets them as they stand.
    els.reduce((last, el) => { if (last.nextElementSibling !== el) last.after(el); return el; }, this.light);
    this.el.hidden = !this.#wanted || !row.length;
    this.#arrange();
  }

  #add({ id, name, icon }) {
    const letter = h('i', { text: [...name.trim()][0] ?? '' }), el = h('button', { class: 'seat', type: 'button', 'data-id': id }, letter), cell = { el, key: icon, face: letter, letter };
    this.#cells.set(id, cell);
    this.#dress(cell);
    el.animate([{ opacity: 0 }, {}], 250);
    return cell;
  }

  /** A picture has come. */
  picture(key) {
    for (const cell of this.#cells.values()) if (cell.key === key) this.#dress(cell);
    if (this.card.dataset.key === key) this.#face(key);
  }

  #dress(cell) {
    const src = this.apps.picture(cell.key), face = src ? h('img', { src, alt: '', draggable: 'false' }) : cell.letter;
    cell.face.replaceWith(face); cell.face = face;
  }

  // ---- the light ----

  /** It shows the one in use, or the one that will be in a moment. */
  #settle() {
    if (this.#aim >= 0) return;
    const id = this.#want?.id ?? this.#front, at = this.#row.findIndex((a) => a.id === id);
    this.light.classList.toggle('on', at >= 0);
    if (at >= 0) { this.#from = at; this.light.style.transform = this.#shift(at * this.#cell); }
    this.#row.forEach((a, i) => {
      const { el } = this.#cells.get(a.id);
      el.setAttribute('aria-label', i === at ? `${a.name}，${S.apps.inUse}` : a.name); el.setAttribute('aria-pressed', String(i === at));
    });
  }

  #frame(now) {
    const s = this.#slide;
    if (!s || this.#aim < 0) return false;
    s.look(now);
    const last = this.#row.length - 1, to = held(this.#from * this.#cell + (s.away ? 0 : s.lean), last * this.#cell);
    this.#at += (to - this.#at) * (1 - Math.exp(-Math.max(0, now - this.#then) / EASE_MS)); this.#then = now;
    this.light.style.transform = this.#shift(this.#at);
    this.#point(s.away ? this.#from : clamp(this.#from + s.steps, 0, last), s.away);
    return true;
  }

  /** The program one gets if the finger leaves now. */
  #point(i, away) {
    if (i !== this.#aim) this.#row.forEach((a, j) => this.#cells.get(a.id).el.classList.toggle('aimed', i === j));
    this.#aim = i;
    const a = this.#row[i];
    if (away) this.#hush(); else if (i !== this.#from || !this.card.hidden && this.card.dataset.id !== String(a.id)) this.#tell(a);
  }

  // ---- fingers ----

  /** From the beginning of the bar. */
  #along(x, y) { return this.place.standing ? y - this.#box[1] : x - this.#box[0]; }

  /** The program there, if one stands in the row. */
  #below(x, y) {
    const at = this.#along(x, y) - INSET, n = this.#row.length;
    if (at < -REACH || at > n * this.#cell + REACH || !this.place.standing && y > this.#box[3] + REACH) return null;
    return this.#row[clamp(Math.floor(at / this.#cell), 0, n - 1)];
  }

  #down({ clientX: x, clientY: y, radiusX = 0, radiusY = 0 }, t) {
    if (Math.max(radiusX, radiusY) > PALM) return;
    this.wake();
    clearTimeout(this.#still); this.#still = 0;
    this.#slide = new Slide({ cell: this.#cell, standing: this.place.standing }, x, y, t);
    this.#low = y > this.#box[3]; this.#hot = !this.#low && this.on.strokes(t);
    this.#spot = (this.#along(x, y) - INSET) / this.#cell - 0.5;
    const a = this.#under = this.#below(x, y);
    if (!a) return;
    this.#cells.get(a.id).el.classList.add('lit');
    this.#hold = setTimeout(() => { this.#slide.reading = true; this.#tell(a); this.#hold = setTimeout(() => this.#unlight(), SLIDE.tapMs - SLIDE.lookMs); }, SLIDE.lookMs);
  }

  #move(c, t) {
    const s = this.#slide, before = s?.phase;
    if (!s || before === 'off') return;
    if (before === 'press') s.beyond = clamp(this.#spot, 0, this.#row.length - 1) - this.#from;
    s.move(c.clientX, c.clientY, t);
    if (before !== 'press') return nextFrame();
    if (s.phase === 'press') return;
    // Up from the row, or right after a stroke above it: this is about the pointer, and the trackpad has only become a little shorter.
    if (s.phase === 'off' ? this.on.trackpad() && !this.#low : this.#hot) { this.#up(0, false); return this.hands.handOver(c, t); }
    this.#unlight();
    if (s.phase === 'off') return this.#hush();
    clearTimeout(this.#soon);
    const now = new DOMMatrixReadOnly(getComputedStyle(this.light).transform);
    this.#at = this.place.standing ? now.m42 : now.m41; this.#then = performance.now();
    this.#aim = this.#from;
    this.el.classList.add('sliding'); this.light.classList.add('on');
    nextFrame();
  }

  #up(t, lifted) {
    const s = this.#slide, under = this.#under;
    if (!s) return;
    this.#unlight();
    const what = lifted ? s.lift(t) : 0, goal = this.#row[clamp(this.#from + what, 0, this.#row.length - 1)];
    this.#slide = null; this.#under = null; this.#aim = -1;
    this.el.classList.remove('sliding');
    for (const { el } of this.#cells.values()) el.classList.remove('aimed');
    this.wake();
    clearTimeout(this.#still);
    this.#still = setTimeout(() => { this.#still = 0; this.#seat(); }, STILL_MS);
    if (what === 'tap') { if (under) this.#tap(under.id); }
    else if (what && goal && goal !== this.#row[this.#from]) this.#choose(goal, true);
    else { this.#hush(); this.#settle(); }
  }

  #unlight() { clearTimeout(this.#hold); if (this.#under) this.#cells.get(this.#under.id)?.el.classList.remove('lit'); }

  #tap(id) {
    const now = performance.now(), last = this.#tapped, a = this.#row.find((x) => x.id === id);
    if (!a || id === last.id && now - last.at < TWICE_MS) return; // somebody in a hurry
    this.#tapped = { id, at: now };
    this.#choose(a, !this.card.hidden);
  }

  // ---- the choice ----

  /** Also the one in front: its window may be closed, or put aside. told: its name is on the glass already. */
  #choose(a, told) {
    const now = performance.now(), wait = this.#sent ? this.#sent.at + BUSY_MS - now : 0;
    this.#want = { id: a.id, at: now }; this.#sorry = 0;
    clearTimeout(this.#later); clearTimeout(this.#soon);
    if (told) this.#tell(a); else { this.#hush(); if (a.id !== this.#front) this.#soon = setTimeout(() => this.#tell(a), SOON_MS); }
    // The Mac takes its time from screen to screen. Whoever goes on quickly gets there without a stop at each of those between.
    if (wait > 0) this.#later = setTimeout(() => this.#go(), wait); else this.#go();
    this.#settle();
    this.on.used();
  }

  #go() {
    const { id } = this.#want, went = this.on.send({ t: 'app', id });
    clearTimeout(this.#patience); this.#patience = 0;
    this.#sent = went ? { id, receipt: this.apps.asked, at: performance.now() } : null;
    // The line is down. In the middle of the picture it says so, and the light stays where it is until the line is back.
    if (!went) { clearTimeout(this.#soon); this.#hush(); }
  }

  /** What the Mac was asked for last is in front. */
  #arrived() {
    const { id } = this.#sent, { id: wanted, at } = this.#want, since = Math.max(at, this.#told);
    this.#sent = null;
    clearTimeout(this.#later); clearTimeout(this.#patience); this.#patience = 0;
    if (id !== wanted) return this.#go();
    this.#want = null;
    clearTimeout(this.#soon);
    if (!this.#slide) this.#hush(Math.max(0, READ_MS - (performance.now() - since)));
  }

  /** The Mac should be there by now. Before the row says that it is not, it asks once more: the line may be dead, and then nobody knows. */
  #doubt() {
    this.#patience = 0;
    if (this.#sent) Object.assign(this.#sent, { receipt: this.apps.ask(), again: true });
  }

  #missed() {
    const a = this.#row.find((x) => x.id === this.#want.id);
    this.drop();
    if (a && !this.#slide) { this.#tell(a, S.apps.missed); this.#sorry = a.id; this.#hush(2200); }
  }

  /** A new visit. id: the choice that has been sent once more, and the question right behind it. */
  resume(id, receipt) {
    this.#fresh = true;
    if (!this.#want || !id) return this.drop();
    clearTimeout(this.#patience); this.#patience = 0;
    this.#sent = { id, receipt, at: performance.now() };
  }

  /** Something else is chosen elsewhere, the Mac has said why it does not go there, or the phone goes into a pocket. */
  drop() {
    for (const timer of [this.#soon, this.#later, this.#patience]) clearTimeout(timer);
    this.#patience = 0; this.#want = this.#sent = null; this.#sorry = 0;
    if (!this.#slide) this.#hush();
    if (this.place) this.#settle();
  }

  // ---- its name, over the picture: the row itself is below the finger ----

  #tell({ id, name, icon }, text = '') {
    clearTimeout(this.#gone);
    const { card } = this;
    if (card.dataset.id === String(id) && card.classList.contains('on') && card.lastChild.textContent === text) return;
    if (card.dataset.id !== String(id)) {
      card.dataset.id = id; card.dataset.key = icon;
      card.replaceChildren(h('i', { text: [...name.trim()][0] ?? '' }), h('span', { text: name }), h('small'));
      this.#face(icon);
    }
    card.lastChild.textContent = text;
    if (!card.classList.contains('on')) this.#told = performance.now();
    card.hidden = false;
    void card.offsetWidth;
    card.classList.add('on');
  }

  #face(icon) { const src = this.apps.picture(icon); if (src) this.card.firstChild.replaceWith(h('img', { src, alt: '' })); }

  #hush(ms = 0) {
    clearTimeout(this.#gone);
    if (this.card.hidden) return;
    const off = () => { this.card.classList.remove('on'); this.#gone = setTimeout(() => { this.card.hidden = true; }, 180); };
    if (ms) this.#gone = setTimeout(off, ms); else off();
  }

  /** For tests. */
  get debug() { return { row: this.#row.map((a) => a.name), at: this.#from, front: this.#front, want: this.#want?.id ?? 0, sent: this.#sent?.id ?? 0, box: this.#box, cell: this.#cell, aim: this.#aim }; }
}

return { Dock };
})();

// vault.js
const $vault_js = (() => {
// What the phone remembers for good: the pairing with the Mac. Keys are stored as CryptoKey objects that no
// script, this one included, can read. Next to it, the pictures of the Mac's programs.
const NAME = 'suishen', STORE = 'kv';
const LIMIT_MS = 1500;                // Safari has been seen to leave a request open for ever
const PAUSES = [0, 300, 1000, 2500];  // before each try to read

const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

function database() {
  return new Promise((ok, no) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
    r.onblocked = () => no(new Error('blocked'));
  });
}

const run = (mode, work) => Promise.race([access(mode, work), new Promise((_, no) => setTimeout(no, LIMIT_MS, new Error('no answer')))]);

async function access(mode, work) {
  const db = await database();
  try {
    return await new Promise((ok, no) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => ok(req?.result);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  } finally { db.close(); }
}

/**
 * {id, root: CryptoKey, mac: name, at}, or undefined if the storage has answered that nothing is there. A storage that
 * cannot say is asked again, and in the end that is an error: away from home nobody can pair anew.
 */
async function loadPairing() {
  for (const ms of PAUSES) {
    await pause(ms);
    try {
      const p = await run('readonly', (s) => s.get('pairing'));
      if (p === undefined || p?.root) return p; // anything else has lost its key on the way out of the storage
    } catch { /* once more */ }
  }
  throw new Error('unreadable');
}
const savePairing = (p) => run('readwrite', (s) => s.put(p, 'pairing'));
const forgetPairing = () => run('readwrite', (s) => s.delete('pairing'));

/** Map of key to PNG in base64, all in one record. Whoever asks can do without. */
const loadPictures = () => run('readonly', (s) => s.get('pictures'));
const savePictures = (p) => run('readwrite', (s) => s.put(p, 'pictures'));

/** Ask once that iOS never clears this data to save space. */
const keepForGood = () => navigator.storage?.persist?.().catch(() => false);

return { loadPairing, savePairing, forgetPairing, loadPictures, savePictures, keepForGood };
})();

// apps.js
const $apps_js = (() => {
// The programs that are open on the Mac, and their pictures. A Mac that knows nothing of this never answers.
const { fromB64 } = $crypto_js;
const { loadPictures, savePictures } = $vault_js;

const PATIENCE_MS = 3000; // a picture that does not come is left out for this visit
const SAVE_MS = 800;      // after the last new picture
const KEPT = 200;
const PNG = 'iVBORw0KGgo';

class Apps {
  list = [];              // {id, name, icon, front, dock, window}, the one used last first. dock: its place in the Mac's own Dock
  answered = 0;           // the question that `list` answers. After the first one the Mac tells of every change by itself
  asked = 0;
  #urls = new Map();      // key -> blob: URL
  #kept = null;           // key -> PNG in base64, as in the storage, the one used last at the end
  #opening = null;
  #without = new Set();
  #waiting = '';
  #may = false;           // the picture of the screen comes first
  #timer = 0;
  #saving = 0;

  /** on: {send(m), list(), picture(key)} */
  constructor(on) { this.on = on; }

  /** A new connection: whatever was on its way is lost. */
  begin() { clearTimeout(this.#timer); this.#waiting = ''; this.#may = false; this.#without.clear(); }

  /** The screen can be seen. From now on the pictures may come. */
  fetch() { if (!this.#may) { this.#may = true; this.#fetch(); } }

  /** Returns the number of the question. */
  ask() { this.on.send({ t: 'apps', id: ++this.asked }); return this.asked; }

  /** A blob: URL, the only kind of picture the page's own rules allow besides its files. */
  picture(key) { return this.#urls.get(key); }

  /** Answer to `apps`, and every change after it with the same number. */
  heard({ id, list }) {
    if (!Array.isArray(list) || !(id >= this.answered && id > 0 && id <= this.asked)) return;
    const seen = new Set();
    this.list = list.filter((a) => Number.isInteger(a?.id) && typeof a.name === 'string' && !seen.has(a.id) && seen.add(a.id)).slice(0, 40)
      .map((a) => ({ id: a.id, name: a.name, icon: /^[\w.-]{1,64}$/.test(a.icon) ? a.icon : '', front: a.front === true,
        dock: Number.isInteger(a.dock) ? a.dock : a.id, window: a.window !== false }));
    this.answered = id;
    this.on.list();
    this.#fetch();
  }

  /** Answer to `icon`. */
  came({ key, png }) {
    if (!this.#kept || typeof key !== 'string' || typeof png !== 'string' || !png.startsWith(PNG)) return;
    if (this.#show(key, png)) {
      this.#kept.set(key, png);
      while (this.#kept.size > KEPT) this.#kept.delete(this.#kept.keys().next().value);
      clearTimeout(this.#saving);
      this.#saving = setTimeout(() => savePictures(this.#kept).catch(() => { /* asked for again next time */ }), SAVE_MS);
    }
    if (key === this.#waiting) { this.#waiting = ''; clearTimeout(this.#timer); this.#fetch(); }
  }

  #show(key, png) {
    if (this.#urls.has(key)) return false;
    try { this.#urls.set(key, URL.createObjectURL(new Blob([fromB64(png)], { type: 'image/png' }))); } catch { return false; }
    this.on.picture(key);
    return true;
  }

  /** What is missing of the present list: from the phone's storage, else from the Mac, one after the other. */
  async #fetch() {
    if (!this.#kept) await (this.#opening ??= loadPictures().catch(() => null).then((p) => { this.#kept = p instanceof Map ? p : new Map(); }));
    for (const { icon } of this.list) {
      const png = this.#kept.get(icon);
      if (png && this.#show(icon, png)) { this.#kept.delete(icon); this.#kept.set(icon, png); }
    }
    if (this.#waiting || !this.#may) return;
    const next = this.list.find((a) => a.icon && !this.#urls.has(a.icon) && !this.#without.has(a.icon));
    if (!next || !this.on.send({ t: 'icon', key: next.icon })) return;
    this.#waiting = next.icon;
    this.#timer = setTimeout(() => { this.#without.add(this.#waiting); this.#waiting = ''; this.#fetch(); }, PATIENCE_MS);
  }
}

return { Apps };
})();

// clipboard.js
const $clipboard_js = (() => {
// Text in both directions, always started by a tap: iOS lets a page touch the clipboard only then.
const MAX = 250_000;            // bytes; browsers send at most 256 KB in one message
const PATIENCE_MS = 8000;

const size = (text) => new Blob([JSON.stringify(text)]).size;

class Clipboard {
  #waiting = new Map();
  #id = 0;

  constructor(send) { this.send = send; }

  /** Phone to Mac. iOS shows its own small "Paste" button, which is the permission. */
  async give() {
    let text;
    try { text = await navigator.clipboard.readText(); } catch { return 'refused'; }
    return text ? this.put(text) : 'empty';
  }

  put(text) { return size(text) > MAX ? 'long' : this.send({ t: 'clipSet', text }) ? 'ok' : 'failed'; }

  #ask() {
    const id = ++this.#id;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => { this.#waiting.delete(id); no(new Error('late')); }, PATIENCE_MS);
      this.#waiting.set(id, (m) => { clearTimeout(timer); this.#waiting.delete(id); ok(m); });
      if (!this.send({ t: 'clipGet', id })) { clearTimeout(timer); this.#waiting.delete(id); no(new Error('offline')); }
    });
  }

  answer(m) { this.#waiting.get(m.id)?.(m); }

  /**
   * Mac to phone. The write has to start inside the tap, before the text is here, so it gets a promise.
   * Resolves with {state, text}; state 'tap' means that one more tap is needed to copy.
   */
  async take() {
    const answer = this.#ask();
    const blob = answer.then((m) => new Blob([m.text ?? ''], { type: 'text/plain' }));
    blob.catch(() => {});
    let written = null;
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      try { written = navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]).then(() => true, () => false); } catch { /* next tap */ }
    }
    let m;
    try { m = await answer; } catch { return { state: 'failed' }; }
    if (!m.text) return { state: 'empty' };
    const state = await written ? 'ok' : 'tap';
    return { state, text: m.text, cut: !!m.cut };
  }

  async copy(text) { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } }
}

return { Clipboard };
})();

// sound.js
const $sound_js = (() => {
// The Mac's sound, in its own element so that it can never hold the picture back. Off until asked for.
class Sound {
  on = false;
  #track = null;
  #el = null;

  /** send(message); blocked() when the browser wants another tap first */
  constructor(send, blocked) { this.send = send; this.blocked = blocked; }

  attach(track) { this.#track = track; if (this.on) this.#start(); }

  /** Call it inside the tap. */
  set(on) {
    this.on = on;
    if (on) this.#start(); else this.#stop();
  }

  #start() {
    if (!this.#track) return;
    if (!this.#el) { this.#el = new Audio(); this.#el.autoplay = true; }
    // Somebody who switches sound on wants to hear it, also with the ring switch on silent.
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older iOS */ }
    this.#el.srcObject = new MediaStream([this.#track]);
    this.#el.play().catch((e) => { if (this.on && e.name === 'NotAllowedError') this.blocked(); });
    this.send({ t: 'audio', on: true });
  }

  #stop() {
    this.#el?.pause();
    if (this.#el) this.#el.srcObject = null;
    try { if (navigator.audioSession) navigator.audioSession.type = 'auto'; } catch { /* older iOS */ }
    this.send({ t: 'audio', on: false });
  }

  retry() { if (this.on) this.#start(); }
}

return { Sound };
})();

// screens.js
const $screens_js = (() => {
// Everything that is said before, between and instead of the picture.
const { h, s, onTap, lines, say } = $dom_js;
const { icon } = $icons_js;
const { S } = $strings_js;
const { isPad } = $words_js;

const GRAPHIC = { absent: 'moon', offline: 'offline', unasked: 'wall', blocked: 'wall', strict: 'wall', sealed: 'wall', paused: 'pause', refused: 'pause', clock: 'clock' };

/** Phone and Mac with a line between them that shows how far the connection has come. */
function linkGraphic() {
  return h('div', { class: 'link', 'aria-hidden': 'true' }, icon('phone', 'end'),
    s('svg', { class: 'wire', viewBox: '0 0 72 12' }, s('path', { d: 'M4 6h64', class: 'rail' }), s('path', { d: 'M4 6h64', class: 'flow' })),
    icon('laptop', 'end'));
}

class Screens {
  shown = '';
  #sig = '';

  constructor(root, stage) {
    this.root = root; this.stage = stage;
    this.frame = h('div', { class: 'outline', 'aria-hidden': 'true' }, h('i', { class: 'sheen' }));
    this.body = h('div', { class: 'words' });
    this.el = h('section', { class: 'screen', hidden: true }, this.frame, this.body);
    this.pill = h('div', { class: 'pill', role: 'status', hidden: true }, h('i', { class: 'spinner' }), h('span'));
    this.toast = h('div', { class: 'toast', role: 'status', hidden: true });
    this.go = h('div', { class: 'go', hidden: true });
    root.append(this.el, this.pill, this.go, this.toast);
  }

  /** Puts the outline exactly where the picture will be, so that nothing jumps when it comes. */
  place(camera) {
    const f = camera.fit(), { w, h: H } = camera.disp, p = camera.port, st = this.el.style;
    st.setProperty('--x', `${f.ox}px`); st.setProperty('--y', `${f.oy}px`);
    st.setProperty('--w', `${w * f.s}px`); st.setProperty('--h', `${H * f.s}px`);
    this.el.classList.toggle('tall', p.h > p.w);
    this.el.classList.toggle('roomy', Math.min(p.w, p.h) > 600);
    const mid = camera.atFit && p.h > p.w ? f.oy + H * f.s / 2 : (p.top + Math.min(p.floor, p.h - (p.room?.bottom ?? 0))) / 2;
    this.root.style.setProperty('--mid', `${mid}px`);
    this.root.style.setProperty('--floor', `${p.h - p.floor}px`);
    this.root.style.setProperty('--row', `${p.room?.bottom ?? 0}px`);
  }

  #show(name, sig, build, { outline = false } = {}) {
    if (this.shown === name && this.#sig === sig) return;
    const fresh = this.shown !== name;
    this.shown = name; this.#sig = sig;
    this.el.dataset.kind = name;
    this.el.classList.toggle('with-outline', outline);
    this.body.replaceChildren(...build().filter(Boolean));
    if (fresh) { this.body.classList.remove('enter'); void this.body.offsetWidth; this.body.classList.add('enter'); }
    this.el.classList.remove('leaving');
    this.el.hidden = false;
  }

  hide() {
    if (!this.shown) return;
    this.shown = ''; this.#sig = '';
    this.el.classList.add('leaving');
    setTimeout(() => { if (!this.shown) this.el.hidden = true; }, 260);
  }

  /** phase: starting, saving, seeking, joining, ready */
  starting(phase) {
    clearTimeout(this.longTimer);
    const long = S[`${phase}Long`];
    if (long) this.longTimer = setTimeout(() => { if (this.shown === 'start') this.#phase(long); }, 4500);
    if (this.shown === 'start') { // keep the moving parts moving
      if (this.body.dataset.phase !== phase) this.#phase(S[phase]);
      this.body.dataset.phase = phase;
      return;
    }
    this.body.dataset.phase = phase;
    this.#show('start', 'start', () => [linkGraphic(), h('p', { class: 'phase', role: 'status', text: S[phase] })], { outline: true });
  }

  #phase(text) {
    const t = this.body.querySelector('.phase');
    if (t.textContent === text) return;
    t.textContent = text;
    t.classList.remove('enter'); void t.offsetWidth; t.classList.add('enter');
  }

  #page({ graphic, title, text, tips = [], button, note, wait, link }) {
    return [
      graphic && h('div', { class: 'graphic', 'aria-hidden': 'true' }, typeof graphic === 'string' ? icon(graphic) : graphic),
      h('h1', { text: title }),
      text && h('p', { class: 'text' }, lines(text)),
      tips.length > 0 && h('ul', { class: 'tips' }, tips.map((t) => h('li', { text: t }))),
      button && onTap(h('button', { class: 'main-button', type: 'button', text: button[0] }), button[1]),
      wait && h('p', { class: 'wait' }, h('i', { class: 'spinner' }), h('span', { text: wait })),
      note && h('p', { class: 'note', text: note }),
      link && onTap(h('button', { class: 'text-button', type: 'button', text: link[0] }), link[1]),
    ];
  }

  trouble(kind, retry) {
    const t = S.trouble[kind] ?? S.trouble.absent;
    if (this.shown !== 'trouble' || this.#sig !== kind) say(t.title);
    this.#show('trouble', kind, () => this.#page({ graphic: GRAPHIC[kind] ?? 'moon', ...t, button: [S.retry, retry], note: S.stillTrying }));
  }

  card(name, graphic, t, act) { this.#show(name, name, () => this.#page({ graphic, ...t, button: t.button && [t.button, act] })); }

  // ---- pairing ----

  /** step: busy, code (the six digits), done */
  pairing(step, code = '') {
    const t = S.pair, halves = [code.slice(0, 3), code.slice(3)], spoken = halves.map((d) => d.split('').join(' ')).join('，');
    this.#show('pair', step + code, () => [
      h('div', { class: `pair-link ${step}` }, linkGraphic()),
      h('h1', { text: step === 'busy' ? t.hello : t[step] }),
      step === 'busy' && h('p', { class: 'text' }, lines(t.helloText)),
      step === 'code' && h('div', { class: 'digits', role: 'img', 'aria-label': spoken }, halves.map((d) => h('b', { text: d }))),
      step === 'code' && h('p', { class: 'text' }, lines(t.codeText)),
      step !== 'done' && h('p', { class: 'wait' }, h('i', { class: 'spinner' }), h('span', { text: step === 'busy' ? t.busy : t.waiting })),
      step === 'code' && h('p', { class: 'note' }, lines(t.where)),
    ]);
    if (step === 'code') say(`${t.code}：${spoken}`);
  }

  /** text: what the Mac says about it. */
  pairProblem(kind, text, again) {
    const t = S.pair;
    this.#show('pair-problem', kind + text, () => this.#page({
      graphic: kind === 'danger' ? 'warn' : kind === 'late' || kind === 'busy' || kind === 'clock' ? 'clock' : kind === 'denied' ? 'pause' : 'laptop',
      title: kind === 'busy' ? t.notNow : t[kind], text: text || t[`${kind}Text`], button: [t.again, again],
    }));
  }

  install(here) {
    const t = S.install, steps = isPad(navigator.userAgent, navigator.maxTouchPoints) ? t.stepsPad : t.steps;
    this.#show('install', 'install', () => [
      h('div', { class: 'graphic', 'aria-hidden': 'true' }, icon('plusBox')),
      h('h1', { text: t.title }), h('p', { class: 'text' }, lines(t.text)),
      h('ol', { class: 'steps' }, steps.map(([mark, text]) => h('li', {}, icon(mark), h('span', { text })))),
      onTap(h('button', { class: 'text-button', type: 'button', text: t.here }), here),
      h('p', { class: 'note', text: t.warning }),
    ]);
  }

  // ---- over the picture ----

  /** Somebody is reading something else. */
  get busy() { return !!this.shown || [this.toast, this.pill, this.go].some((el) => !el.hidden); }

  wait(text) {
    clearTimeout(this.pillTimer);
    if (text) { this.pill.lastChild.textContent = text; this.pill.hidden = false; requestAnimationFrame(() => this.pill.classList.add('on')); }
    else { this.pill.classList.remove('on'); this.pillTimer = setTimeout(() => { this.pill.hidden = true; }, 220); }
  }

  /** Low Power Mode: the browser wants a tap before it plays. */
  tapToGo(act) {
    if (!act) { this.go.hidden = true; return; }
    this.go.replaceChildren(onTap(h('button', { class: 'go-button', type: 'button' }, h('span', { class: 'disc' }, icon('play')), h('b', { text: S.tapToGo }), h('small', { text: S.tapToGoWhy })), act));
    this.go.hidden = false;
  }

  note(text, { ms = 2600, act = null } = {}) {
    clearTimeout(this.toastTimer);
    const el = this.toast;
    el.replaceChildren(act ? onTap(h('button', { type: 'button', text }), () => { act(); this.note(''); }) : h('span', { text }));
    el.classList.toggle('active', !!act);
    if (!text) { el.classList.remove('on'); this.toastTimer = setTimeout(() => { el.hidden = true; }, 240); return; }
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('on'));
    if (ms) this.toastTimer = setTimeout(() => this.note(''), ms);
  }
}

return { Screens };
})();

// art.js
const $art_js = (() => {
// Moving drawings for the gesture guide. All motion is in css/app.css, so it stops with "reduce motion".
const { h, s } = $dom_js;

let serial = 0;
const finger = (n, x, y) => s('g', { class: `finger f${n}` }, s('circle', { cx: x, cy: y, r: 17, class: 'halo' }), s('circle', { cx: x, cy: y, r: 10.5, class: 'tip' }));
const arrow = (x, y) => s('g', { class: 'arrow' }, s('path', { transform: `translate(${x} ${y})`, d: 'M0 0v11.4l2.6-2.5 1.75 4.05 1.95-.85-1.7-3.95h3.6Z' }));
const ring = (x, y, cls = '') => s('circle', { cx: x, cy: y, r: 9, class: `click ${cls}` });
const bars = (x, y, widths, gap = 7) => widths.map((w, i) => s('rect', { x, y: y + i * gap, width: w, height: 2.6, rx: 1.3, class: 'bar-line' }));

/** Content that scrolls inside a window. */
function scrolling(x, y, w, hh, ...inside) {
  const id = `win${++serial}`;
  return [s('defs', {}, s('clipPath', { id }, s('rect', { x, y: y + 8.6, width: w, height: hh - 8.6 }))), s('g', { 'clip-path': `url(#${id})` }, s('g', { class: 'list' }, ...inside))];
}

function window_(x, y, w, hh, cls, ...inside) {
  return s('g', { class: `win ${cls}` }, s('rect', { x, y, width: w, height: hh, rx: 4, class: 'win-body' }),
    s('path', { d: `M${x} ${y + 8}h${w}`, class: 'win-line' }), [0, 1, 2].map((i) => s('circle', { cx: x + 5 + i * 4, cy: y + 4.1, r: 1.1, class: 'win-dot' })), ...inside);
}

function menu(x, y) {
  return s('g', { class: 'popup' }, s('rect', { x, y, width: 30, height: 29, rx: 3.5, class: 'menu-body' }), bars(x + 5, y + 5.5, [18, 14, 20, 12], 6));
}

function keys(x = 86, width = 108) {
  const row = (y, n, x0, w) => Array.from({ length: n }, (_, i) => s('rect', { x: x0 + i * (w + 2.2), y, width: w, height: 9, rx: 2 }));
  return s('g', { class: 'soft-keys' }, s('rect', { x, y: 176, width, height: 72, class: 'key-bed' }),
    row(182, 10, 89.5, 8), row(194, 9, 94.6, 8), row(206, 7, 104.8, 8), s('rect', { x: 113, y: 218, width: 54, height: 9, rx: 2 }));
}

/** Phone with the Mac's screen in its upper part. */
function phone(name, screen, fingers, over = []) {
  const id = `clip${++serial}`, glass = `glass${serial}`;
  return s('svg', { viewBox: '60 0 160 256', class: `art art-${name}` },
    s('defs', {}, s('clipPath', { id }, s('rect', { x: 86, y: 30, width: 108, height: 70, rx: 2.5 })),
      s('clipPath', { id: glass }, s('rect', { x: 84, y: 8, width: 112, height: 240, rx: 18 }))),
    s('rect', { x: 82, y: 6, width: 116, height: 244, rx: 20, class: 'body' }),
    s('rect', { x: 126, y: 13, width: 28, height: 8, rx: 4, class: 'island' }),
    s('rect', { x: 86, y: 30, width: 108, height: 70, rx: 2.5, class: 'desk' }),
    s('g', { 'clip-path': `url(#${id})` }, s('g', { class: 'scene' }, screen)),
    s('g', { 'clip-path': `url(#${glass})` }, over), fingers);
}

/** Tablet that shows only the Mac's screen. */
function tablet(name, screen, fingers, over = []) {
  const id = `clip${++serial}`;
  return s('svg', { viewBox: '0 0 280 200', class: `art art-${name}` },
    s('defs', {}, s('clipPath', { id }, s('rect', { x: 18, y: 14, width: 244, height: 172, rx: 8 }))),
    s('rect', { x: 12, y: 8, width: 256, height: 184, rx: 14, class: 'body' }),
    s('rect', { x: 18, y: 14, width: 244, height: 172, rx: 8, class: 'desk' }),
    s('g', { 'clip-path': `url(#${id})` }, s('g', { class: 'scene' }, screen), over), fingers);
}

/** The row of programs, with the light on the one in front. */
const row = (x, y, k = 1) => s('g', { transform: `translate(${x} ${y}) scale(${k})` },
  s('rect', { width: 98, height: 20, rx: 7, class: 'row-bar' }), s('rect', { x: 2, y: 2, width: 16, height: 16, rx: 4.8, class: 'row-light' }),
  [0, 1, 2, 3, 4].map((i) => s('rect', { x: 4.5 + 19.5 * i, y: 4.5, width: 11, height: 11, rx: 3, class: `row-tile r${i}` })));

/** Two programs in full screen, side by side. */
const screens = (x, y, w, hh, k) => s('g', { class: 'screens' },
  s('rect', { x, y, width: w, height: hh, class: 'win-body' }), bars(x + 10 * k, y + 14 * k, [52, 40, 60, 34, 48].map((n) => n * k), 9 * k),
  s('g', { transform: `translate(${w + 6 * k} 0)` }, s('rect', { x, y, width: w, height: hh, class: 'other' }),
    [0, 1, 2, 3, 4, 5].map((i) => s('rect', { x: x + (12 + i % 3 * 30) * k, y: y + (12 + Math.floor(i / 3) * 26) * k, width: 24 * k, height: 20 * k, rx: 3 * k, class: 'other-tile' }))));

const listing = (x, y, n) => bars(x, y, Array.from({ length: n }, (_, i) => [30, 24, 34, 18, 28][i % 5]), 7);
const wideListing = (x, y, n) => bars(x, y, Array.from({ length: n }, (_, i) => [92, 74, 104, 58, 86][i % 5]), 11);

const ART = {
  move: () => phone('move', [window_(98, 42, 52, 38, '', bars(104, 56, [34, 26, 38])), arrow(118, 52)], finger(1, 118, 168)),
  tap: () => phone('tap', [window_(93, 38, 46, 36, '', bars(98, 52, [30, 22])), window_(144, 36, 44, 56, 'opened', bars(149, 50, [32, 24, 34, 20, 28])), menu(114, 62), ring(113, 61), arrow(113, 61)],
    [finger(1, 128, 176), finger(2, 156, 170)]),
  scroll: () => phone('scroll', window_(104, 38, 72, 78, '', scrolling(104, 38, 72, 78, listing(112, 53, 14))), [finger(1, 126, 180), finger(2, 156, 172)]),
  drag: () => phone('drag', [window_(94, 42, 50, 34, 'moved', bars(100, 56, [32, 24])), s('g', { class: 'arrow-drag' }, arrow(112, 45))],
    [finger(1, 118, 176), finger(2, 141, 164), finger(3, 164, 172)], keys()),
  point: () => tablet('point', [window_(46, 40, 78, 56, '', bars(56, 58, [52, 40, 58], 10)), window_(136, 66, 92, 74, 'opened', bars(146, 84, [64, 50, 72, 40], 11)), ring(84, 72)], finger(1, 84, 72)),
  hold: () => tablet('hold', [window_(40, 34, 120, 96, '', bars(52, 54, [80, 62, 90, 54, 74], 11)), s('g', { transform: 'translate(-70 -28) scale(1.6)' }, menu(130, 78))], [s('circle', { cx: 128, cy: 86, r: 22, class: 'wait-ring', pathLength: 100 }), finger(1, 128, 86)]),
  swipe: () => tablet('swipe', window_(62, 34, 156, 180, '', scrolling(62, 34, 156, 180, wideListing(78, 54, 18))), [finger(1, 122, 112), finger(2, 164, 98)]),
  change: () => phone('change', screens(86, 30, 108, 70, 1), finger(1, 120.5, 226), row(91, 216)),
  changeTouch: () => tablet('changeTouch', screens(18, 14, 244, 140, 2.2), finger(1, 115.9, 170.5), [s('rect', { x: 18, y: 154, width: 244, height: 32, class: 'body' }), row(79, 158, 1.25)]),
  dragTouch: () => tablet('dragTouch', window_(44, 40, 92, 66, 'moved', bars(56, 58, [60, 46, 66], 10)), [finger(1, 84, 46), finger(2, 122, 40), finger(3, 160, 46)],
    s('g', { transform: 'translate(-118 -122) scale(1.84 1.24)' }, keys(72, 136))),
};

const art = (name) => h('div', { class: 'art-box', 'aria-hidden': 'true' }, ART[name]());

return { art };
})();

// guide.js
const $guide_js = (() => {
// Five cards on the first connection, and again from the menu.
const { h, onTap, lines, calm } = $dom_js;
const { icon } = $icons_js;
const { art } = $art_js;
const { S } = $strings_js;

class Guide {
  open = false;
  constructor(root) { this.root = root; }

  /** Resolves when the person is done with it. row: where the programs are, 'bottom', 'left' or 'right'. */
  show(mode, row) {
    if (this.open) return this.done;
    const t = S.guide, cards = t[mode];
    this.open = true;
    let at = 0, finish;
    this.done = new Promise((ok) => { finish = ok; });
    const pages = cards.map((c, i) => h('article', { class: 'card', 'aria-label': t.progress(i + 1, cards.length) }, art(c.art), h('div', { class: 'card-text' }, h('h2', { text: c.title }), h('p', {}, lines(c.text ?? t.row(row))))));
    const strip = h('div', { class: 'cards' }, pages);
    const dots = cards.map(() => h('i'));
    const next = h('button', { class: 'main-button', type: 'button' });
    const close = () => {
      if (!this.open) return;
      this.open = false;
      el.classList.remove('on');
      setTimeout(() => el.remove(), 320);
      finish();
    };
    const show = () => {
      dots.forEach((d, i) => d.classList.toggle('on', i === at));
      pages.forEach((p, i) => { p.classList.toggle('now', i === at); p.inert = i !== at; });
      next.textContent = at === cards.length - 1 ? t.start : t.next;
    };
    const go = (i) => { strip.scrollTo({ left: i * strip.clientWidth, behavior: calm() ? 'instant' : 'smooth' }); };
    strip.addEventListener('scroll', () => {
      const i = Math.round(strip.scrollLeft / Math.max(1, strip.clientWidth));
      if (i !== at && i >= 0 && i < cards.length) { at = i; show(); }
    }, { passive: true });
    onTap(next, () => (at === cards.length - 1 ? close() : go(at + 1)));
    const el = h('section', { class: 'guide', role: 'dialog', 'aria-modal': 'true', 'aria-label': t.title },
      onTap(h('button', { class: 'round', type: 'button', 'aria-label': t.skip }, icon('close')), close),
      strip, h('div', { class: 'guide-foot' }, h('div', { class: 'dots', 'aria-hidden': 'true' }, dots), next));
    show();
    this.root.append(el);
    addEventListener('resize', () => { if (this.open) strip.scrollTo({ left: at * strip.clientWidth, behavior: 'instant' }); });
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('on')));
    return this.done;
  }
}

return { Guide };
})();

// stats.js
const $stats_js = (() => {
// How long it takes from the Mac's screen to the eye, added up from what each side can measure itself.
const { drawsPerSecond } = $loop_js;

const mix = (old, now, k) => (old === null ? now : old + (now - old) * k);

class Delay {
  host = null;          // {capMs, encMs, fps, bps}
  #glass = null;        // last packet of a frame -> on the glass
  #seen = 0; #at = 0;
  #begun = 0;           // when the first frame was on the glass
  #decode = null;       // from getStats, when the browser does not tell per frame
  #assembly = 0;        // first to last packet of a frame
  #decoded = 0;         // a second, also those the page was not told of
  #last = null;
  #high = 0;
  fps = 0; #count = 0; #since = 0;
  lost = 0;

  reset() { this.host = null; this.#glass = null; this.#seen = 0; this.#begun = 0; this.#decode = null; this.#assembly = 0; this.#decoded = 0; this.#last = null; this.#high = 0; }

  /** From requestVideoFrameCallback. */
  frame(now, meta) {
    this.#count++;
    if (now - this.#since >= 1000) { this.fps = Math.round(this.#count * 1000 / (now - this.#since)); this.#count = 0; this.#since = now; }
    const shown = meta.expectedDisplayTime ?? now, spent = shown - (meta.receiveTime ?? NaN);
    if (!(spent > -50 && spent < 2000)) return; // not told, or by another clock
    this.#begun ||= shown;
    // What came before the first frame was on the glass had to wait until the decoder was awake.
    if (meta.receiveTime < this.#begun) return;
    // Steady while things move, but what was measured before a pause counts little.
    const k = Math.min(0.5, Math.max(0.06, 1 - Math.exp((this.#at - now) / 700), 1 / ++this.#seen));
    this.#at = now;
    this.#glass = mix(this.#glass, Math.max(spent, 0), k);
  }

  async poll(pc) {
    if (!pc) return;
    let report;
    try { report = await pc.getStats(); } catch { return; }
    for (const s of report.values()) {
      if (s.type !== 'inbound-rtp' || s.kind !== 'video') continue;
      const l = this.#last;
      this.#last = s;
      if (!l || s.id !== l.id) continue;
      const frames = (s.framesDecoded ?? 0) - (l.framesDecoded ?? 0);
      this.lost = Math.max(0, (s.packetsLost ?? 0) - (l.packetsLost ?? 0));
      if (s.timestamp > l.timestamp) this.#decoded = Math.max(0, frames) * 1000 / (s.timestamp - l.timestamp);
      if (frames <= 0) continue;
      const each = (k) => (((s[k] ?? 0) - (l[k] ?? 0)) / frames) * 1000;
      this.#decode = mix(this.#decode, s.totalProcessingDelay !== undefined ? each('totalProcessingDelay') : each('totalDecodeTime') + each('jitterBufferDelay'), 0.4);
      this.#assembly = each('totalAssemblyTime');
    }
  }

  /** Milliseconds, or null while something is still unknown. */
  total(rtt) {
    if (!this.host || !rtt) return null;
    const glass = this.#glass ?? (this.#begun || this.#decode === null ? null : this.#decode + 1000 / (drawsPerSecond() || 60));
    if (glass === null) return null;
    return rtt / 2 + this.host.capMs + this.host.encMs + this.#assembly + glass;
  }

  /** True once when it has been slow for a while. */
  staysHigh(ms, limit = 250, times = 8) {
    this.#high = ms > limit ? this.#high + 1 : 0;
    return this.#high === times;
  }

  get parts() { return { host: this.host, glass: this.#glass, decode: this.#decode, assembly: this.#assembly, decoded: this.#decoded, fps: this.fps }; }
}

return { Delay };
})();

// offline.js
const $offline_js = (() => {
// The copy of the app on the phone. Without it the icon opens nothing once the Mac's page is out of reach.
const LOOK_MS = 6000;            // let the start finish first
const AGAIN_MS = 10 * 60_000;

class Offline {
  /** Fulfilled when every file is on the phone: the worker only becomes active after that. */
  stored = navigator.serviceWorker?.ready ?? new Promise(() => {});
  #looked = -Infinity;
  #timer = 0;

  /** Also starts what was left undone the last time. */
  async start() {
    try { return await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }); } catch { return null; }
  }

  /** At home: is there a newer app? It counts from the next start on, and only as a whole. */
  look() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(async () => {
      if (performance.now() - this.#looked < AGAIN_MS) return;
      this.#looked = performance.now();
      const r = await this.start();
      await r?.update().catch(() => {});
      r?.active?.postMessage('look');
    }, LOOK_MS);
  }
  away() { clearTimeout(this.#timer); }
}

return { Offline };
})();

// mqtt.js
const $mqtt_js = (() => {
// The small part of MQTT 5 that a meeting needs, over a WebSocket.
const utf8 = new TextEncoder();
const text = new TextDecoder();
const LONGEST = 32768;

const str = (s) => { const b = utf8.encode(s); return [b.length >> 8, b.length & 255, ...b]; };

function packet(type, flags, body) {
  const len = [];
  let n = body.length;
  do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; len.push(d); } while (n > 0);
  return Uint8Array.from([type << 4 | flags, ...len, ...body]);
}

/**
 * Anybody can write to our topics, and a server repeats a kept message after every subscription. On the road that
 * would cost data and time, so the server is asked for nothing longer than ours can be (0x27) and for no kept ones (0x20).
 */
const connectPacket = (clientId, keepAlive = 50) =>
  packet(1, 0, [...str('MQTT'), 5, 2, keepAlive >> 8, keepAlive & 255, 5, 0x27, 0, 0, LONGEST >> 8, LONGEST & 255, ...str(clientId)]);
const subscribePacket = (id, topic) => packet(8, 2, [id >> 8, id & 255, 0, ...str(topic), 0x20]);
const publishPacket = (topic, payload) => packet(3, 0, [...str(topic), 0, ...utf8.encode(payload)]);
const pingPacket = () => Uint8Array.of(0xc0, 0);
const goodbyePacket = () => Uint8Array.of(0xe0, 0);

/** A length as MQTT writes it, and where it ends; nothing if there is not all of it yet. */
function length(b, at) {
  for (let n = 0, i = 0; at < b.length; i++) {
    const d = b[at++];
    n += (d & 127) * 128 ** i;
    if (d < 128) return [n, at];
    if (i === 3) throw new Error('bad mqtt length');
  }
  return null;
}

/** Where the content begins behind the properties. We need none of them. */
function content(body, at) {
  const size = length(body, at);
  if (!size) throw new Error('bad mqtt packet');
  return size[0] + size[1];
}

/** Turns the byte stream into packets; frames may be split or merged on the way. */
class PacketReader {
  #buf = new Uint8Array(0);
  push(chunk) {
    const all = new Uint8Array(this.#buf.length + chunk.length);
    all.set(this.#buf); all.set(chunk, this.#buf.length);
    const out = [];
    let at = 0;
    for (;;) {
      const size = length(all, at + 1);
      if (!size || size[0] + size[1] > all.length) break;
      const end = size[0] + size[1];
      out.push(this.#parse(all[at], all.subarray(size[1], end)));
      at = end;
    }
    this.#buf = all.slice(at);
    return out;
  }
  #parse(head, body) {
    const type = head >> 4;
    if (type === 2) return { type: 'connack', code: body[1] };
    if (type === 9) return { type: 'suback', code: body[content(body, 2)] };
    if (type === 13) return { type: 'pong' };
    if (type === 3) {
      const n = body[0] << 8 | body[1];
      const from = content(body, 2 + n + ((head >> 1 & 3) ? 2 : 0));
      return { type: 'publish', topic: text.decode(body.subarray(2, 2 + n)), payload: text.decode(body.subarray(from)) };
    }
    return { type: 'other' };
  }
}

return { connectPacket, subscribePacket, publishPacket, pingPacket, goodbyePacket, PacketReader };
})();

// meeting.js
const $meeting_js = (() => {
// How phone and Mac find each other: the same encrypted envelope goes to the Mac at home and to several public
// message servers, and the first answer wins. The servers only ever see random topics and ciphertext.
const { seal, open, hex, randomBytes, FreshOnly } = $crypto_js;
const { FAR } = $problem_js;
const { connectPacket, subscribePacket, publishPacket, pingPacket, goodbyePacket, PacketReader } = $mqtt_js;

const PLACES = {
  ntfy: 'ntfy.sh',
  mqtt: 'wss://broker.emqx.io:8084/mqtt',
  // Further brokers, used side by side with the first. The same list is in engine/internal/signal/hub.go.
  spares: ['wss://mqtt-dashboard.com:8884/mqtt', 'wss://mqttgo.io:8084/mqtt'],
};
const newId = () => hex(randomBytes(8));

/** A public server. `ready` means that we are listening there. */
class FarRoute {
  ready = false;
  reached = false;   // since the last open()
  took = false;      // likewise: a message of ours
  failed = false;    // likewise
  active = false;
  #unanswered = 0;   // messages of ours
  #queue = [];
  #again = 0;
  #timer = 0;

  constructor(hub) { this.hub = hub; }

  /** Can carry a message now. */
  get talks() { return this.ready; }
  /** Carries messages before it listens, so an answer can be missed. */
  get talksFirst() { return false; }

  /** A new try. What the one before still had waiting here would only disturb the Mac by now. */
  begin() {
    this.active = true; this.reached = this.took = this.failed = false; this.#again = 0;
    clearTimeout(this.#timer);
    this.forget();
  }

  open() { this.begin(); this.connect(); }

  close() {
    this.active = this.ready = false;
    clearTimeout(this.#timer);
    this.forget();
    this.disconnect();
  }

  /** What still waits here is not said any more. */
  forget() { for (const q of this.#queue.splice(0)) q.no(new Error('over')); }

  publish(env) {
    return new Promise((ok, no) => { this.#queue.push({ env, ok, no }); this.flush(); });
  }

  flush() {
    if (!this.talks) return;
    for (const q of this.#queue.splice(0)) {
      this.#unanswered++;
      this.deliver(q.env).finally(() => this.#unanswered--).then(() => { this.reached = this.took = true; q.ok(this); }, q.no);
    }
  }

  /** The server is there and has not said yet whether it takes a message: the Mac may have it already. */
  get asking() { return this.reached && this.#unanswered > 0; }

  up() {
    this.ready = this.reached = true; this.#again = 0;
    this.flush();
    this.hub.listening(this);
  }

  down() {
    this.ready = false;
    if (!this.active) return;
    this.hub.gone(this);
    if (!this.reached) { this.failed = true; this.hub.missed(); }
    clearTimeout(this.#timer);
    const wait = Math.min(700 * 2 ** this.#again++, 15000) * (0.8 + Math.random() * 0.4);
    this.#timer = setTimeout(() => this.active && this.connect(), wait);
  }
}

/**
 * Posting and listening are separate connections here, so an offer need not wait for the listener. The answer takes a
 * round trip longer than the listener needs; if it is missed all the same, the offer is said again.
 *
 * As of December 2026 ntfy.sh lets web pages listen but answers every message from one with 403, and the page only
 * learns that the request failed. After two failures it is left alone and serves for listening only.
 */
class Ntfy extends FarRoute {
  name = 'ntfy';
  #ws = null;
  #refused = 0;

  get talks() { return true; }
  get talksFirst() { return this.#refused < 2; }

  publish(env) { return this.talksFirst ? super.publish(env) : Promise.reject(new Error('ntfy takes no messages from pages')); }

  connect() {
    this.disconnect();
    // Opens the connection for the coming POST, which saves its handshakes.
    if (this.talksFirst) fetch(`https://${PLACES.ntfy}/v1/health`, { cache: 'no-store', credentials: 'omit' }).catch(() => {});
    const ws = this.#ws = new WebSocket(`wss://${PLACES.ntfy}/${this.hub.keys.topicToPhone}/ws`);
    ws.onmessage = (e) => {
      if (ws !== this.#ws || typeof e.data !== 'string') return;
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.event === 'open') this.up();
      else if (m.event === 'message' && typeof m.message === 'string') this.hub.received(m.message, this);
    };
    ws.onclose = () => { if (ws === this.#ws) { this.#ws = null; this.down(); } };
  }

  disconnect() { const ws = this.#ws; this.#ws = null; if (ws) { ws.onclose = ws.onmessage = null; ws.close(); } }

  async deliver(env) {
    let r;
    try {
      r = await fetch(`https://${PLACES.ntfy}/${this.hub.keys.topicToMac}?cache=no&firebase=no`, { method: 'POST', body: env, cache: 'no-store', credentials: 'omit' });
    } catch (e) {
      if (this.ready) this.#refused++; // the server is there, so it was not the network
      throw e;
    }
    if (r.status === 403) this.#refused = 2;
    if (!r.ok) throw new Error(`ntfy ${r.status}`);
    this.#refused = 0;
  }
}

/**
 * One connection to a broker. on: {opened, alive, heard(envelope), closed}, each with this line first.
 * A patient line waits for every answer before it goes on, because some brokers lose what comes earlier.
 */
class Line {
  #beat = 0;
  constructor(url, patient, topic, on) {
    const ws = this.ws = new WebSocket(url, 'mqtt'), reader = new PacketReader();
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      ws.send(connectPacket(`s1${newId()}`));
      this.#beat = setInterval(() => this.ask(), 40_000);
      if (patient) return;
      ws.send(subscribePacket(1, topic));
      on.opened(this);
    };
    ws.onmessage = (e) => {
      let packets;
      try { packets = reader.push(new Uint8Array(e.data)); } catch { ws.close(); return; }
      for (const p of packets) {
        if (p.type === 'connack' && p.code !== 0 || p.type === 'suback' && p.code > 2) ws.close();
        else if (p.type === 'connack') { if (patient) ws.send(subscribePacket(1, topic)); }
        else if (p.type === 'suback' || p.type === 'pong') on.alive(this);
        else if (p.type === 'publish' && p.topic === topic) on.heard(this, p.payload);
      }
    };
    ws.onclose = () => { clearInterval(this.#beat); on.closed(this); };
  }
  get open() { return this.ws.readyState === 1; }
  ask() { if (this.open) this.ws.send(pingPacket()); }
  say(topic, env) { this.ws.send(publishPacket(topic, env)); }
  hangUp() {
    clearInterval(this.#beat);
    const ws = this.ws;
    ws.onopen = ws.onmessage = ws.onclose = null;
    if (this.open) ws.send(goodbyePacket());
    ws.close();
  }
}

class Broker extends FarRoute {
  #url;
  #patient;
  #lines = new Set();
  #line = null; // the one that speaks
  #check = 0;
  #hung = 0;
  #spare = 0;

  constructor(hub, url = PLACES.mqtt, name = 'emqx', patient = false) {
    super(hub);
    this.#url = url; this.name = name; this.#patient = patient;
  }

  /** The first broker reads what is said right after our subscription, so its line can be used as soon as it is open. */
  get talks() { return !!this.#line; }

  /** A line kept from last time saves two seconds if it still works. Ask it, and soon try a new one next to it. */
  open() {
    this.#spare = 2;
    if (!this.#lines.size) return super.open();
    this.begin();
    this.ready = false; this.#line = null;
    for (const l of this.#lines) l.ask();
    clearTimeout(this.#check);
    this.#check = setTimeout(() => this.#more(), 250);
  }

  connect() { this.disconnect(); this.#dial(); }

  #more() {
    clearTimeout(this.#check); this.#check = 0;
    if (!this.#line) this.#dial();
  }

  #dial() {
    if (this.#lines.size > 2) this.#drop(this.#lines.values().next().value);
    this.#lines.add(new Line(this.#url, this.#patient, `s1/${this.hub.keys.topicToPhone}`, {
      opened: (l) => { if (!this.#line) { this.#line = l; this.flush(); } },
      alive: (l) => {
        if ((this.#line ??= l) !== l) return this.#drop(l); // the other one was faster
        if (this.ready) return;
        for (const other of this.#lines) if (other !== l) this.#drop(other);
        this.up();
      },
      heard: (l, env) => this.hub.received(env, this),
      closed: (l) => {
        this.#lines.delete(l);
        if (this.#line === l) { this.#line = null; this.ready = false; }
        if (this.#lines.size) return;
        if (this.#check) this.#more(); else this.down();
      },
    }));
    // A handshake whose packets went nowhere takes ages to notice that the network is back. A fresh one does not.
    clearTimeout(this.#hung);
    if (this.#spare-- > 0) this.#hung = setTimeout(() => { if (this.active && !this.#line) this.#dial(); }, this.#patient ? 6000 : 2500);
  }

  #drop(l) { this.#lines.delete(l); l.hangUp(); }

  disconnect() {
    clearTimeout(this.#check); this.#check = 0;
    clearTimeout(this.#hung);
    this.#line = null;
    for (const l of this.#lines) this.#drop(l);
  }

  async deliver(env) { this.#line.say(`s1/${this.hub.keys.topicToMac}`, env); }
}

/** The Mac itself, when phone and Mac share a network. One request carries the offer out and the answer back. */
class Home {
  name = 'home';
  reached = false;
  took = false;
  failed = false;
  #abort = new AbortController();
  constructor(hub) { this.hub = hub; }
  open() { this.reached = this.took = this.failed = false; this.#abort.abort(); this.#abort = new AbortController(); }
  close() { this.#abort.abort(); }
  async publish(env) {
    const signal = this.#abort.signal;
    let r;
    try {
      r = await fetch('/signal', { method: 'POST', body: env, headers: { 'content-type': 'text/plain' }, cache: 'no-store', credentials: 'omit', signal });
    } catch (e) {
      if (!signal.aborted) { this.failed = true; this.hub.missed(); }
      throw e;
    }
    const body = (await r.text()).trim();
    this.reached = true;
    if (r.status === 403) { this.hub.stranger(); return this; }
    if (r.status === 409) { this.hub.on.clock?.(); return this; }
    if (!r.ok) throw new Error(`home ${r.status}`);
    this.took = true;
    if (body) this.hub.received(body, this);
    return this;
  }
}

/** At a public address the Mac's own pages are never there. */
class NoHome {
  name = 'home';
  reached = false;
  took = false;
  failed = true;
  open() {}
  close() {}
  publish() { return Promise.reject(new Error('not at home')); }
}

class Meeting {
  #fresh = new FreshOnly();
  #turn = 0;
  #there = new Set(); // where we are listening since the last open()
  #most = 0;          // so many at one time
  /** on: {message(m, route), listening(route), nowhere(), stranger(), clock(), cut(most)} */
  constructor(keys, on) {
    this.keys = keys; this.on = on;
    this.home = FAR ? new NoHome() : new Home(this);
    this.far = [new Ntfy(this), new Broker(this), ...PLACES.spares.map((url) => new Broker(this, url, new URL(url).hostname, true))];
  }

  open() { this.#there.clear(); this.#most = 0; this.home.open(); for (const r of this.far) r.open(); }
  /** While connected one quiet socket stays, so that a lost connection comes back faster. */
  rest() {
    this.home.close();
    const kept = this.far.slice(1).find((r) => r.ready) ?? this.far[1];
    for (const r of this.far) if (r !== kept) r.close();
  }
  close() { this.home.close(); for (const r of this.far) r.close(); }
  forget() { this.#turn++; for (const r of this.far) r.forget(); }

  /** Says the same message at the given places. Resolves with the first place that took it. */
  async say(message, routes) {
    const turn = this.#turn, env = await seal(this.keys.toMac, this.keys.topicToMac, { id: newId(), ts: Date.now(), ...message });
    if (turn !== this.#turn) throw new Error('over');
    return Promise.any(routes.map((r) => r.publish(env)));
  }

  async received(envelope, route) {
    let m;
    try { m = await open(this.keys.toPhone, this.keys.topicToPhone, envelope); } catch { return; }
    if (m.ts < 1e11) m.ts *= 1000;
    if (this.#fresh.accept(m)) this.on.message(m, route);
    else if (Math.abs(Date.now() - m.ts) > 120_000) this.on.clock?.(m.sid);
  }

  listening(route) { this.#most = Math.max(this.#most, this.#there.add(route).size); this.on.listening?.(route); }
  /** That was the last one. */
  gone(route) { if (this.#there.delete(route) && !this.#there.size) this.on.cut?.(this.#most); }
  /** Neither the Mac nor any server can be reached: that is the phone's own network. */
  missed() { if (this.#all.every((r) => r.failed && !r.reached)) this.on.nowhere?.(); }
  stranger() { this.on.stranger?.(); }

  get #all() { return [this.home, ...this.far]; }
  /** Since the last open(): was any place there, and did one take a message for the Mac? */
  get reached() { return this.#all.some((r) => r.reached); }
  get asked() { return this.#all.some((r) => r.took); }
  get asking() { return this.far.some((r) => r.asking); }
}

return { PLACES, newId, Meeting };
})();

// sdp.js
const $sdp_js = (() => {
// Pure SDP trimming. The offer must fit into one encrypted message of 3800 characters.

const KEEP_EXT = [
  'transport-wide-cc-extensions', 'playout-delay', 'abs-send-time', 'sdes:mid',
];

function sections(sdp) {
  const lines = sdp.split(/\r?\n/).filter(Boolean);
  const out = [[]];
  for (const l of lines) {
    if (l.startsWith('m=')) out.push([]);
    out.at(-1).push(l);
  }
  return out;
}

const join = (secs) => secs.flat().join('\r\n') + '\r\n';
const kindOf = (sec) => sec[0].slice(2).split(' ')[0];

/**
 * H.264 packetization mode 1 with its retransmission format first, then nothing else. With `hevc` H.265 stands before it, and
 * the Mac takes what comes first. One kind of H.264 stays behind it, for a Mac that does not know better; more would not fit.
 */
function videoCodecs(all, hevc = false) {
  const h264 = all.filter((c) => /^video\/h264$/i.test(c.mimeType) && /packetization-mode=1/.test(c.sdpFmtpLine || ''));
  const rank = (c) => (/profile-level-id=64/i.test(c.sdpFmtpLine) ? 0 : /profile-level-id=4d/i.test(c.sdpFmtpLine) ? 1 : 2);
  h264.sort((a, b) => rank(a) - rank(b));
  const rtx = all.filter((c) => /^video\/rtx$/i.test(c.mimeType));
  const h265 = hevc ? all.filter((c) => /^video\/h265$/i.test(c.mimeType)).slice(0, 1) : [];
  return [...h265, ...h264, ...rtx];
}

const audioCodecs = (all) => all.filter((c) => /^audio\/opus$/i.test(c.mimeType));

/** Drops candidates that can never work here and doubles. */
function usefulCandidate(line) {
  const f = line.replace(/^a=/, '').split(' ');
  if (f.length < 8 || !/^candidate:/.test(f[0])) return false;
  if (f[2].toLowerCase() !== 'udp' || f[1] !== '1') return false;
  const ip = f[4];
  return !(ip === '0.0.0.0' || ip === '::' || ip === '::1' || ip.startsWith('127.') || ip.startsWith('fe80') || f[5] === '9');
}

/** Without a word about it browsers play the Mac's sound in mono. */
function inStereo(sdp) {
  const opus = /^a=rtpmap:(\d+) opus\//im.exec(sdp)?.[1];
  return opus ? sdp.replace(new RegExp(`^(a=fmtp:${opus} )(?!.*\\bstereo=1)([^\\r\\n]*)`, 'm'), '$1$2;stereo=1') : sdp;
}

/** The offer as sent: one fingerprint, one set of ICE credentials, the formats we use, and the candidates so far. */
function slimOffer(sdp, candidates = []) {
  const [head, ...media] = sections(sdp);
  const once = { ufrag: null, pwd: null, print: null };
  for (const sec of media) for (const l of sec) {
    if (l.startsWith('a=ice-ufrag:')) once.ufrag ??= l;
    if (l.startsWith('a=ice-pwd:')) once.pwd ??= l;
    if (l.startsWith('a=fingerprint:')) once.print ??= l;
  }
  const session = head.filter((l) => /^(v|o|s|t)=/.test(l) || l.startsWith('a=group:') || l.startsWith('a=fingerprint:'));
  const out = media.map((sec, i) => {
    const kind = kindOf(sec);
    const map = new Map();
    for (const l of sec) {
      const m = /^a=rtpmap:(\d+) ([^/]+)/.exec(l);
      if (m) map.set(m[1], m[2].toLowerCase());
    }
    const fmtp = (pt) => sec.find((l) => l.startsWith(`a=fmtp:${pt} `)) || '';
    const listed = sec[0].split(' ').slice(3);
    let keep = listed;
    if (kind === 'video') {
      let main = listed.filter((pt) => map.get(pt) === 'h264' && fmtp(pt).includes('packetization-mode=1'));
      if (map.get(listed[0]) === 'h265') main = [listed[0], ...main.slice(0, 1)];
      keep = listed.filter((pt) => main.includes(pt) || map.get(pt) === 'rtx' && main.includes(/apt=(\d+)/.exec(fmtp(pt))?.[1]));
    } else if (kind === 'audio') keep = listed.filter((pt) => map.get(pt) === 'opus');
    if (!keep.length) keep = listed;
    const body = sec.slice(1).filter((l) => {
      const pt = /^a=(?:rtpmap|fmtp|rtcp-fb):(\d+)[ ]/.exec(l)?.[1];
      if (pt) return keep.includes(pt) && !/goog-remb/.test(l);
      if (l.startsWith('a=extmap:')) return KEEP_EXT.some((e) => l.includes(e));
      if (/^a=(candidate|end-of-candidates|ssrc|ssrc-group|msid|rtcp:|extmap-allow-mixed|ice-options|ice-ufrag|ice-pwd|fingerprint)/.test(l)) return false;
      return true;
    });
    const media0 = kind === 'application' ? sec[0] : [...sec[0].split(' ').slice(0, 3), ...keep].join(' ');
    const extra = [once.ufrag, once.pwd, once.print].filter(Boolean);
    if (i === 0) extra.push(...candidates.filter(usefulCandidate).map((c) => `a=${c.replace(/^a=/, '')}`));
    return [media0, ...body, ...extra];
  });
  return join([session, ...out]);
}

/**
 * The Mac's answer before the browser sees it. Sound and picture get separate streams: tracks of one stream are
 * lip-synced by the browser, which would hold the picture back.
 */
function calmAnswer(sdp) {
  const secs = sections(sdp);
  secs.slice(1).forEach((sec, i) => {
    const kind = kindOf(sec);
    for (let j = 0; j < sec.length; j++) {
      if (sec[j].startsWith('a=msid:')) sec[j] = `a=msid:${kind}-stream ${kind}-track`;
      sec[j] = sec[j].replace(/^(a=ssrc:\d+ msid:).*/, `$1${kind}-stream ${kind}-track`);
    }
  });
  return join(secs);
}

/**
 * The offer of a door (DESIGN 5.4): that of the main connection with the two words and the certificate of this door.
 * The Mac lets no door in that says anything else, and a browser sorts what it says anew once an offer is in use.
 */
function doorOffer(main, door) {
  const own = (word) => new RegExp(`^a=${word}:.*`, 'm').exec(door)[0];
  return slimOffer(main).replace(/^a=(ice-ufrag|ice-pwd|fingerprint):.*/gm, (_, word) => own(word))
    .replace(/^c=.*/gm, 'c=IN IP4 0.0.0.0').replace(/^(m=\S+) \d+/gm, '$1 9');
}

/** The Mac's answer as door n has to hear it: the Mac knows the door by the number behind its own name. */
function doorAnswer(sdp, n) {
  const useful = (l) => !l.startsWith('a=candidate:') || isPublic(l);
  return join(sections(sdp).map((sec) => sec.filter(useful).map((l) => (l.startsWith('a=ice-ufrag:') ? `${l}/${n}` : l))));
}

/** What tells one door from another: [ufrag, pwd]. */
const credentials = (sdp) => ['ufrag', 'pwd'].map((word) => new RegExp(`^a=ice-${word}:(.+)`, 'm').exec(sdp)[1]);

/** Has the Mac agreed to H.265? */
const isHEVC = (sdp) => /^a=rtpmap:\d+ h265\//im.test(sdp ?? '');

/** An address as the world outside sees it. */
const isPublic = (line) => line.split(' ')[7] === 'srflx';

/** Public addresses the STUN servers saw, as {ip, port, base}. */
function publicAddresses(candidates) {
  const seen = new Map();
  for (const line of candidates) {
    const f = line.replace(/^a=/, '').split(' ');
    if (f[7] !== 'srflx' || f[2]?.toLowerCase() !== 'udp') continue;
    seen.set(`${f[4]} ${f[5]}`, { ip: f[4], port: +f[5], base: f[11] ?? '' });
  }
  return [...seen.values()];
}

/** One address but several ports for one local socket: the carrier gives every destination its own port. */
function strictNetwork(candidates) {
  const ports = new Map();
  for (const a of publicAddresses(candidates)) {
    const k = `${a.ip} ${a.base}`;
    ports.set(k, (ports.get(k) ?? 0) + 1);
  }
  return [...ports.values()].some((n) => n > 1);
}

return { videoCodecs, audioCodecs, usefulCandidate, inStereo, slimOffer, calmAnswer, doorOffer, doorAnswer, credentials, isHEVC, isPublic, publicAddresses, strictNetwork };
})();

// peer.js
const $peer_js = (() => {
// One connection from this page to the Mac with everything that belongs to it, and how many of them there are.
const { videoCodecs, audioCodecs, inStereo } = $sdp_js;

const CLOSING = 500; // a closed one has its sockets for a moment longer
const holding = new Set();
const rooms = new WeakMap();
/** Connections of this page that have sockets. */
const crowd = () => holding.size;

/**
 * H.265, for the sharpest mode: the Mac's encoder gets through half as many pixels again. All connections of the page ask for
 * the same, for each of them may be the one that opens.
 */
const canHEVC = () => !!RTCRtpReceiver.getCapabilities?.('video')?.codecs.some((c) => /^video\/h265$/i.test(c.mimeType));
let hevc = false;
function wantHEVC(on) { hevc = on && canHEVC(); }

/** With `apart` it lives in an empty document of its own, out of sight. */
function makePeer(config, apart = false) {
  let room = null, pc = null;
  try {
    if (apart) document.body.append(room = Object.assign(document.createElement('iframe'), { hidden: true }));
    const { RTCPeerConnection } = room?.contentWindow ?? window;
    pc = new RTCPeerConnection({ ...config, bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' });
    rooms.set(pc, room);
    const video = pc.addTransceiver('video', { direction: 'recvonly' });
    const audio = pc.addTransceiver('audio', { direction: 'recvonly' });
    prefer(video, (all) => videoCodecs(all, hevc), 'video');
    prefer(audio, audioCodecs, 'audio');
    for (const { receiver } of [video, audio]) hurry(receiver);
    const ctl = pc.createDataChannel('ctl', { ordered: true });
    const move = pc.createDataChannel('move', { ordered: false, maxRetransmits: 0 });
    return { pc, video, audio, ctl, move };
  } catch (e) { pc?.close(); room?.remove(); throw e; }
}

/** From here on it has sockets and looks for its addresses. */
function gather({ pc }, sdp) {
  if (pc.signalingState !== 'closed') holding.add(pc);
  return pc.setLocalDescription({ type: 'offer', sdp: inStereo(sdp) }).catch(() => pc.setLocalDescription({ type: 'offer', sdp }));
}

const addCandidate = (pc, c) => pc.addIceCandidate({ candidate: c.replace(/^a=/, ''), sdpMid: '0', sdpMLineIndex: 0 }).catch(() => {});

/** Nothing is heard of it any more. */
function closePeer({ pc, ctl, move }) {
  pc.onicecandidate = pc.onicegatheringstatechange = pc.onconnectionstatechange = null;
  for (const c of [ctl, move]) c.onopen = c.onclose = c.onmessage = null;
  pc.close();
  rooms.get(pc)?.remove();
  setTimeout(() => holding.delete(pc), CLOSING);
}

function prefer(transceiver, pick, kind) {
  const all = RTCRtpReceiver.getCapabilities?.(kind)?.codecs;
  const wanted = all && pick(all);
  if (wanted?.length) try { transceiver.setCodecPreferences(wanted); } catch { /* the offer is trimmed anyway */ }
}

/** Show frames as soon as they are complete, no waiting for smoothness. */
function hurry(receiver) {
  if ('jitterBufferTarget' in receiver) try { receiver.jitterBufferTarget = 0; } catch { /* not settable yet */ }
  if ('playoutDelayHint' in receiver) try { receiver.playoutDelayHint = 0; } catch { /* same */ }
}

return { crowd, canHEVC, wantHEVC, makePeer, gather, addCandidate, closePeer };
})();

// doors.js
const $doors_js = (() => {
// A strict network gives every destination a port of its own, and nobody can guess which. So the phone knocks with
// several connections at once while the Mac tries thousands of ports, until some two meet (DESIGN 5.4, "Doors").
const { makePeer, gather, addCandidate, closePeer, crowd } = $peer_js;
const { credentials, doorOffer, doorAnswer, isPublic } = $sdp_js;

// WebKit gives a page 256 sockets. With more than that none of its connections works any more, the main one included. And
// every connection that starts gives two more to all others of the same document that have just started: n together take
// 2n², most of them of no use. So each door has a document of its own. There it has two, at worst four.
const FEW = 9;     // so many first: with the main one 200 sockets at most, even if they multiplied all the same
const CROWD = 11;  // so many at one time, others that are still there included: 242
const MANY = 62;   // when it is clear that they do not: 256 if each of them, the main one and an old line had four

const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** The further connections of one try. They are made at once, but get their sockets only when there is somebody to knock at. */
class Doors {
  list = [];         // [ufrag, pwd] of door 1, 2, 3 ..., as far as the Mac may know them
  sdp = '';          // the offer of the first, the others differ in these two words only
  open = false;
  #peers = [];
  #cert = null;
  #answer = null;    // {sdp, cands}, the addresses may become more
  #over = false;
  #heard; #answered = new Promise((ok) => { this.#heard = ok; });
  #end; #ended = new Promise((ok) => { this.#end = ok; });

  /** main: the connection of this try that every network gets, its offer is in use. on: {grown(), opened(peer)} */
  constructor(main, on) { this.main = main; this.on = on; this.#run().catch(() => {}); }

  /** Whatever would come after the end does not happen, whether the step before it went well or not. */
  async #still(step) {
    try { return await step; } finally { if (this.#over) await new Promise(() => {}); }
  }

  async #run() {
    if (!await this.#still(this.#alone())) return;
    this.#cert = await this.#still(RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' }));
    for (let i = 0; i < FEW; i++) await this.#make(); // one after the other, so that the page can draw in between
    if (!this.#peers.length) return;
    this.#grown();
    await this.#still(this.#answered);
    while (crowd() + FEW > CROWD) await this.#still(pause(50)); // others are just closing
    this.#hush();
    this.open = true;
    for (const door of this.#peers) this.#enter(door);
    if (!await this.#single()) return;
    for (let i = FEW; i < MANY; i++) { const door = await this.#make(); if (door) this.#enter(door); }
    this.#grown();
  }

  #grown() { this.list = this.#peers.map((door) => credentials(door.sdp)); this.on.grown(); }

  /** Two pages of this app may have to share their sockets, so only one of them has doors at a time. */
  #alone() {
    if (!navigator.locks) return true;
    const late = new AbortController(), timer = setTimeout(() => late.abort(), 1500);
    return new Promise((ok) => {
      navigator.locks.request('suishen-doors', { signal: late.signal }, () => { clearTimeout(timer); ok(true); return this.#ended; })
        .catch((e) => ok(e.name !== 'AbortError')); // any other: the browser cannot tell
    });
  }

  /** One more, unless the browser refuses. */
  async #make() {
    let door;
    try {
      door = makePeer({ iceServers: [], certificates: [this.#cert] }, true);
      door.number = this.#peers.push(door);
      door.sdp = (await this.#still(door.pc.createOffer())).sdp;
      this.sdp ||= doorOffer(this.main.localDescription.sdp, door.sdp);
      return door;
    } catch {
      if (door) { this.#peers.pop(); closePeer(door); }
    }
  }

  /** Each further address of the main connection would make the Mac start again. */
  #hush() {
    this.main.onicecandidate = null;
    try { this.main.setConfiguration({ ...this.main.getConfiguration(), iceServers: [] }); } catch { /* it asks, and nobody listens */ }
  }

  /** From here on this door knocks. */
  async #enter(door) {
    const { pc, ctl } = door;
    ctl.onopen = () => this.on.opened(door);
    try {
      await this.#still(gather(door, door.sdp));
      await this.#still(pc.setRemoteDescription({ type: 'answer', sdp: doorAnswer(this.#answer.sdp, door.number) }));
      for (const c of this.#answer.cands) if (isPublic(c)) addCandidate(pc, c);
    } catch { closePeer(door); }
  }

  /** Has each of them four sockets at most? The statistics know. WebKit counts those of no use under TCP only. */
  async #single() {
    for (let i = 0; i < 40 && this.#peers.some(({ pc }) => pc.iceGatheringState !== 'complete'); i++) await this.#still(pause(50));
    for (const { pc } of this.#peers) {
      const own = [...(await this.#still(pc.getStats())).values()].filter((s) => s.type === 'local-candidate' && s.candidateType === 'host');
      const n = Math.max(...['udp', 'tcp'].map((kind) => own.filter((s) => s.protocol === kind).length));
      if (!n || n > 4) return false;
    }
    return true;
  }

  /** The Mac's answer to the main connection is good for all of them. */
  answer(sdp, cands) { this.#answer = { sdp, cands }; this.#heard(); }

  /** Further addresses of the Mac, already part of the list that came with the answer. */
  candidates(list) {
    for (const { pc } of this.#peers) if (pc.remoteDescription) for (const c of list) if (isPublic(c)) addCandidate(pc, c);
  }

  /** The end for all of them but one. */
  close(kept) {
    this.#over = true; this.#end();
    for (const peer of this.#peers.splice(0)) if (peer !== kept) closePeer(peer);
  }
}

return { Doors };
})();

// transport.js
const $transport_js = (() => {
// The direct connection: found through the meeting places, watched, and brought back by itself whenever it breaks.
const { Meeting, newId } = $meeting_js;
const { makePeer, gather, addCandidate, closePeer } = $peer_js;
const { Doors } = $doors_js;
const { slimOffer, calmAnswer, isHEVC, publicAddresses, strictNetwork, usefulCandidate } = $sdp_js;
const { settings } = $settings_js;

/** The first three answer fast in China, the other two also know IPv6. */
const STUN = ['miwifi.com', 'hitv.com', 'chat.bilibili.com', 'cloudflare.com', 'nextcloud.com'].map((h) => `stun:stun.${h}:3478`);

const PACE = {
  gather: 700,      // longest wait for our own public address
  missed: 600,      // the listener was late: time for the answer before the offer is said again
  repeat: 2500,     // say the offer again, the Mac's listener may just have been reconnecting
  knock: 1400,      // at home again and again: the Mac wakes up, the phone joins the Wi-Fi
  answer: 8000,     // no answer: nobody is there
  reply: 3500,      // but the Mac gets at least this long after a slow server has taken the offer
  join: 12_000,     // answered, but no direct path
  near: 5000,       // the same at home, where it takes less than one
  stuck: 1500,      // answered, and a direct path mostly stands by now: more connections, whatever the network looks like
  ahead: 300,       // the network was strict lately: so soon are they made, and at home the Mac has answered before
  doors: 10_000,    // the same in a strict network: the Mac knocks for 6 s, and the last port still has to become a line
  beat: 1000,       // between two questions whether the Mac is still there
  watch: 250,       // between two looks at what came back
  silent: 1700,     // connected, but nothing at all arrives, plus four round trips
  deaf: 4000,       // something arrives, but never an answer: half of the line is dead
  back: [0, 300, 1200, 3000, 6000, 12_000, 20_000, 30_000],
  strict: 40_000,   // at least, after two such tries: each needs half of the ports the Mac may try in a minute
  dark: 1000,       // no network at all: trying again costs nobody anything
  look: 2500,       // in a longer pause, between two looks whether this is another network by now
  young: 1500,      // a try that has just begun is as good as a new one
  told: 2500,       // iOS tells of a new network 2 s late: a try younger than this that began while it still said there is none has begun in it
  leave: 300,       // for the word that a try is given up
  tired: 24,        // after so many tries in a row
  slow: 60_000,     // only about once a minute, for as long as somebody looks
};

/** After a message that must arrive, in ms. */
const NUDGES = [8, 20, 35, 60];

/** So long a strict network is remembered. */
const WEEK = 7 * 86_400_000;

/** Troubles of a phone that has found the Mac and does not get through to it. */
const WALLS = ['blocked', 'strict', 'sealed'];

/** The addresses the world sees of this phone at the moment. */
async function outside() {
  const found = [];
  let peer;
  try {
    peer = makePeer({ iceServers: [{ urls: STUN }] });
    const all = new Promise((done) => {
      peer.pc.onicecandidate = (e) => { if (e.candidate?.candidate) found.push(e.candidate.candidate); else done(); };
      setTimeout(done, PACE.gather);
    });
    await gather(peer, (await peer.pc.createOffer()).sdp);
    await all;
  } catch { /* then nobody knows */ }
  if (peer) closePeer(peer);
  return publicAddresses(found).map((a) => a.ip);
}

/**
 * One try: from offer to open channels. Where that is not enough it has further connections next to the main one, and the
 * first that opens is the one from then on: pc, video, audio, ctl and move are always those of the one that counts.
 */
class Link {
  sid = newId();
  cands = [];
  state = 'new';       // new, seeking, joining, live, closed
  path = '';
  route = null;
  rtt = 0;
  heard = 0;           // when anything arrived last
  answered = 0;        // when the last question that got an answer was asked
  #from = 0;           // silence counts from here
  #told = 0;
  #asked = 0;
  #timers = new Set();
  #limit = 0;
  #taken = false;      // the offer, by one of the servers
  #answer = '';
  #theirs = [];        // addresses of the Mac
  #doors = null;
  #many = false;       // wants them, as soon as the Mac can know where to look for us
  #watching = 0;
  #looked = 0;
  #pinged = 0;
  #pings = 0;
  #bytes = 0;

  constructor(owner, meeting) { this.owner = owner; this.meeting = meeting; }

  #in(ms, fn) {
    const t = setTimeout(() => { this.#timers.delete(t); if (this.state !== 'closed') fn(); }, ms);
    this.#timers.add(t);
    return t;
  }

  async begin() {
    this.state = 'seeking';
    this.#take(makePeer({ iceServers: [{ urls: STUN }] }));
    this.ctl.onopen = () => this.#opened(this);
    const { pc } = this;
    const gathered = new Promise((done) => {
      pc.onicecandidate = (e) => {
        if (!e.candidate || !e.candidate.candidate) return done();
        this.cands.push(e.candidate.candidate);
        if (this.#told) this.#trickle();
        this.#judge();
      };
      pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && done();
      this.#in(PACE.gather, done);
    });
    const { sdp } = await pc.createOffer();
    await gather(this, sdp);
    if (this.state !== 'seeking') return;

    this.#knock();
    if (this.owner.strict) this.#in(PACE.ahead, () => this.#widen());
    await gathered;
    if (this.state !== 'seeking') return;
    this.#ask();
    this.#judge();
    this.#in(PACE.answer - PACE.gather, () => this.#enough());
  }

  /** This connection is the one that counts. */
  #take({ pc, video, audio, ctl, move }) {
    Object.assign(this, { pc, video, audio, ctl, move });
    ctl.onclose = () => this.#broken('closed');
    ctl.onmessage = move.onmessage = (e) => this.#message(e.data);
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.#broken(pc.connectionState); };
  }

  // ---- further connections for a strict network ----

  /** Several ports at one address give a strict network away. One alone says nothing: often only one server is heard. */
  #judge() {
    if (strictNetwork(this.cands)) { this.owner.strict = true; this.#many = true; }
    if (this.#many) this.#widen();
  }

  #widen() {
    this.#many = true;
    if (this.#doors || document.hidden || this.state === 'live' || this.route === this.meeting.home || !publicAddresses(this.cands).length) return;
    this.#doors = new Doors(this.pc, { grown: () => this.#tellDoors(), opened: (peer) => this.#opened(peer) });
    if (this.#answer) this.#openDoors(); else this.#tellDoors();
  }

  #noDoors() { this.#doors?.close(); this.#doors = null; }

  /** The Mac has to know them before one of them reaches it. A server must have taken the offer they belong to. */
  #tellDoors(routes = this.meeting.far) {
    if (!this.#taken || !this.#doors?.list.length || this.state !== 'seeking' && this.state !== 'joining') return;
    this.meeting.say({ type: 'doors', sid: this.sid, sdp: this.#doors.sdp, doors: this.#doors.list }, routes).catch(() => {});
  }

  #openDoors() {
    if (!this.#doors || this.state !== 'joining') return;
    this.#doors.answer(this.#answer, this.#theirs);
    this.#deadline(PACE.doors);
    this.#tellDoors();
  }

  /** Has further connections, or is just making them. */
  get many() { return !!this.#doors; }
  /** They are at it: any of them may open at any moment. */
  get knocking() { return this.state === 'joining' && !!this.#doors?.open; }

  /** Away from home, again as long as nobody answers. */
  #ask() {
    if (this.state !== 'seeking') return;
    const again = () => this.#in(PACE.repeat, () => this.#ask());
    this.#offer(this.meeting.far).then(() => { this.#asked ||= performance.now(); again(); }, again);
  }

  #enough() {
    if (this.state !== 'seeking') return;
    const left = this.#asked ? this.#asked + PACE.reply - performance.now() : 0;
    if (left > 0) this.#in(left, () => this.#enough()); else this.owner.failed(this, 'silent');
  }

  /** At home no address is needed: the Mac's answer names its own, and it sees ours when we connect. */
  #knock() {
    if (this.state !== 'seeking') return;
    this.#offer([this.meeting.home]).catch(() => {});
    this.#in(PACE.knock, () => this.#knock());
  }

  /** Resolves when one of the places has taken it. */
  #offer(routes) {
    if (routes === this.meeting.far) this.#told = this.cands.length || 1;
    const sdp = slimOffer(this.pc.localDescription.sdp, this.cands);
    return this.meeting.say({ type: 'offer', sid: this.sid, sdp, why: this.owner.why }, routes).then(() => {
      if (this.state === 'seeking') this.owner.offered(this);
      if (routes[0] === this.meeting.home) return;
      this.#taken = true;
      this.#tellDoors(routes);
    });
  }

  /** A place began to listen after the offer had gone out there; the answer may have come too early. */
  listening(route) {
    if (this.state !== 'seeking' || !this.#told || !route.talksFirst) return;
    this.#in(PACE.missed, () => this.state === 'seeking' && this.#offer([route]).catch(() => {}));
  }

  #trickle() {
    if (this.trickling || this.state === 'live') return;
    this.trickling = this.#in(120, () => {
      this.trickling = 0;
      const cands = this.cands.slice(this.#told).filter(usefulCandidate);
      this.#told = this.cands.length;
      if (cands.length) this.meeting.say({ type: 'cand', sid: this.sid, cands }, this.route === this.meeting.home ? [this.route] : this.meeting.far).catch(() => {});
    });
  }

  async answer(m, route) {
    if (this.state !== 'seeking') return;
    this.state = 'joining'; this.route = route;
    this.owner.joining(this);
    this.#deadline(route === this.meeting.home ? PACE.near : PACE.join);
    if (route === this.meeting.home) this.#noDoors();
    else this.#in(PACE.stuck, () => { this.owner.strict = true; this.#widen(); });
    try {
      const sdp = calmAnswer(m.sdp);
      await this.pc.setRemoteDescription({ type: 'answer', sdp });
      this.#theirs.unshift(...m.cands ?? []);
      for (const c of this.#theirs) addCandidate(this.pc, c);
      if (this.cands.length > this.#told) this.#trickle();
      this.#answer = sdp;
      this.#openDoors();
    } catch (e) { this.owner.failed(this, 'answer', e); }
  }

  #deadline(ms) {
    clearTimeout(this.#limit);
    this.#limit = this.#in(ms, () => this.state === 'joining' && this.owner.failed(this, 'blocked'));
  }

  candidates(list) {
    this.#theirs.push(...list);
    if (!this.pc.remoteDescription) return;
    for (const c of list) addCandidate(this.pc, c);
    this.#doors?.candidates(list);
  }

  /** The first whose channel is open is the one. Nothing is heard of the others any more. */
  #opened(peer) {
    if (this.state === 'closed') return;
    this.state = 'live';
    for (const t of this.#timers) clearTimeout(t);
    const { pc, ctl, move } = this, door = peer.pc !== pc;
    if (door) this.#take(peer);
    this.#looked = this.#from = performance.now();
    this.owner.opened(this);
    this.#ping();
    // Only now: the Mac waits for our first word, and closing so many takes a moment.
    this.#doors?.close(peer);
    if (door) closePeer({ pc, ctl, move });
    this.#in(150, () => this.#ping());
    this.#in(400, () => this.#ping());
    this.#watching = setInterval(() => this.#watch(), PACE.watch);
  }

  /** Is the Mac still there? On the loose channel the question does not wait for lost packets before it. */
  #ping(loose = false) {
    const m = { t: 'ping', id: ++this.#pings, ts: this.#pinged = Math.round(performance.now() * 100) / 100 };
    if (loose) this.sendLoose(m); else this.send(m);
    return m.ts;
  }

  /** `answered` reaches the returned time if the line works in both directions and the Mac still has it. */
  ask() { return this.#ping(true); }

  /** The page stood still, so the line has to be given time again. Asks as well. */
  wake() {
    this.#from = performance.now();
    const since = this.ask();
    this.#ping();
    return since;
  }

  #silence(since) { return performance.now() - Math.max(since, this.#from); }
  /** Nothing has come for longer than usual. */
  get #late() { return this.#silence(this.heard) > PACE.beat + 100 + 2 * this.rtt; }
  get quiet() { return this.#silence(this.heard) > PACE.silent + Math.min(4 * this.rtt, 800) || this.#silence(this.answered) > PACE.deaf; }

  #watch() {
    const now = performance.now(), slept = now - this.#looked > 4 * PACE.watch;
    this.#looked = now;
    if (document.hidden) return;
    if (slept) this.wake();
    if (!this.owner.live || this.#late) { this.ask(); this.#count(); }
    else { this.#bytes = 0; if (now - this.#pinged > PACE.beat - 20) this.#ping(); }
    if (this.quiet) this.owner.silent(this);
  }

  /** On a full line an answer can be late while picture and sound come in, and only the statistics know about those. */
  async #count() {
    let n = 0;
    try { for (const s of (await this.pc.getStats()).values()) if (s.type === 'candidate-pair') n += s.bytesReceived ?? 0; } catch { return; }
    if (this.#bytes && n > this.#bytes) this.heard = performance.now();
    this.#bytes = n;
  }

  #message(data) {
    if (typeof data !== 'string') return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    this.heard = performance.now();
    if (this.owner.current !== this) return;
    if (m.t === 'pong') {
      const rtt = performance.now() - m.ts;
      this.answered = Math.max(this.answered, m.ts);
      if (rtt >= 0 && rtt < 60_000) this.rtt = this.rtt ? this.rtt + (rtt - this.rtt) * (rtt < this.rtt ? 0.5 : 0.25) : rtt;
      this.owner.lively(this);
      return;
    }
    if (!this.owner.live && performance.now() - this.#pinged > 50) this.ask(); // something gets through again
    this.owner.on.message(m);
  }

  send(m) {
    if (this.ctl?.readyState !== 'open') return false;
    try { this.ctl.send(JSON.stringify(m)); } catch { return false; }
    this.#nudge();
    return true;
  }

  /**
   * SCTP notices a lost message only by three later ones, or after 0.4 s and more. Behind the last letter of a word there
   * are no later ones, so these small ones follow it.
   */
  #nudge() {
    if (this.#nudging) return;
    this.#nudging = true;
    NUDGES.forEach((ms, i) => setTimeout(() => {
      if (i === NUDGES.length - 1) this.#nudging = false;
      this.sendLoose({ t: 'n' });
    }, ms));
  }
  #nudging = false;

  /**
   * Newest only: when the line is full an old position is worth nothing. In a silence they would even keep our questions
   * waiting for seconds, because the browser then sends one packet at a time, with longer and longer pauses.
   */
  sendLoose(m) {
    if (this.move?.readyState !== 'open') return false;
    if (m.t !== 'ping' && (this.#late || this.move.bufferedAmount > 300)) return false;
    try { this.move.send(JSON.stringify(m)); return true; } catch { return false; }
  }

  #broken(why) {
    if (this.state === 'closed' || this.knocking) return;
    this.owner.broken(this, why);
  }

  /** Which wall it is. Its own public addresses tell the phone, and at home none are needed. */
  get wall() {
    if (this.route === this.meeting.home) return 'blocked';
    return !publicAddresses(this.cands).length ? 'sealed' : strictNetwork(this.cands) ? 'strict' : 'blocked';
  }

  /** Given up. Without a word the Mac would knock on for nobody, and have nothing left when the phone is back. */
  async leave() {
    this.#noDoors();
    if (!this.#taken) return;
    const said = this.meeting.say({ type: 'bye', sid: this.sid }, this.meeting.far).catch(() => {});
    await Promise.race([said, new Promise((ok) => setTimeout(ok, PACE.leave))]);
  }

  close() {
    if (this.state === 'closed') return;
    if (this.state !== 'live') this.meeting.forget(); // the old connection may still wake up, and an offer would end it
    this.state = 'closed';
    clearInterval(this.#watching);
    for (const t of this.#timers) clearTimeout(t);
    this.#doors?.close();
    if (this.pc) closePeer(this);
  }
}

/**
 * Keeps a connection as long as it is wanted.
 * on: {phase({phase, trouble, path}), stream(videoReceiver, audioReceiver), message(m), leaving()}
 * Phases: idle, seeking, joining, live, lost. trouble says why nothing was found so far.
 */
class Connection {
  phase = 'idle';
  trouble = '';
  path = '';
  current = null;      // the link in use
  #next = null;        // the link being made
  #tries = 0;
  #timer = 0;
  #doubt = 0;          // the old link counts again when a question from this time on is answered
  #resting = false;    // between two tries
  #costly = false;     // the last one had the Mac knock at thousands of ports
  #seen = [];          // our public addresses in the last one
  #moved = false;      // another address has cut a pause short already, and nothing has come of it so far
  #cuts = [-Infinity, -Infinity]; // when all servers were gone at once, the last two times
  #wanted = false;
  #meeting;

  constructor(keys, on) {
    this.on = on;
    this.#meeting = new Meeting(keys, {
      message: (m, route) => this.#heard(m, route),
      listening: (route) => this.#next?.listening(route),
      nowhere: () => { if (this.#next?.state === 'seeking') this.failed(this.#next, 'offline'); },
      stranger: () => this.#stop('stranger'),
      cut: (servers) => this.#cut(servers),
      clock: (sid) => { if (this.#next && (!sid || this.#next.sid === sid)) this.failed(this.#next, 'clock'); },
    });
  }

  /** Lately a single connection was not enough: then every try makes more of them at once. Also after a new start. */
  get strict() { return Date.now() - settings.get('strictAt') < WEEK; }
  set strict(on) { settings.set('strictAt', on ? Date.now() : 0); }

  get live() { return this.phase === 'live'; }
  get rtt() { return this.current?.rtt ?? 0; }
  /** The pictures come in H.265. */
  get hevc() { return isHEVC(this.current?.pc.remoteDescription?.sdp); }

  /** From the beginning, also when the line is up but brings no picture. It has to go first: alive, it would end the new try. */
  start() { this.why = 'start'; this.#wanted = true; this.#moved = false; this.#tries = 0; this.trouble = ''; this.#drop(); this.#go(); }

  /** The line is fine, but something was agreed on it that no longer holds. Alive, it would end the new try. */
  renew() { this.start(); this.why = 'change'; }

  /** Why the last try began, for the log of the Mac: start, silent, broken, back, away, network, again. */
  why = 'start';

  /** Something changed for the better (app in front, network back, a tap): try now. */
  poke(moved = false) {
    if (!this.#wanted) return;
    if (!this.live) this.why = moved ? 'network' : 'again';
    if (this.live) return this.resume(0);
    this.#tries = 0; this.#moved = false;
    if (this.#next?.knocking && !moved) return this.#to(this.phase); // a new try would begin from nothing
    if (this.#next && performance.now() - this.#next.born < (moved && this.#next.dark ? PACE.told : PACE.young)) return;
    this.#go();
  }

  /** The phone is in a network again, and it may be another one. */
  online() { this.poke(true); }

  /**
   * All servers are gone at once. They have nothing to do with each other, so the phone has left that network, and the Mac
   * would look for it where it no longer is. Not all the time, and not for a single one early on: it may have its own reasons.
   */
  #cut(servers) {
    if (!this.#wanted || this.live || document.hidden || performance.now() - this.#cuts[0] < 10_000) return;
    if (servers < 2 && this.#next?.state === 'seeking') return;
    this.#cuts = [this.#cuts[1], performance.now()];
    this.#tries = 0; this.#moved = false;
    this.#go();
  }

  /**
   * Going from one network to another is no event for a page as long as the phone always has one, and the person has just
   * read that another one would help. The address the world sees tells. Some carriers have many: once has to do.
   */
  async #look(timer) {
    const waiting = () => this.#wanted && this.#timer === timer && this.#resting && !document.hidden;
    while (!this.#moved) {
      await new Promise((ok) => setTimeout(ok, PACE.look));
      const now = waiting() ? await outside() : [];
      if (!waiting()) return;
      if (!now.length || now.some((ip) => this.#seen.includes(ip))) continue;
      this.poke(true);
      this.#moved = true;
    }
  }

  /** Nobody looks any more. A try with many connections is given up, coming back to the front starts a new one. */
  async hide() {
    const link = this.#next;
    if (!link?.many) return;
    await link.leave();
    if (link === this.#next) this.#go();
  }

  /** Back in front after `away` ms: the old connection only gets a moment to prove it is alive. */
  resume(away) {
    if (!this.#wanted) return this.start();
    const link = this.current;
    this.#tries = 0; this.#moved = false;
    if (!link || link.state !== 'live' || away > 9000) { this.trouble = ''; this.why = 'away'; return this.#go(); } // that was then
    this.#resting = false; // if it ends while it is asked, the next try has to begin
    const since = link.wake(), moment = link.rtt ? Math.min(1500, Math.max(900, link.rtt * 3)) : 1500; // a line that has just come up: nobody knows yet how slow it is
    // The radio of a phone needs a moment to wake up as well. As long as anything at all comes in, the line is not dead,
    // and a new one would cost a second without a picture. If only half of it works, #watch notices that.
    const doubt = (left) => setTimeout(() => {
      if (this.current !== link || link.answered >= since || this.#next) return;
      if (left && link.heard >= since) return doubt(left - 1);
      this.why = 'back'; this.#go();
    }, moment);
    doubt(1);
  }

  stop(why = '') {
    this.current?.send({ t: 'bye' });
    this.#stop(why);
  }

  get wanted() { return this.#wanted; }

  /** The person at the Mac pressed pause. It lets go by itself, and refuses until it is resumed. */
  pausedByMac() {
    if (!this.#wanted) return;
    this.trouble = 'paused';
    this.#drop();
    this.#tries = Math.max(this.#tries, 3);
    this.#to('seeking');
    this.#pause();
  }

  send(m) { return this.live && this.current.send(m); }
  sendLoose(m) { return this.live && this.current.sendLoose(m); }

  /** The last picture has to be saved before its stream ends. */
  #drop() {
    if (!this.current) return;
    this.on.leaving();
    this.current.close(); this.current = null;
  }

  #stop(trouble) {
    this.#wanted = false;
    clearTimeout(this.#timer);
    this.#next?.close(); this.#next = null;
    const link = this.current; this.current = null;
    // Give a goodbye the time to leave.
    if (link) {
      this.on.leaving();
      if (link.ctl) link.ctl.onclose = null;
      if (link.state === 'live') setTimeout(() => link.close(), 120); else link.close();
    }
    this.#meeting.close();
    this.trouble = trouble;
    this.#to('idle');
  }

  #to(phase) {
    if (phase === 'lost' && this.live) this.#doubt = this.current.ask();
    this.phase = phase;
    this.on.phase({ phase, trouble: this.trouble, path: this.path });
  }

  #go() {
    clearTimeout(this.#timer);
    this.#next?.close(); this.#next = null;
    this.#resting = document.hidden;
    if (this.#resting) { // nobody is looking: coming back to the front starts the next try
      this.#meeting.close();
      return this.#to(this.current ? 'lost' : 'seeking');
    }
    const link = this.#next = new Link(this, this.#meeting);
    link.born = performance.now(); link.dark = navigator.onLine === false;
    this.#meeting.open();
    this.#to(this.current ? 'lost' : 'seeking');
    link.begin().catch((e) => this.failed(link, 'begin', e));
  }

  #heard(m, route) {
    const link = this.#next;
    if (!link || m.sid !== link.sid) return;
    if (m.type === 'answer' && m.sdp) link.answer(m, route);
    else if (m.type === 'cand' && m.cands) link.candidates(m.cands);
    else if (m.type === 'refuse' && m.why === 'stopped') this.#stop('sentAway'); // the word about it got lost
    else if (m.type === 'refuse') this.failed(link, m.why === 'paused' || m.why === 'clock' ? m.why : 'refused');
  }

  // ---- called by links ----

  /** The Mac may already have dropped the old connection for this offer. */
  offered(link) {
    if (link !== this.#next || !this.current) return;
    this.#drop();
    this.#to('seeking');
  }

  joining(link) {
    if (link !== this.#next) return;
    // Behind a wall every try gets this far and fails again: the explanation stays.
    if (!WALLS.includes(this.trouble)) this.trouble = '';
    this.#drop();
    this.#to('joining');
  }

  opened(link) {
    if (link !== this.#next) return link.close();
    this.#next = null; this.current = link;
    link.since = performance.now();
    setTimeout(() => { if (this.current === link) { this.#tries = 0; this.#moved = false; } }, 2000);
    this.trouble = '';
    this.path = link.route?.name === 'home' ? 'lan' : 'direct';
    this.#meeting.rest();
    this.on.stream(link.video.receiver, link.audio.receiver);
    this.#to('live');
  }

  silent(link) {
    if (link !== this.current || this.#next) return;
    if (navigator.onLine === false) { if (this.phase !== 'lost') this.#to('lost'); return; }
    if (!this.#resting) { this.why = 'silent'; this.#go(); }
  }

  /**
   * The old connection answers again: keep it. But the Mac ends it as soon as a new offer gets there. While a server is
   * asked to take one, its word decides. Otherwise the new try ends first, and then the Mac has to answer once more. That
   * answer may wait behind what got lost in the silence. Word of an end does not, so a round trip without it will do.
   */
  lively(link) {
    if (document.hidden || link !== this.current || this.live || link.answered < this.#doubt || this.#next && this.#meeting.asking) return;
    this.#meeting.rest();
    clearTimeout(this.#timer);
    if (this.#next) {
      this.#next.close(); this.#next = null;
      this.#doubt = link.ask();
      this.#timer = setTimeout(() => { this.#doubt = 0; this.lively(link); }, link.rtt + 150);
      return;
    }
    this.#resting = false;
    this.trouble = '';
    this.#to('live');
  }

  broken(link, why) {
    if (link === this.current) {
      this.#drop();
      if (this.#next || this.#resting) return;
      if (!this.#wanted) return this.#to('idle');
      this.why = 'broken';
      // Came up and fell over at once, again: not so hasty. But the Mac is there, so the pauses stay short.
      if (performance.now() - link.since < 2000 && (this.#tries = Math.min(this.#tries + 1, 2)) > 1) { this.#to('seeking'); this.#pause(); } else this.#go();
    } else if (link === this.#next) this.failed(link, link.state === 'joining' ? 'blocked' : why);
  }

  failed(link, why) {
    if (link !== this.#next) return;
    const { reached, asked } = this.#meeting;
    this.#costly = link.many;
    this.#seen = publicAddresses(link.cands).map((a) => a.ip);
    link.close(); this.#next = null;
    if (why === 'silent') { if (this.trouble !== 'clock') this.trouble = asked ? 'absent' : reached ? 'unasked' : 'offline'; }
    else if (why === 'blocked') this.trouble = link.wall;
    else if (['paused', 'refused', 'clock', 'offline'].includes(why)) this.trouble = why;
    else if (!this.trouble) this.trouble = 'absent';
    if (this.trouble !== 'offline') this.#tries++;
    if (!this.#wanted) return;
    this.#to(this.current ? 'lost' : 'seeking');
    this.#pause();
  }

  #pause() {
    clearTimeout(this.#timer);
    this.#next?.close(); this.#next = null; // word of a pause can come over the old connection in the middle of a try
    this.#resting = true;
    const dark = this.trouble === 'offline', next = PACE.back[Math.min(this.#tries, PACE.back.length - 1)];
    const least = this.#costly && WALLS.includes(this.trouble) && this.#tries > 1 ? PACE.strict : 0;
    const tired = this.#tries >= PACE.tired;
    const wait = (dark ? PACE.dark : tired ? PACE.slow : Math.max(next, least)) * (0.85 + Math.random() * 0.3);
    this.#timer = setTimeout(() => this.#wanted && this.#go(), wait);
    if (!dark && !tired && wait > PACE.look) this.#look(this.#timer);
  }
}

return { STUN, PACE, Connection };
})();

// pairing.js
const $pairing_js = (() => {
// Pairing: the phone shows six digits, a person types them on the Mac, and a shared key results that never
// travelled over the network.
const { newPairingKeys, randomBytes, toB64url, fromB64url, commitment, sameBytes, pairingCode, pairingRoot, deviceId } = $crypto_js;
const { Problem } = $problem_js;
const { isPad } = $words_js;

const SHOW_MS = 150_000; // the Mac gives up on its question as well

async function post(url, body, signal) {
  let r;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', credentials: 'omit', signal });
  } catch { throw new Problem('away'); }
  let j = null;
  try { j = await r.json(); } catch { /* not from our server */ }
  if (r.ok && j) return j;
  throw new Problem(r.status === 404 || r.status === 410 ? 'late' : j?.error ? 'busy' : 'away', j?.error);
}

const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** What the Mac says in the end: {state: approved, denied or late, error: in its own words}. */
async function decision(id, until, signal) {
  let misses = 0;
  while (Date.now() < until && !signal.aborted) {
    const t0 = Date.now();
    try {
      const r = await fetch(`/pair/${encodeURIComponent(id)}`, { cache: 'no-store', credentials: 'omit', signal });
      if (r.status === 404 || r.status === 410) return { state: 'late' };
      const { state, error } = await r.json();
      if (state === 'approved') return { state };
      if (state === 'denied' || r.status === 403) return { state: 'denied', error };
      if (state === 'expired') return { state: 'late' };
      misses = 0;
    } catch { if (++misses > 5) throw new Problem('away'); }
    if (Date.now() - t0 < 700) await pause(700); // it may answer at once with "not yet"
  }
  return { state: 'late' };
}

/** The Mac's side while the phone is in the same network. */
class HomeDesk {
  #id = '';
  constructor(signal) { this.signal = signal; }
  async hello(name, pub) {
    const { id, commit } = await post('/pair', { name, pub }, this.signal);
    this.#id = id;
    return commit;
  }
  nonce(na) { return post(`/pair/${encodeURIComponent(this.#id)}/nonce`, { na }, this.signal); }
  decision(until) { return decision(this.#id, until, this.signal); }
}

/**
 * Runs one pairing. show(step, code) is called with 'busy' and 'code'.
 * Returns {id, root, mac} or throws a Problem. desk is where the Mac is asked.
 */
async function pair(show, signal, desk = new HomeDesk(signal)) {
  try { return await run(show, desk); } finally { desk.close?.(); }
}

async function run(show, desk) {
  show('busy');
  const { privateKey, pub } = await newPairingKeys();
  const na = randomBytes(16);
  const commit = await desk.hello(ownName(), toB64url(pub));
  const theirs = await desk.nonce(toB64url(na));
  let pubMac, nb;
  try {
    pubMac = fromB64url(theirs.pub); nb = fromB64url(theirs.nb);
    if (!sameBytes(await commitment(pubMac, nb), fromB64url(commit))) throw new Problem('danger');
  } catch { throw new Problem('danger'); }
  show('code', await pairingCode(pub, pubMac, na, nb));
  const { state, error } = await desk.decision(Date.now() + SHOW_MS);
  if (state !== 'approved') throw new Problem(state, error);
  const root = await pairingRoot(privateKey, pub, pubMac, na, nb);
  return { id: await deviceId(pub), root, mac: theirs.name ?? '', at: Date.now() };
}

/** iOS does not tell a page the name its owner gave it. */
function ownName() {
  const ua = navigator.userAgent;
  if (isPad(ua, navigator.maxTouchPoints)) return 'iPad';
  return /iPhone/.test(ua) ? 'iPhone' : /Macintosh/.test(ua) ? 'Mac' : '手机';
}

return { pair };
})();

// far.js
const $far_js = (() => {
// The same app at a public address, for a phone that is not at home (DESIGN.md 5.6). There it cannot reach the Mac's own
// pages, and pairing goes over the meeting servers, to a place that only the QR code on the Mac names.
const { fromB64url, importRoot, meetingKeys } = $crypto_js;
const { Meeting, newId } = $meeting_js;
const { Problem } = $problem_js;

const AGAIN_MS = 3000;    // a word can get lost
const WAIT_MS = 11_000;   // the Mac itself thinks for 8 s before it says "not yet"
const NOBODY_MS = 25_000;

/** The key from the QR code. It stands behind the #, so the server that has the page never sees it. */
function invitation(hash = location.hash) {
  return /^#[\w-]{43}$/.test(hash) ? fromB64url(hash.slice(1)) : null;
}

/** The Mac's side of a pairing, as in pairing.js, but far away. */
class FarDesk {
  #meeting = null;
  #sid = newId();
  #hear = null;
  #fail = null;

  constructor(key, signal) { this.key = key; this.signal = signal; }

  async #open() {
    if (this.#meeting) return;
    this.#meeting = new Meeting(await meetingKeys(await importRoot(this.key)), {
      message: (m) => { if (m.type === 'pair' && m.sid === this.#sid && m.pair) this.#hear?.(m.pair); },
      clock: () => this.#fail?.(new Problem('clock')),
      nowhere: () => this.#fail?.(new Problem('offline')),
    });
    this.#meeting.open();
  }

  /** Says one step until the Mac has answered it. Each may be said again as often as one likes. */
  async #ask(step, more, { again = AGAIN_MS, limit = NOBODY_MS } = {}) {
    await this.#open();
    let timer = 0, late = 0;
    const stop = new Promise((_, no) => {
      this.#fail = no;
      this.signal.addEventListener('abort', () => no(new Problem('late')), { once: true });
      late = setTimeout(no, limit, new Problem('away'));
    });
    const answer = new Promise((ok) => { this.#hear = (p) => { if (p.step === step) ok(p); }; });
    const say = () => {
      this.#meeting.forget(); // what still waits for a line
      this.#meeting.say({ type: 'pair', sid: this.#sid, pair: { step, ...more } }, this.#meeting.far).catch(() => {});
      timer = setTimeout(say, again);
    };
    if (this.signal.aborted) throw new Problem('late');
    say();
    try {
      const p = await Promise.race([answer, stop]);
      if (p.error) throw new Problem(p.state === 'expired' ? 'late' : 'busy', p.error);
      return p;
    } finally { clearTimeout(timer); clearTimeout(late); this.#hear = this.#fail = null; }
  }

  async hello(name, pub) { return (await this.#ask('hello', { name, pub })).commit; }
  nonce(na) { return this.#ask('nonce', { na }); }

  async decision(until) {
    while (Date.now() < until) {
      const { state } = await this.#ask('wait', {}, { again: WAIT_MS, limit: Math.max(1000, until - Date.now()) });
      if (state !== 'pending') return { state: state === 'expired' ? 'late' : state };
    }
    return { state: 'late' };
  }

  close() { this.#meeting?.close(); }
}

return { invitation, FarDesk };
})();

// main.js
const $main_js = (() => {
// Puts the parts together: one app, one Mac, one connection.
const { Glass } = $glass_js;
const { View } = $view_js;
const { Pointer, Ripples } = $pointer_js;
const { Input } = $input_js;
const { Mouse } = $mouse_js;
const { Modifiers } = $modifiers_js;
const { Keyboard } = $keyboard_js;
const { KeyBar } = $keybar_js;
const { Controls } = $controls_js;
const { Dock } = $dock_js;
const { HELD } = $row_js;
const { Apps } = $apps_js;
const { Clipboard } = $clipboard_js;
const { Sound } = $sound_js;
const { Screens } = $screens_js;
const { Guide } = $guide_js;
const { Delay } = $stats_js;
const { drawsPerSecond, gauge, isHalved, isSixty } = $loop_js;
const { Offline } = $offline_js;
const { Connection } = $transport_js;
const { meetingKeys } = $crypto_js;
const { pair } = $pairing_js;
const { canHEVC, wantHEVC } = $peer_js;
const { FAR } = $problem_js;
const { FarDesk, invitation } = $far_js;
const { loadPairing, savePairing, forgetPairing, keepForGood } = $vault_js;
const { settings } = $settings_js;
const { S } = $strings_js;

const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);
const INSTALLED = Glass.standalone;
const BLIND_MS = 4500; // connected, but no picture: even a still screen sends one every two seconds
const GAP_MS = 1500;   // the Mac starts its capture anew: mostly the picture is there again after a tenth of a second
const ALONE_MS = 60_000; // without the Mac nobody has to look at the screen for longer
const TOLD_ROW = 3;    // so many visits begin with a word about the row of programs, unless somebody has used it
const TOLD_KEYS = 3;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

class App {
  host = null;
  #calmUntil = 0;      // after a tap on "try again" the reason of the last failure stays away for a moment
  #hiddenAt = 0;
  #lock = null;
  #dark = 0;           // when nobody needs a bright screen any more
  #waitTimer = 0;
  #blindTimer = 0;
  #diagAt = 0;
  #gapTimer = 0;
  #toldHalved = false;
  #told = false;       // the VPN hint is given once
  #fresh = false;      // a new stream was attached
  #wish = null;        // the program chosen last: {m, at, receipt}
  #coming = false;     // the phone's keys are on their way
  #resume = false;     // somebody types on a real keyboard, and only the menu is in between

  constructor() {
    this.root = $('#app');
    const stage = $('.stage'), chrome = $('.chrome');
    this.glass = new Glass(this.root);
    this.view = new View(stage, {
      ask: (m) => this.send(m),
      picture: (first) => this.#picture(first),
      frame: (now, meta) => { this.delay.frame(now, meta); this.#seen(); },
      moved: () => { this.pointer?.redraw(); this.surface(); },
    });
    this.delay = new Delay();
    this.pointer = new Pointer($('.pointer'), this.view, (m) => this.conn?.sendLoose(m) ?? false);
    this.ripples = new Ripples($('.ripples'));
    this.modifiers = new Modifiers((m) => this.send(m), () => { this.bar?.show(); this.keyboard?.shift(); });
    this.input = new Input({
      stage, view: this.view, pointer: this.pointer, ripples: this.ripples, modifiers: this.modifiers,
      send: (m) => {
        if (m.t === 'down' || m.t === 'sys') this.keyboard.forget();
        // Until the Mac says where its caret is, it is where somebody has just clicked.
        if (m.t === 'down') { this.#tapped = [...this.pointer.at]; this.#caret = null; this.#placeTyping(); }
        return this.send(m);
      },
      sendLoose: (m) => this.conn?.sendLoose(m) ?? false,
      lend: (t, ms) => [...this.controls.lend(t, ms), ...this.dock.lend(t, ms)],
      onKeyboard: () => this.keyboard.toggle(),
      onActivity: () => this.#used(),
    });
    this.mouse = new Mouse(this.input);
    this.keyboard = new Keyboard(this.root, this.modifiers, {
      send: (m) => { this.#typedAt = performance.now(); return this.send(m); },
      paste: (text) => this.#paste(text),
      opened: (real) => this.#keys(true, real),
      closed: () => this.#keys(false),
      preview: (text, done) => { if (text || done) this.#typedAt = performance.now(); this.bar.preview(text, done); },
      zoom: (k) => (k ? this.view.zoomBy(k, this.pointer.at) : this.view.glideTo(this.view.camera.fit())),
      own: (what) => { settings.set('toldKeys', TOLD_KEYS); if (what === 'shot') this.controls.shoot(); else this.#order({ t: 'sys', a: what }); },
      real: (is) => { settings.set('realKeys', is); this.controls.real(is); this.#layout(this.glass.port); if (is) this.#tellKeys(); },
      keysUp: () => this.glass.keyboard > 0,
      free: () => !this.controls.isOpen && !this.guide.open,
      watched: (s) => this.send({ t: 'note', s: `shortcut ${s}` }),
    });
    this.bar = new KeyBar(chrome, this.modifiers, { send: (m) => this.send(m), hide: () => this.keyboard.close(), acted: () => this.keyboard.forget(), fold: (v) => { settings.set('keysFolded', v); this.#layout(this.glass.port); } }, settings.get('keysFolded'));
    this.clipboard = new Clipboard((m) => this.send(m));
    this.sound = new Sound((m) => this.send(m), () => this.screens.note(S.soundBlocked, { ms: 0, act: () => this.sound.retry() }));
    this.screens = new Screens(chrome, stage);
    this.apps = new Apps({
      send: (m) => this.send(m),
      list: () => { this.controls.switcher.update(); this.dock.update(); },
      picture: (key) => { this.controls.switcher.picture(key); this.dock.picture(key); },
    });
    // Fingers that came down on something of ours, although they belong to the others on the glass.
    const glass = { joins: (t) => this.input.joins(t), fingers: (list, what, t) => this.input.fingers(list, what, t), cancel: (t) => this.input.cancel(t) };
    this.dock = new Dock(chrome, this.apps, {
      ...glass,
      joins: (t, touch) => this.input.joins(t) || this.input.returns(t, touch),
      trackpad: () => this.input.enabled && this.input.mode === 'pad',
      strokes: (t) => this.input.strokes(t),
      send: (m) => this.#order(m),
      used: () => { if (settings.get('toldRow') === TOLD_ROW) return; settings.set('toldRow', TOLD_ROW); this.screens.note(''); },
    });
    this.controls = new Controls(chrome, this.apps, {
      ...glass,
      send: (m) => { this.dock.drop(); return this.#order(m); },
      keyboard: () => this.keyboard.toggle(),
      shot: () => this.screens.note(S.menu.shotTaken, { ms: 1800 }),
      mode: (v) => { settings.set('mode', v); this.#mode(); },
      quality: (v) => this.#quality(v),
      display: (id) => this.#display(id, true),
      sound: (on) => { this.sound.set(on); this.controls.update({ sound: on }); this.screens.note(on ? S.menu.soundOn : S.menu.soundOff, { ms: 1400 }); },
      guide: () => this.guide.show(this.input.mode, this.dock.place.at),
      disconnect: () => this.conn.stop('stopped'),
      give: () => this.clipboard.give(),
      take: () => this.clipboard.take(),
      copy: (text) => this.clipboard.copy(text),
      opened: () => { this.#resume = this.keyboard.isOpen && !this.#keysUp; this.keyboard.close(); },
      closed: () => { if (this.#resume && this.conn?.live) this.keyboard.open(); else this.keyboard.ready(); },
    });
    this.guide = new Guide(chrome);
    this.offline = new Offline();
    this.pad = $('.pad');
    this.pad.querySelector('p').textContent = S.padHint;

    const mac = settings.get('mac');
    if (mac) this.view.expect(mac);
    this.view.setQuality(this.#grade);
    wantHEVC(settings.get('quality') === 'best');
    this.controls.update({ best: canHEVC(), quality: settings.get('quality'), name: mac?.name ?? '' });
    if (settings.get('realKeys')) { this.keyboard.real = true; this.controls.real(true); this.#tellKeys(); }
    this.#mode();
    this.glass.onChange((port) => this.#layout(port));
    this.#layout(this.glass.port);
    settings.on('corner', () => { this.#room(this.glass.port); this.screens.place(this.view.camera); this.surface(); });
    this.#listen();
  }

  // ---- start ----

  async start() {
    keepForGood();
    if (!params.has('nosw')) this.offline.start();
    if (INSTALLED && navigator.serviceWorker) { this.controls.update({ stored: false }); this.offline.stored.then(() => this.controls.update({ stored: true })); }
    this.#open();
  }

  /** `here`: somebody has decided to use the app where it is, without the Home Screen. */
  async #open(here = false) {
    const slow = setTimeout(() => this.screens.starting('starting'), 400);
    let saved;
    try { saved = await loadPairing(); } catch {
      const t = { ...S.unread, link: [S.unread.anew, () => this.#pair()] };
      this.screens.card('unread', 'key', t, () => { this.screens.hide(); this.#open(here); });
      return;
    } finally { clearTimeout(slow); }
    const iosTab = !Glass.standalone && !params.has('dev') && navigator.maxTouchPoints > 1 && /Safari/.test(navigator.userAgent) && 'standalone' in navigator;
    if (saved) this.#connect(saved);
    else if (iosTab && !here) this.screens.install(() => this.#pair());
    else this.#pair();
  }

  async #pair() {
    this.pairing?.abort();
    const key = FAR ? invitation() : null;
    if (FAR && !key) { this.screens.card('no-code', 'laptop', S.noCode); return; }
    const stop = this.pairing = new AbortController();
    try {
      const p = await pair((step, code) => {
        if (stop.signal.aborted) return;
        if (code) this.#awake(); // somebody is copying the digits
        this.screens.pairing(step, code);
      }, stop.signal, key ? new FarDesk(key, stop.signal) : undefined);
      await this.#keep(p);
    } catch (e) {
      if (stop.signal.aborted) return;
      this.#sleep();
      // Asks the storage first, in case it has found the pairing after all.
      this.screens.pairProblem(e.kind ?? 'away', e.text ?? '', () => this.#open(true));
    }
  }

  /** The Mac has said yes and lets nobody else in, so this pairing is written again until it is stored. */
  async #keep(pairing) {
    try { await savePairing(pairing); } catch {
      this.screens.card('unsaved', 'key', S.unsaved, () => { this.screens.starting('saving'); this.#keep(pairing); });
      return;
    }
    keepForGood();
    this.screens.pairing('done');
    if (pairing.mac) this.controls.update({ name: pairing.mac });
    await pause(900);
    this.#connect(pairing);
  }

  async #connect(pairing) {
    this.conn?.stop();
    this.conn = new Connection(await meetingKeys(pairing.root), {
      phase: (p) => this.#phase(p),
      stream: (video, audio) => this.#stream(video, audio),
      message: (m) => this.#message(m),
      leaving: () => this.view.freeze(),
    });
    this.conn.start();
  }

  send(m) { return this.conn?.send(m) ?? false; }

  /** From the menu. A program somebody has chosen must not get lost with the line: the answer to a question right behind it is the receipt. */
  #order(m) {
    const went = this.send(m);
    this.#wish = m.t === 'app' ? { m, at: Date.now(), receipt: went ? this.apps.ask() : Infinity } : null;
    this.keyboard.forget();
    return went;
  }

  // ---- connection ----

  #phase({ phase, trouble, path }) {
    const live = phase === 'live', had = this.view.hasPicture;
    this.keyboard.enabled = live;
    if (!live) { this.input.drop(); this.input.enabled = false; this.delay.reset(); this.controls.update({ delay: null }); }
    clearTimeout(this.#waitTimer); clearTimeout(this.#blindTimer);
    if (live) { clearTimeout(this.#dark); this.#dark = 0; } else this.#dark ||= setTimeout(() => this.#sleep(), ALONE_MS);
    document.body.dataset.phase = phase;
    switch (phase) {
      case 'live': {
        this.pointer.reset();
        this.#caret = null; this.#diagAt = performance.now() + 8000;
        this.modifiers.clear();
        this.keyboard.forget(); this.keyboard.ready();
        this.apps.begin();
        this.#hello();
        const again = this.#wish && this.apps.answered < this.#wish.receipt && Date.now() - this.#wish.at < 15_000 ? this.#wish.m : null;
        if (again) this.send(again);
        this.#wish = null;
        if (this.controls.isOpen) this.controls.switcher.ask(); else this.apps.ask();
        this.dock.resume(again?.id ?? 0, this.apps.asked);
        this.controls.update({ path });
        if (path === 'lan') this.offline.look(); else this.offline.away();
        this.#awake();
        if (!had) this.screens.starting('ready');
        else if (this.#fresh) this.input.enabled = true;
        else { this.view.thaw(); this.#picture(false); } // the old line woke up again
        this.#fresh = false;
        this.#expect();
        break;
      }
      case 'lost':
      case 'seeking':
      case 'joining': {
        this.view.freeze();
        this.view.dim(had);
        const quiet = performance.now() < this.#calmUntil;
        if (trouble && !quiet) { this.screens.wait(''); this.#leaveControls(); this.screens.trouble(trouble, () => this.#again()); break; }
        if (!had) { this.screens.starting(phase === 'joining' ? 'joining' : 'seeking'); break; }
        this.screens.hide();
        // A hiccup that is over in a moment needs no words.
        this.#waitTimer = setTimeout(() => this.screens.wait(S.lost), 350);
        break;
      }
      case 'idle':
        this.screens.wait('');
        this.#sleep();
        this.#leaveControls();
        if (trouble === 'stranger') this.screens.card('stranger', 'key', S.stranger, async () => { await forgetPairing().catch(() => {}); this.#pair(); });
        else if (trouble === 'replaced') this.screens.card('replaced', 'phone', S.replaced, () => this.conn.start());
        else if (trouble === 'stopped' || trouble === 'sentAway') { this.view.forget(); this.screens.card('stopped', 'unlink', S[trouble], () => this.conn.start()); }
        break;
    }
  }

  #again() {
    this.#calmUntil = performance.now() + 2500;
    if (this.view.hasPicture) { this.screens.hide(); this.screens.wait(S.resuming); } else this.screens.starting('seeking');
    this.conn.poke();
  }

  // ---- the picture ----

  /** The sharpest one needs H.265. Where the Mac or this glass has none, it is the one with 120 pictures. */
  get #grade() { const q = settings.get('quality'); return q === 'best' && !this.conn?.hevc ? 'fast' : q; }
  get #rapid() { return ['fast', 'best'].includes(settings.get('quality')); }

  #quality(v) {
    settings.set('quality', v);
    if (this.#rapid) gauge();
    this.controls.update({ quality: v });
    wantHEVC(v === 'best');
    // The two sides agree on the format once, when they meet.
    if (this.conn?.live && this.conn.hevc !== (v === 'best' && canHEVC())) { this.conn.renew(); return; }
    this.view.setQuality(this.#grade);
    this.send({ t: 'quality', mode: this.#grade });
  }

  #leaveControls() { this.controls.show(false); this.dock.show(false); this.keyboard.close(); }

  #hello() {
    const { w, h } = this.glass.port;
    this.send({ t: 'hello', v: 1, w, h, dpr: devicePixelRatio, standalone: Glass.standalone });
    if (this.#rapid) gauge();
    this.view.setQuality(this.#grade);
    if (this.#grade !== 'auto') this.send({ t: 'quality', mode: this.#grade });
    this.view.askNow();
    if (this.sound.on) this.send({ t: 'audio', on: true });
  }

  /** Comes right before the phase "live" when the connection is a new one. */
  #stream(video, audio) {
    this.#fresh = true;
    this.delay.reset();
    this.view.begin();
    this.#play(this.view.attach(video.track));
    this.sound.attach(audio.track);
  }

  #play(promise) {
    promise.then(() => this.screens.tapToGo(null), (e) => {
      if (e.name !== 'NotAllowedError') return;
      clearTimeout(this.#blindTimer);
      this.screens.tapToGo(() => { this.screens.tapToGo(null); this.#play(this.view.play()); this.#expect(); });
    });
  }

  /** From now on a picture has to come. */
  #expect() {
    this.#came();
    this.#blindTimer = setTimeout(() => this.#noPicture(), BLIND_MS);
  }

  #came() { clearTimeout(this.#blindTimer); clearTimeout(this.#gapTimer); this.#gapTimer = 0; }

  #noPicture() {
    // It has agreed to a format and then shows nothing: the other one has always worked.
    if (this.conn?.live && this.conn.hevc && !document.hidden && this.screens.go.hidden && this.screens.shown !== 'permission') {
      this.#quality('fast');
      return this.screens.note(S.noBest, { ms: 6000 });
    }
    // Nobody is looking, the phone itself wants a tap first, or a missing permission says it all.
    if (!this.conn?.live || document.hidden || !this.screens.go.hidden || this.screens.shown === 'permission') return;
    this.screens.wait('');
    this.#leaveControls();
    this.screens.card('no-picture', 'eye', S.noPicture, () => this.conn.start());
  }

  /** With every frame of the Mac. */
  #seen() {
    if (!this.view.placed) return;
    this.#came();
    // macOS can refuse the picture although the permission is there. Only the next picture tells that this is over.
    const { shown } = this.screens;
    if (shown === 'no-picture' || shown === 'permission' && this.host?.perm?.screen) this.#picture(false);
  }

  /** The new picture is in place. */
  #picture(first) {
    if (!this.conn?.live) return;
    clearTimeout(this.#waitTimer); this.#came();
    this.screens.wait(''); this.screens.hide();
    if (!this.view.video.paused) this.screens.tapToGo(null); // a single still frame may come without a tap
    this.view.dim(false);
    this.controls.show(true); this.dock.show(true); this.apps.fetch();
    this.input.enabled = true;
    this.pointer.redraw();
    this.surface();
    document.body.classList.add('has-picture');
    if (first) this.#welcome();
  }

  async #welcome() {
    if (!settings.get('guided')) {
      await pause(500);
      await this.guide.show(this.input.mode, this.dock.place.at);
      settings.set('guided', true);
      settings.set('toldRow', TOLD_ROW); // one of the cards
    }
    this.surface();
    const told = settings.get('toldRow');
    if (told < TOLD_ROW) {
      await pause(1500);
      if (await this.#quiet(() => settings.get('toldRow') < TOLD_ROW)) { settings.set('toldRow', told + 1); this.screens.note(S.howToSwitch[this.dock.place.at], { ms: 6000 }); }
    }
    if (!INSTALLED) return;
    await this.offline.stored;
    if (await this.#quiet(() => !settings.get('toldStored'))) { settings.set('toldStored', true); this.screens.note(S.stored, { ms: 3600 }); }
  }

  /** Resolves when nothing else is on the glass, with false if there is no need any more. */
  async #quiet(needed) {
    while (needed()) {
      if (this.conn?.live && !this.guide.open && !this.controls.isOpen && !document.hidden && !this.screens.busy) return true;
      await pause(500);
    }
    return false;
  }

  // ---- messages from the Mac ----

  #message(m) {
    switch (m.t) {
      case 'region': this.view.onRegion(m); break;
      case 'cur': this.pointer.truth(m); break;
      case 'curImg': this.pointer.addImage(m); break;
      case 'host': this.#hostChanged(m); break;
      case 'hstats': this.delay.host = m; break;
      case 'caret': this.#caretIs(m); break;
      case 'clip': this.clipboard.answer(m); break;
      case 'apps': this.apps.heard(m); break;
      case 'icon': this.apps.came(m); break;
      case 'notice': this.#notice(m); break;
    }
  }

  #hostChanged(m) {
    if (!Array.isArray(m.displays) || !m.displays.length) return;
    const before = this.host;
    this.host = m;
    const keep = m.displays.find((d) => d.id === this.view.display) ?? m.displays.find((d) => d.main) ?? m.displays[0];
    this.#display(keep.id);
    this.controls.update({ name: m.name, displays: m.displays });
    if (m.perm && !m.perm.screen) this.#noScreen();
    else if (this.screens.shown === 'permission') {
      if (this.view.hasPicture) this.#picture(false); else this.screens.starting('ready');
      this.#expect();
    }
    if (m.perm?.input && before?.perm && !before.perm.input) this.screens.note('');
  }

  #display(id, chosen = false) {
    const d = this.host?.displays.find((x) => x.id === id);
    if (!d) return;
    if (chosen) this.send({ t: 'display', d: id });
    this.view.setDisplay(d);
    this.controls.update({ display: id });
    if (d.main) settings.set('mac', { name: this.host.name, w: d.w, h: d.h });
    this.screens.place(this.view.camera);
  }

  #noScreen() { this.screens.wait(''); this.screens.card('permission', 'eye', S.permScreen); }

  #notice(m) {
    switch (m.k) {
      case 'screenPermission': this.#noScreen(); break;
      // Whoever has just chosen a program hears why nothing comes of it.
      case 'inputPermission': this.dock.drop(); this.screens.note(S.permInput, { ms: 6000 }); break;
      case 'locked': this.dock.drop(); this.screens.note(S.locked, { ms: 5000 }); break;
      // Counted from the first of several, or they would put it off for ever.
      case 'noPicture': this.#gapTimer ||= setTimeout(() => { this.#gapTimer = 0; this.#noPicture(); }, GAP_MS); break;
      case 'paused': this.conn.pausedByMac(); break;
      case 'replaced': this.conn.stop('replaced'); break;
      case 'stopped': this.conn.stop('sentAway'); break;
    }
  }

  // ---- layout ----

  /** The row of programs takes its place, and the picture what is left. */
  #room(port) {
    // The small bar of iPadOS would lie on the programs. On upright glass there is room above it, on wide glass beside it.
    const held = this.dock.held = this.keyboard.real && navigator.maxTouchPoints > 1 && Math.min(port.w, port.h) > 600;
    if (held && port.h >= port.w) port = { ...port, bottom: Math.max(port.bottom, HELD.high) };
    port = { ...port, room: this.dock.layout(port) };
    this.view.setPort(port);
    return port;
  }

  #layout(port) {
    const landscape = port.w > port.h;
    document.body.classList.toggle('landscape', landscape);
    port = this.#room(port);
    this.glass.setBar(this.bar.place(this.keyboard.isOpen && this.glass.keyboard ? this.glass.keysTop : null, landscape, port.h - Math.max(76, port.room.bottom)));
    this.#typing();
    this.view.keepVisible(this.keyboard.isOpen && this.view.camera.keyboardUp ? this.#line.middle : null);
    this.screens.place(this.view.camera);
    this.controls.layout(port);
    this.pointer.redraw();
    this.surface();
  }

  /** The keyboard slides in; its size is known from last time, so everything can move along with it. A real one brings no keys. */
  #keys(open, real) {
    const { w, h } = this.glass.port, last = settings.get('keys')?.[w > h ? 'wide' : 'tall'];
    this.modifiers.clear();
    this.#coming = open && !real && last !== 0;
    this.glass.expect(open ? (this.#coming && last) || null : 0, () => { this.#coming = false; this.#typing(); });
    this.#layout(this.glass.port);
    this.#placeTyping();
  }

  #offAt = 0;

  // Where the Mac will write the next letter, in points of its display.
  #caret = null; #tapped = null; #typedAt = -Infinity;

  #caretIs({ d, x, y, h }) {
    this.bar.settle();
    this.#caret = [d, x, y, h].every(Number.isFinite) && h > 0 ? { d, x, y, h } : null;
    this.#placeTyping();
    // Whoever types wants to see it, also in an enlarged picture. Whoever only looks around is left alone.
    if (this.#caret?.d === this.view.display && this.keyboard.isOpen && performance.now() - this.#typedAt < 1500) this.view.follow(...this.#line.middle);
  }

  get #line() {
    const c = this.#caret?.d === this.view.display ? this.#caret : null, [px, py] = this.#tapped ?? this.pointer.at;
    const line = c ?? { x: px, y: py - 10, h: 20 };
    return { ...line, middle: [line.x, line.y + line.h / 2] };
  }

  /** The unfinished word and the candidates of the input method belong to the caret, wherever the picture is moved to. */
  #placeTyping() {
    if (!this.bar) return;
    const c = this.view.camera, { w, h, top } = c.port, line = this.#line, [x, y] = c.toPhone(line.x, line.y), high = Math.max(10, line.h * c.s);
    this.bar.spot({ x, y, h: high, w });
    // With keys on the glass the candidates are above those, and a field below them would push the page up.
    const low = this.#keysUp ? c.port.floor - 40 : h - 30, small = this.#keysUp && Math.min(w, h) < 600;
    this.keyboard.moveTo(Math.min(Math.max(x, 4), w - 60), small ? top + 8 : Math.min(Math.max(y + high - 20, top), low));
  }

  /** By way of the Mac's clipboard. */
  #paste(text) {
    if (this.clipboard.put(text) !== 'long') { this.send({ t: 'combo', mods: ['meta'], code: 'KeyV' }); return; }
    this.keyboard.forget();
    this.screens.note(S.clip.long);
  }

  /** The phone's own keys are on the glass, or will be in a moment. */
  get #keysUp() { return this.keyboard.isOpen && (this.glass.keyboard > 0 || this.#coming); }

  /** Shortcuts nobody knows of are none. */
  async #tellKeys() {
    const told = () => settings.get('toldKeys');
    if (told() >= TOLD_KEYS || !await this.#quiet(() => told() < TOLD_KEYS && this.keyboard.real)) return;
    settings.set('toldKeys', told() + 1); this.screens.note(S.ownKeys, { ms: 7000 });
  }

  /** Once in a visit, and twice in all: whoever leaves it on has a reason. */
  async #tellHalved() {
    if (this.#toldHalved) return;
    this.#toldHalved = true;
    const told = () => settings.get('toldHalved');
    if (told() >= 2 || !await this.#quiet(() => told() < 2 && isHalved())) return;
    settings.set('toldHalved', told() + 1); this.screens.note(S.halved, { ms: 8000 });
  }

  #typing() {
    // The board has been taken off. But while the iPad is being turned it looks the same for a moment.
    if (this.glass.keyboard > 0 && this.keyboard.real) this.#offAt ||= setTimeout(() => { this.#offAt = 0; if (this.glass.keyboard > 0) this.keyboard.hold(false); }, 700);
    const { w, h } = this.glass.port, open = this.keyboard.isOpen, keys = this.glass.keyboard;
    if (open && (keys || !this.#coming)) settings.set('keys', { ...settings.get('keys'), [w > h ? 'wide' : 'tall']: keys });
    this.controls.typing(open, this.#keysUp);
    this.dock.typing(this.#keysUp);
  }

  #mode() {
    const mode = settings.get('mode');
    this.input.setMode(mode);
    document.body.dataset.mode = mode;
    this.controls.update({ mode });
    this.surface();
  }

  /** The free space below the whole picture looks like the trackpad it is, with "slide here" until somebody did. */
  surface() {
    this.#placeTyping();
    if (!this.pad) return;
    const c = this.view.camera, { h, room: { bottom } } = c.port, top = c.oy + c.disp.h * c.s + 16, room = h - bottom - top;
    for (const el of [this.controls, this.dock]) el.beside(c.ox, c.oy, c.disp.w * c.s, c.disp.h * c.s);
    const on = this.input.mode === 'pad' && this.view.hasPicture && c.portrait && c.zoom < 1.01 && !this.#keysUp && room > 160;
    this.pad.classList.toggle('on', on);
    if (!on) return;
    this.pad.style.top = `${top}px`; this.pad.style.height = `${room}px`;
    this.pad.classList.toggle('hint', settings.get('hintPad') && !this.guide.open);
  }

  #used() {
    if (settings.get('hintPad') && this.input.gestures.phase === 'move') { settings.set('hintPad', false); this.surface(); }
  }

  // ---- the world outside ----

  #listen() {
    addEventListener('focus', () => this.keyboard.ready());
    document.addEventListener('visibilitychange', () => (document.hidden ? this.#away() : this.#back()));
    addEventListener('pageshow', (e) => { if (e.persisted) this.#back(); });
    addEventListener('pagehide', (e) => { if (!e.persisted) this.send({ t: 'bye' }); });
    addEventListener('online', () => this.conn?.online());
    this.view.video.addEventListener('pause', () => { if (!document.hidden && this.conn?.live) this.#play(this.view.play()); });
    setInterval(() => this.#second(), 1000);
  }

  #away() {
    this.#hiddenAt = Date.now(); // the other clock stands still while the phone sleeps
    this.conn?.hide();
    clearTimeout(this.#blindTimer);
    this.controls.away(); this.dock.drop();
    this.keyboard.close();
    this.input.drop();
    this.view.freeze();
  }

  #back() {
    const away = this.#hiddenAt ? Date.now() - this.#hiddenAt : 0;
    this.#hiddenAt = 0;
    if (this.conn && this.conn.wanted) this.conn.resume(away);
    if (this.conn?.live) { this.#play(this.view.play()); this.view.thaw(); this.#awake(); this.#expect(); }
    this.sound.retry();
  }

  async #awake() {
    if (this.#lock && !this.#lock.released) return;
    try { this.#lock = await navigator.wakeLock?.request('screen'); } catch { this.#lock = null; }
  }
  #sleep() { this.#lock?.release?.().catch(() => {}); this.#lock = null; }

  #sixty = false;
  #introduced = null;

  async #second() {
    const { conn } = this;
    if (!conn?.live || document.hidden) return;
    await this.delay.poll(conn.current?.pc);
    const ms = conn.live ? this.delay.total(conn.rtt) : null;
    this.controls.update({ delay: ms });
    if (ms !== null && this.#introduced !== conn.current) { this.#introduced = conn.current; this.send({ t: 'note', s: `device ${self()}` }); }
    // For the log of the Mac: what really arrives here cannot be measured anywhere else.
    if (ms !== null && performance.now() > this.#diagAt) {
      const { host, glass, assembly, decoded } = this.delay.parts;
      // More often while something moves, for that is when the numbers mean something.
      this.#diagAt = performance.now() + (this.delay.fps >= 20 ? 60_000 : 300_000);
      this.send({ t: 'diag', rtt: Math.round(conn.rtt), delay: Math.round(ms), glass: Math.round(glass ?? 0), fps: this.delay.fps, dec: Math.round(decoded), raf: drawsPerSecond(), hf: Math.round(host?.fps ?? 0), cap: host?.capMs, enc: host?.encMs, out: Math.round(assembly) });
    }
    if (isHalved()) this.#tellHalved();
    if (isSixty() !== this.#sixty) this.controls.update({ sixty: this.#sixty = isSixty() });
    if (ms !== null && this.delay.staysHigh(ms) && !this.#told) { this.#told = true; this.screens.note(S.slow, { ms: 7000 }); }
  }
}

/** What this glass is and can: decides how sharp a picture may be, and helps to understand its input method. */
function self() {
  const video = [...new Set((RTCRtpReceiver.getCapabilities?.('video')?.codecs ?? []).map((c) => c.mimeType.slice(6)))];
  return `${screen.width}x${screen.height}@${devicePixelRatio} ${(navigator.userAgent.match(/(OS \d[\d_]*|Version\/[\d.]+|AppleWebKit\/[\d.]+)/g) ?? []).join(' ')} video ${video.join(',')}`;
}

const app = new App();
app.start();

// The dev host and the tests look inside; nothing else changes.
if (params.has('dev')) {
  window.__suishen = {
    app, settings,
    get state() { return { ...app.view.state, phase: app.conn?.phase ?? 'none', trouble: app.conn?.trouble ?? '', screen: app.screens.shown, mode: app.input.mode, keyboard: app.keyboard.state }; },
    get stats() { return { rtt: app.conn?.rtt ?? 0, delay: app.conn?.live ? app.delay.total(app.conn.rtt) : null, frames: app.view.frames, ...app.delay.parts }; },
    get region() { return app.view.shown; },
    get pointer() { return { x: app.pointer.x, y: app.pointer.y, ...app.pointer.debug }; },
    toPhone: (x, y) => app.view.camera.toPhone(x, y),
    toMac: (x, y) => app.view.camera.toMac(x, y),
    keyboard: (height) => app.glass.pretendKeyboard(height),
  };
}

return {  };
})();
