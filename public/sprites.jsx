// Procedural pixel-art sprite + tile generators.
// Everything draws into an offscreen canvas at native pixel scale (no anti-aliasing),
// and the consumer scales it up via image-rendering: pixelated.

const TILE = 16;       // world tile size in source pixels
const SCALE = 3;       // display scale
const PX = TILE * SCALE;

// ── tiny RNG so sprites are deterministic per agent id ─────────────────────
function mulberry32(seed) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ── palettes (cozy, muted, warm) ───────────────────────────────────────────
const SKIN  = ['#f5d0a9', '#e6b48b', '#c98a5b', '#8c5a3c', '#5a3a26', '#efc7a3'];
const HAIR  = ['#2a1a10', '#5a3520', '#8a4a20', '#c9882c', '#e6c878', '#9a3a2a', '#46342a', '#cfcfcf'];
const SHIRT = ['#6ba368', '#c75c4a', '#e0a23a', '#7a8cc4', '#9b6cc4', '#3a8a8a', '#d96d8e', '#4a5a8a', '#b8543a'];
const PANT  = ['#3a3a4a', '#2a2a2a', '#5a4a3a', '#3a5a3a', '#4a3a5a', '#6a4a3a'];
const SHOE  = ['#1a1410', '#3a2515', '#5a3a26'];
const ACCENT = ['#f5e6c8', '#3a2515', '#e6b48b'];
const HAIR_STYLE = ['short', 'long', 'spike', 'cap'];
const SHIRT_STYLE = ['tee', 'hoodie', 'jacket', 'overalls'];
const BOTTOM_STYLE = ['pants', 'shorts'];

const STATUS_COLOR = {
  working:  '#6ba368',
  idle:     '#f4c860',
  coffee:   '#c9882c',
  walking:  '#7a8cc4',
  error:    '#c75c4a',
};

// ── helpers ────────────────────────────────────────────────────────────────
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  return { c, ctx };
}
function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
function isHexColor(value) { return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value); }
function hairStyleIndex(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < HAIR_STYLE.length) return value;
  if (typeof value !== 'string') return null;
  const idx = HAIR_STYLE.indexOf(value.toLowerCase());
  if (idx !== -1) return idx;
  return /^[0-3]$/.test(value) ? Number(value) : null;
}
function optionValue(value, options) {
  if (typeof value !== 'string') return null;
  const normalized = value.toLowerCase();
  return options.includes(normalized) ? normalized : null;
}

function agentPartsFor(id, appearance) {
  const rng = mulberry32(hashSeed(id));
  const defaults = {
    skin: pick(rng, SKIN),
    hair: pick(rng, HAIR),
    shirt: pick(rng, SHIRT),
    pant: pick(rng, PANT),
    shoe: pick(rng, SHOE),
    hairStyle: Math.floor(rng() * 4),
    shirtStyle: 'tee',
    bottomStyle: 'pants',
    hasGlasses: rng() < 0.35,
    accent: pick(rng, ACCENT),
  };
  if (!appearance || typeof appearance !== 'object') return defaults;
  const p = { ...defaults };
  for (const field of ['skin', 'hair', 'shirt', 'pant', 'shoe', 'accent']) {
    if (isHexColor(appearance[field])) p[field] = appearance[field].toLowerCase();
  }
  const hs = hairStyleIndex(appearance.hairStyle);
  if (hs != null) p.hairStyle = hs;
  const shirtStyle = optionValue(appearance.shirtStyle, SHIRT_STYLE);
  if (shirtStyle) p.shirtStyle = shirtStyle;
  const bottomStyle = optionValue(appearance.bottomStyle, BOTTOM_STYLE);
  if (bottomStyle) p.bottomStyle = bottomStyle;
  if (typeof appearance.hasGlasses === 'boolean') p.hasGlasses = appearance.hasGlasses;
  return p;
}

