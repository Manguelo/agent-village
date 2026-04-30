#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const OUT_ROOT = path.join(__dirname, '..', 'public', 'sprites');

const TEMPLATE = [
  '................',
  '....HHHHHH......',
  '...HHssssssH....',
  '...HsEEssEEsH...',
  '...HsssssssH....',
  '....ssMMMss.....',
  '.....ssss.......',
  '....TTTTTTT.....',
  '...TTTTTTTTT....',
  '..TTTTTTTTTTT...',
  '...TTTTTTTTT....',
  '....TTTTTTT.....',
  '....PPPPPPP.....',
  '....PPP.PPP.....',
  '....BBB.BBB.....',
  '................',
];

function buildSvg(palette) {
  const rects = [];
  for (let y = 0; y < TEMPLATE.length; y++) {
    const row = TEMPLATE[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      const color = palette[ch];
      if (!color) continue;
      rects.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${color}"/>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">
${rects.join('\n')}
</svg>
`;
}

const SHARED = { E: '#1a1a1a', M: '#7a3b2e' };

const CLAUDE_VARIANTS = [
  { name: 'amber-fair',   H: '#5b3a1f', s: '#f3c89c', T: '#e8842a', P: '#3b3a55', B: '#1a1a1a' },
  { name: 'amber-tan',    H: '#1f1310', s: '#c08562', T: '#c45e1a', P: '#5b3e2a', B: '#2a2a2a' },
  { name: 'sunny-blonde', H: '#d8b14a', s: '#f3c89c', T: '#f0a040', P: '#4a4a4a', B: '#5b3a1f' },
  { name: 'rust-brown',   H: '#3a241a', s: '#a86e4d', T: '#b54420', P: '#1f2842', B: '#1a1a1a' },
];

const CODEX_VARIANTS = [
  { name: 'forest-fair',  H: '#3a241a', s: '#f3c89c', T: '#2f8a48', P: '#3b3a55', B: '#1a1a1a' },
  { name: 'leaf-tan',     H: '#1a1a1a', s: '#c08562', T: '#1f6f3a', P: '#5b3e2a', B: '#3a3a3a' },
  { name: 'mint-ginger',  H: '#b85230', s: '#f3c89c', T: '#5fbf6e', P: '#3a3a3a', B: '#5b3a1f' },
  { name: 'teal-tan',     H: '#1a1a1a', s: '#a86e4d', T: '#1d8a8a', P: '#1f2842', B: '#1a1a1a' },
];

function writeVariants(kind, variants) {
  const dir = path.join(OUT_ROOT, kind);
  fs.mkdirSync(dir, { recursive: true });
  for (const v of variants) {
    const palette = { H: v.H, s: v.s, T: v.T, P: v.P, B: v.B, ...SHARED };
    const svg = buildSvg(palette);
    const file = path.join(dir, `${v.name}.svg`);
    fs.writeFileSync(file, svg);
    console.log('wrote', path.relative(process.cwd(), file));
  }
}

writeVariants('claude', CLAUDE_VARIANTS);
writeVariants('codex', CODEX_VARIANTS);