// ── AGENT SPRITE ───────────────────────────────────────────────────────────
// 16x24 source. 4 directions: down, left, right, up. 2 frames each (idle bob).
// Sheet is 8 cols × 2 rows: top row = neutral expression, bottom row = happy.
// Frame layout per row: [0..1]=down, [2..3]=left, [4..5]=right, [6..7]=up.
function generateAgent(id, appearance) {
  const parts = agentPartsFor(id, appearance);
  const W = 16, H = 24, FRAMES = 8, EXPRESSIONS = 2;
  const { c, ctx } = makeCanvas(W * FRAMES, H * EXPRESSIONS);

  for (let exp = 0; exp < EXPRESSIONS; exp++) {
    for (let f = 0; f < FRAMES; f++) {
      const dir = Math.floor(f / 2);   // 0 down, 1 left, 2 right, 3 up
      const step = f % 2;               // 0 / 1 idle bob
      const ox = f * W;
      const oy = exp * H;
      drawAgentFrame(ctx, ox, oy, parts, dir, step, exp);
    }
  }
  return { canvas: c, palette: parts, hairStyle: parts.hairStyle };
}

function drawAgentFrame(ctx, ox, oy, p, dir, step, expression = 0) {
  // Body proportions: head 8x8, torso 8x6, legs 8x4 -> 24 tall, 8 wide centered in 16
  const bx = ox + 4; // body x offset
  const bob = step ? 1 : 0;

  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(ox + 3, oy + 22, 10, 1);

  // legs (with walk frame swap)
  ctx.fillStyle = p.pant;
  const legTop = p.bottomStyle === 'shorts' ? 17 : 18;
  const legHeight = p.bottomStyle === 'shorts' ? 2 : 4;
  if (step === 0) {
    ctx.fillRect(bx + 1, oy + legTop, 2, legHeight);
    ctx.fillRect(bx + 5, oy + legTop, 2, legHeight);
  } else {
    // alternating
    if (p.bottomStyle === 'shorts') {
      ctx.fillRect(bx + 1, oy + legTop, 2, legHeight);
      ctx.fillRect(bx + 5, oy + legTop, 2, legHeight);
      ctx.fillStyle = p.skin;
      ctx.fillRect(bx + 1, oy + 19, 2, 3);
      ctx.fillRect(bx + 5, oy + 19, 2, 3);
    } else {
      ctx.fillRect(bx + 1, oy + legTop, 2, Math.max(1, legHeight - 1));
      ctx.fillRect(bx + 5, oy + legTop, 2, Math.max(1, legHeight - 1));
      ctx.fillRect(bx + 1, oy + 21, 3, 1);
      ctx.fillRect(bx + 4, oy + 21, 3, 1);
    }
  }
  if (p.bottomStyle === 'shorts' && step === 0) {
    ctx.fillStyle = p.skin;
    ctx.fillRect(bx + 1, oy + 19, 2, 3);
    ctx.fillRect(bx + 5, oy + 19, 2, 3);
  }
  ctx.fillStyle = p.shoe;
  ctx.fillRect(bx + 1, oy + 22, 2, 1);
  ctx.fillRect(bx + 5, oy + 22, 2, 1);

  // torso
  ctx.fillStyle = p.shirt;
  if (p.shirtStyle === 'hoodie') {
    ctx.fillRect(bx, oy + 11 - bob, 8, 7 + bob);
    ctx.fillStyle = p.accent;
    ctx.fillRect(bx + 3, oy + 12 - bob, 1, 4);
    ctx.fillRect(bx + 5, oy + 12 - bob, 1, 4);
    ctx.fillRect(bx + 2, oy + 15 - bob, 4, 1);
  } else if (p.shirtStyle === 'jacket') {
    ctx.fillRect(bx, oy + 12 - bob, 8, 6 + bob);
    ctx.fillStyle = p.accent;
    ctx.fillRect(bx + 3, oy + 12 - bob, 2, 6 + bob);
    ctx.fillStyle = p.shirt;
    ctx.fillRect(bx, oy + 12 - bob, 2, 6 + bob);
    ctx.fillRect(bx + 6, oy + 12 - bob, 2, 6 + bob);
  } else if (p.shirtStyle === 'overalls') {
    ctx.fillRect(bx, oy + 12 - bob, 8, 6 + bob);
    ctx.fillStyle = p.pant;
    ctx.fillRect(bx + 1, oy + 12 - bob, 2, 6 + bob);
    ctx.fillRect(bx + 5, oy + 12 - bob, 2, 6 + bob);
    ctx.fillRect(bx + 2, oy + 15 - bob, 4, 3 + bob);
    ctx.fillStyle = p.accent;
    ctx.fillRect(bx + 2, oy + 13 - bob, 1, 1);
    ctx.fillRect(bx + 5, oy + 13 - bob, 1, 1);
  } else {
    ctx.fillRect(bx, oy + 12 - bob, 8, 6 + bob);
    ctx.fillStyle = p.accent;
    ctx.fillRect(bx, oy + 14 - bob, 8, 1);
  }

  // arms
  ctx.fillStyle = p.shirt;
  ctx.fillRect(bx - 1, oy + 12 - bob, 1, 5);
  ctx.fillRect(bx + 8, oy + 12 - bob, 1, 5);
  // hands
  ctx.fillStyle = p.skin;
  ctx.fillRect(bx - 1, oy + 17, 1, 1);
  ctx.fillRect(bx + 8, oy + 17, 1, 1);

  // head
  ctx.fillStyle = p.skin;
  ctx.fillRect(bx, oy + 4 - bob, 8, 8);

  // hair
  ctx.fillStyle = p.hair;
  if (p.hairStyle === 0) { // short
    ctx.fillRect(bx, oy + 4 - bob, 8, 2);
    ctx.fillRect(bx, oy + 4 - bob, 1, 4);
    ctx.fillRect(bx + 7, oy + 4 - bob, 1, 4);
  } else if (p.hairStyle === 1) { // long
    ctx.fillRect(bx - 1, oy + 4 - bob, 10, 3);
    ctx.fillRect(bx - 1, oy + 4 - bob, 1, 8);
    ctx.fillRect(bx + 8, oy + 4 - bob, 1, 8);
  } else if (p.hairStyle === 2) { // spike
    ctx.fillRect(bx, oy + 4 - bob, 8, 2);
    ctx.fillRect(bx + 1, oy + 3 - bob, 2, 1);
    ctx.fillRect(bx + 5, oy + 3 - bob, 2, 1);
  } else { // cap
    ctx.fillRect(bx - 1, oy + 4 - bob, 10, 2);
    ctx.fillRect(bx, oy + 3 - bob, 6, 1);
  }

  // face — full face for down/left/right; back of head when facing up
  if (dir !== 3) {
    // Eye positions shift slightly toward facing direction so sideways views
    // still read as "the same face from a different angle" rather than profile.
    let eyeAX, eyeBX;
    if (dir === 1) { eyeAX = bx + 1; eyeBX = bx + 4; }       // left
    else if (dir === 2) { eyeAX = bx + 3; eyeBX = bx + 6; }  // right
    else { eyeAX = bx + 2; eyeBX = bx + 5; }                  // down
    const eyeY = oy + 8 - bob;

    ctx.fillStyle = '#1a1410';
    if (expression === 1) {
      // happy ^_^ — short curved closed eyes, 2px wide
      ctx.fillRect(eyeAX, eyeY, 2, 1);
      ctx.fillRect(eyeBX, eyeY, 2, 1);
    } else {
      ctx.fillRect(eyeAX, eyeY, 1, 1);
      ctx.fillRect(eyeBX, eyeY, 1, 1);
    }

    // mouth
    let mouthX;
    if (dir === 1) mouthX = bx + 1;
    else if (dir === 2) mouthX = bx + 4;
    else mouthX = bx + 3;
    if (expression === 1) {
      // big grin — wider center bar with upturned corners
      const grinX = mouthX - 1;
      ctx.fillRect(grinX + 1, oy + 11 - bob, 3, 1);
      ctx.fillRect(grinX, oy + 10 - bob, 1, 1);
      ctx.fillRect(grinX + 4, oy + 10 - bob, 1, 1);
    } else {
      ctx.fillRect(mouthX, oy + 10 - bob, 2, 1);
    }

    if (p.hasGlasses) {
      // glasses across both eyes for any face-visible direction
      ctx.fillStyle = '#1a1410';
      ctx.fillRect(eyeAX - 1, oy + 7 - bob, 3, 2);
      ctx.fillRect(eyeBX - 1, oy + 7 - bob, 3, 2);
      // restore eye dots/curves on top of frames
      ctx.fillStyle = p.skin;
      ctx.fillRect(eyeAX, eyeY, 1, 1);
      ctx.fillRect(eyeBX, eyeY, 1, 1);
      ctx.fillStyle = '#1a1410';
      if (expression === 1) {
        ctx.fillRect(eyeAX, eyeY, 2, 1);
        ctx.fillRect(eyeBX, eyeY, 2, 1);
      } else {
        ctx.fillRect(eyeAX, eyeY, 1, 1);
        ctx.fillRect(eyeBX, eyeY, 1, 1);
      }
    }
  }
}

// ── FURNITURE & TILES ──────────────────────────────────────────────────────
// All return canvases sized to their footprint in source pixels.

function tileFloor() {
  const { c, ctx } = makeCanvas(TILE, TILE);
  // wood plank
  ctx.fillStyle = '#a26a3c';
  ctx.fillRect(0, 0, TILE, TILE);
  ctx.fillStyle = '#b8804a';
  ctx.fillRect(0, 1, TILE, 6);
  ctx.fillRect(0, 9, TILE, 6);
  // grain
  ctx.fillStyle = '#8c5428';
  ctx.fillRect(0, 0, TILE, 1);
  ctx.fillRect(0, 8, TILE, 1);
  ctx.fillRect(2, 3, 4, 1);
  ctx.fillRect(9, 4, 5, 1);
  ctx.fillRect(3, 11, 6, 1);
  ctx.fillRect(10, 12, 4, 1);
  // plank divider
  ctx.fillStyle = '#6a3e1a';
  ctx.fillRect(0, 7, TILE, 1);
  return c;
}

function tileRug(color = '#9b3a2a') {
  const { c, ctx } = makeCanvas(TILE, TILE);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, TILE, TILE);
  ctx.fillStyle = '#f5e6c8';
  ctx.fillRect(1, 1, TILE - 2, 1);
  ctx.fillRect(1, TILE - 2, TILE - 2, 1);
  ctx.fillRect(1, 1, 1, TILE - 2);
  ctx.fillRect(TILE - 2, 1, 1, TILE - 2);
  // diamond pattern
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(7, 4, 2, 2);
  ctx.fillRect(4, 7, 2, 2);
  ctx.fillRect(10, 7, 2, 2);
  ctx.fillRect(7, 10, 2, 2);
  return c;
}

function tileWallTop() {
  // top wall section (32 wide × 32 tall): wall + wainscot + crown
  const W = 16, H = 16;
  const { c, ctx } = makeCanvas(W, H);
  ctx.fillStyle = '#e8d5a8'; // upper wall (cream wallpaper)
  ctx.fillRect(0, 0, W, H);
  // subtle dots
  ctx.fillStyle = '#d6c08e';
  for (let y = 2; y < H; y += 4) for (let x = 2; x < W; x += 4) ctx.fillRect(x, y, 1, 1);
  return c;
}
function tileWainscot() {
  const W = 16, H = 16;
  const { c, ctx } = makeCanvas(W, H);
  ctx.fillStyle = '#5a3a26';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#7a4a30';
  ctx.fillRect(0, 1, W, 13);
  ctx.fillStyle = '#3a2515';
  ctx.fillRect(0, 0, W, 1);
  ctx.fillRect(0, 14, W, 2);
  // panels
  ctx.fillStyle = '#5a3a26';
  ctx.fillRect(7, 2, 2, 11);
  return c;
}

function deskWithMonitor(monitorOn = true) {
  // 48 wide × 24 tall: desk + monitor + chair behind
  const W = 48, H = 28;
  const { c, ctx } = makeCanvas(W, H);
  // chair (behind desk, peeks)
  ctx.fillStyle = '#3a2515';
  ctx.fillRect(20, 18, 8, 8);
  ctx.fillStyle = '#5a3a26';
  ctx.fillRect(21, 19, 6, 6);
  // desk top
  ctx.fillStyle = '#7a4a30';
  ctx.fillRect(0, 12, W, 8);
  ctx.fillStyle = '#5a3a26';
  ctx.fillRect(0, 12, W, 1);
  ctx.fillRect(0, 19, W, 1);
  // legs
  ctx.fillStyle = '#3a2515';
  ctx.fillRect(2, 20, 2, 6);
  ctx.fillRect(W - 4, 20, 2, 6);
  // monitor
  ctx.fillStyle = '#1a1410';
  ctx.fillRect(16, 0, 16, 12);
  ctx.fillStyle = monitorOn ? '#5a8aa0' : '#2a2a2a';
  ctx.fillRect(17, 1, 14, 10);
  if (monitorOn) {
    // code lines
    ctx.fillStyle = '#9bd0c4';
    ctx.fillRect(18, 3, 6, 1);
    ctx.fillRect(18, 5, 9, 1);
    ctx.fillRect(20, 7, 5, 1);
    ctx.fillRect(18, 9, 7, 1);
  }
  // stand
  ctx.fillStyle = '#1a1410';
  ctx.fillRect(23, 11, 2, 2);
  ctx.fillRect(20, 13, 8, 1);
  // keyboard
  ctx.fillStyle = '#2a2a2a';
  ctx.fillRect(18, 14, 12, 2);
  ctx.fillStyle = '#5a5a5a';
  for (let x = 19; x < 30; x += 2) ctx.fillRect(x, 15, 1, 1);
  // mug on desk
  ctx.fillStyle = '#c75c4a';
  ctx.fillRect(36, 10, 4, 4);
  ctx.fillStyle = '#f5e6c8';
  ctx.fillRect(37, 11, 2, 1);
  // plant
  ctx.fillStyle = '#3a8a4a';
  ctx.fillRect(4, 8, 4, 4);
  ctx.fillStyle = '#6ba368';
  ctx.fillRect(5, 7, 2, 1);
  ctx.fillRect(3, 9, 1, 1);
  ctx.fillRect(8, 9, 1, 1);
  ctx.fillStyle = '#5a3a26';
  ctx.fillRect(4, 11, 4, 2);
  return c;
}

function coffeeStation() {
  // 64 wide × 32 tall counter with coffee machine, mugs, beans bag
  const W = 64, H = 32;
  const { c, ctx } = makeCanvas(W, H);
  // counter top
  ctx.fillStyle = '#e8d5a8';
  ctx.fillRect(0, 16, W, 6);
  ctx.fillStyle = '#c9aa78';
  ctx.fillRect(0, 21, W, 1);
  ctx.fillRect(0, 16, W, 1);
  // counter front
  ctx.fillStyle = '#7a4a30';
  ctx.fillRect(0, 22, W, 10);
  ctx.fillStyle = '#5a3a26';
  ctx.fillRect(0, 22, W, 1);
  for (let x = 8; x < W; x += 16) {
    ctx.fillRect(x, 23, 1, 8);
  }
  // espresso machine
  ctx.fillStyle = '#1a1410';
  ctx.fillRect(8, 4, 14, 12);
  ctx.fillStyle = '#3a2515';
  ctx.fillRect(8, 4, 14, 2);
  // gauges
  ctx.fillStyle = '#f4c860';
  ctx.fillRect(11, 8, 2, 2);
  ctx.fillRect(15, 8, 2, 2);
  // group head
  ctx.fillStyle = '#5a5a5a';
  ctx.fillRect(13, 12, 4, 3);
  ctx.fillStyle = '#2a2a2a';
  ctx.fillRect(14, 15, 2, 1);
  // grinder
  ctx.fillStyle = '#3a2515';
  ctx.fillRect(26, 6, 8, 10);
  ctx.fillStyle = '#5a3a26';
  ctx.fillRect(27, 8, 6, 4);
  // mugs lined up
  for (let i = 0; i < 4; i++) {
    const x = 38 + i * 6;
    ctx.fillStyle = ['#c75c4a', '#6ba368', '#7a8cc4', '#e0a23a'][i];
    ctx.fillRect(x, 12, 4, 4);
    ctx.fillStyle = '#f5e6c8';
    ctx.fillRect(x + 1, 13, 2, 1);
  }
  // coffee bag
  ctx.fillStyle = '#5a3a26';
  ctx.fillRect(54, 10, 6, 6);
  ctx.fillStyle = '#f5e6c8';
  ctx.fillRect(55, 12, 4, 2);
  // sign above
  ctx.fillStyle = '#3a2515';
  ctx.fillRect(20, 0, 24, 4);
  ctx.fillStyle = '#f5e6c8';
  ctx.fillRect(21, 1, 22, 2);
  ctx.fillStyle = '#3a2515';
  // letters "COFFEE" in tiny pixels
  const letters = [
    [22,1],[23,1],[24,1],[22,2],[24,2], // C
    [26,1],[27,1],[28,1],[26,2],[28,2], // O
    [30,1],[31,1],[32,1],[30,2],        // F
    [34,1],[35,1],[36,1],[34,2],        // F
    [38,1],[39,1],[40,1],[38,2],[40,2], // E
    [42,1],[43,1],[44,1],[42,2],[44,2], // E
  ];
  // simpler: draw "•••" dashes; the sign itself reads visually
  return c;
}

function plantBig() {
  const W = 16, H = 24;
  const { c, ctx } = makeCanvas(W, H);
  // pot
  ctx.fillStyle = '#7a4a30';
  ctx.fillRect(3, 16, 10, 8);
  ctx.fillStyle = '#5a3a26';
  ctx.fillRect(3, 16, 10, 1);
  ctx.fillRect(3, 23, 10, 1);
  // foliage
  ctx.fillStyle = '#3a8a4a';
  ctx.fillRect(2, 8, 12, 8);
  ctx.fillStyle = '#6ba368';
  ctx.fillRect(4, 4, 3, 6);
  ctx.fillRect(9, 4, 3, 6);
  ctx.fillRect(6, 2, 4, 6);
  ctx.fillStyle = '#9bd0a4';
  ctx.fillRect(7, 3, 1, 1);
  ctx.fillRect(5, 6, 1, 1);
  ctx.fillRect(11, 7, 1, 1);
  return c;
}

function lamp() {
  const W = 12, H = 28;
  const { c, ctx } = makeCanvas(W, H);
  // base
  ctx.fillStyle = '#3a2515';
  ctx.fillRect(3, 24, 6, 4);
  ctx.fillRect(5, 6, 2, 18);
  // shade
  ctx.fillStyle = '#f4c860';
  ctx.fillRect(2, 2, 8, 6);
  ctx.fillStyle = '#e0a23a';
  ctx.fillRect(2, 7, 8, 1);
  ctx.fillRect(2, 2, 8, 1);
  return c;
}

function pingPongTable() {
  // 4 tiles wide × 2 tall = 64×32 source px. Top-down view.
  const W = TILE * 4, H = TILE * 2;
  const { c, ctx } = makeCanvas(W, H);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(2, H - 3, W - 4, 3);
  // table top (deep blue/green typical of comp tables)
  ctx.fillStyle = '#1f6f4a';
  ctx.fillRect(2, 4, W - 4, H - 10);
  // table top highlight
  ctx.fillStyle = '#2c8a5d';
  ctx.fillRect(3, 5, W - 6, 2);
  // white outline lines
  ctx.fillStyle = '#f5e6c8';
  ctx.fillRect(3, 5, W - 6, 1);
  ctx.fillRect(3, H - 8, W - 6, 1);
  ctx.fillRect(3, 5, 1, H - 13);
  ctx.fillRect(W - 4, 5, 1, H - 13);
  // center line (down the long axis)
  ctx.fillRect(3, Math.floor(H / 2) - 3, W - 6, 1);
  // net across the middle
  ctx.fillStyle = '#3a2515';
  ctx.fillRect(W / 2 - 1, 3, 2, H - 8);
  ctx.fillStyle = '#f5e6c8';
  for (let y = 4; y < H - 6; y += 2) ctx.fillRect(W / 2 - 1, y, 2, 1);
  // table edge under-shadow / legs hint
  ctx.fillStyle = '#0f3a26';
  ctx.fillRect(2, H - 7, W - 4, 1);
  // legs
  ctx.fillStyle = '#1a1410';
  ctx.fillRect(4, H - 6, 2, 5);
  ctx.fillRect(W - 6, H - 6, 2, 5);
  return c;
}

function arcadeMachine(highScore = 0) {
  // 2 tiles wide × 3 tall = 32×48 source px.
  const W = TILE * 2, H = TILE * 3;
  const { c, ctx } = makeCanvas(W, H);
  // cabinet body
  ctx.fillStyle = '#3a2515';
  ctx.fillRect(2, 0, W - 4, H);
  ctx.fillStyle = '#5a3a26';
  ctx.fillRect(3, 1, W - 6, H - 4);
  // marquee
  ctx.fillStyle = '#c75c4a';
  ctx.fillRect(4, 2, W - 8, 4);
  ctx.fillStyle = '#f5e6c8';
  ctx.fillRect(5, 3, W - 10, 2);
  // screen bezel
  ctx.fillStyle = '#1a1410';
  ctx.fillRect(4, 8, W - 8, 12);
  // screen content (shifting starfield-ish)
  ctx.fillStyle = '#5a8aa0';
  ctx.fillRect(5, 9, W - 10, 10);
  ctx.fillStyle = '#9bd0c4';
  ctx.fillRect(7, 11, 1, 1);
  ctx.fillRect(11, 13, 1, 1);
  ctx.fillRect(9, 16, 1, 1);
  ctx.fillRect(15, 12, 1, 1);
  // tiny "score" text bar
  ctx.fillStyle = '#f4c860';
  ctx.fillRect(5, 9, W - 10, 1);
  // control panel
  ctx.fillStyle = '#2a2a2a';
  ctx.fillRect(4, 22, W - 8, 6);
  // joystick
  ctx.fillStyle = '#c75c4a';
  ctx.fillRect(7, 23, 2, 2);
  ctx.fillStyle = '#1a1410';
  ctx.fillRect(7, 25, 2, 1);
  // buttons
  ctx.fillStyle = '#f4c860';
  ctx.fillRect(11, 24, 2, 2);
  ctx.fillStyle = '#6ba368';
  ctx.fillRect(15, 24, 2, 2);
  // coin slot + base
  ctx.fillStyle = '#1a1410';
  ctx.fillRect(4, 30, W - 8, 2);
  ctx.fillRect(2, H - 4, W - 4, 4);
  ctx.fillStyle = '#3a2515';
  ctx.fillRect(3, H - 3, W - 6, 2);
  return c;
}

function rugLarge() {
  // 5x3 tile rug
  const W = TILE * 5, H = TILE * 3;
  const { c, ctx } = makeCanvas(W, H);
  ctx.fillStyle = '#9b3a2a';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#c9882c';
  ctx.fillRect(2, 2, W - 4, H - 4);
  ctx.fillStyle = '#9b3a2a';
  ctx.fillRect(4, 4, W - 8, H - 8);
  ctx.fillStyle = '#f5e6c8';
  ctx.fillRect(8, 8, W - 16, H - 16);
  ctx.fillStyle = '#9b3a2a';
  ctx.fillRect(W / 2 - 4, H / 2 - 4, 8, 8);
  // fringe
  ctx.fillStyle = '#3a2515';
  for (let x = 1; x < W; x += 3) {
    ctx.fillRect(x, 0, 1, 1);
    ctx.fillRect(x, H - 1, 1, 1);
  }
  return c;
}

window.PixelSprites = {
  TILE, SCALE, PX,
  SKIN, HAIR, SHIRT, PANT, SHOE, ACCENT, HAIR_STYLE, SHIRT_STYLE, BOTTOM_STYLE,
  STATUS_COLOR,
  generateAgent, agentPartsFor,
  tileFloor, tileRug, tileWallTop, tileWainscot,
  deskWithMonitor, coffeeStation, plantBig, lamp, rugLarge,
  pingPongTable, arcadeMachine,
  hashSeed, mulberry32,
};
