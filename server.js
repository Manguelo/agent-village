#!/usr/bin/env node
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execSync, execFile, execFileSync } = require('child_process');

const PORT = Number(process.env.PORT || 7777);
const HOME = os.homedir();
const CLAUDE_SESSIONS_DIR = path.join(HOME, '.claude', 'sessions');
const CLAUDE_PROJECTS_DIR = path.join(HOME, '.claude', 'projects');
const CODEX_SESSIONS_DIR = path.join(HOME, '.codex', 'sessions');
const DEFAULT_APPEARANCE_FILE = path.join(HOME, '.agent-village', 'appearance.json');
const DEFAULT_SCORES_FILE = path.join(HOME, '.agent-village', 'scores.json');

const MODE = (process.env.VILLAGE_MODE || 'local').toLowerCase();
const VILLAGE_TOKEN = process.env.VILLAGE_TOKEN || '';
const VILLAGE_HUB = (process.env.VILLAGE_HUB || '').replace(/\/$/, '');
const VILLAGE_APPEARANCE_FILE = process.env.VILLAGE_APPEARANCE_FILE || DEFAULT_APPEARANCE_FILE;
const VILLAGE_SCORES_FILE = process.env.VILLAGE_SCORES_FILE || DEFAULT_SCORES_FILE;
const REDACT_PROMPTS = process.env.VILLAGE_REDACT_PROMPTS === '1';
const SELF_HOSTNAME = (process.env.VILLAGE_FAKE_HOSTNAME || os.hostname()).split('.')[0];
const SELF_USERNAME = (() => { try { return os.userInfo().username; } catch { return 'unknown'; } })();

if ((MODE === 'hub' || MODE === 'publish') && !VILLAGE_TOKEN) {
  console.error(`agent-village: VILLAGE_TOKEN is required in ${MODE} mode. Generate one with \`openssl rand -hex 32\`.`);
  process.exit(1);
}
if (MODE === 'publish' && !VILLAGE_HUB) {
  console.error('agent-village: VILLAGE_HUB is required in publish mode (e.g., http://hub.local:7777).');
  process.exit(1);
}
if (MODE !== 'local' && MODE !== 'hub' && MODE !== 'publish') {
  console.error(`agent-village: unknown VILLAGE_MODE=${MODE}. Use local, hub, or publish.`);
  process.exit(1);
}

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.jsx': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

function safeRead(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

function safeStat(p) {
  try { return fs.statSync(p); } catch { return null; }
}

const APPEARANCE_COLOR_FIELDS = ['skin', 'hair', 'shirt', 'pant', 'shoe', 'accent'];
const APPEARANCE_HAIR_STYLES = ['short', 'long', 'spike', 'cap'];
const APPEARANCE_SHIRT_STYLES = ['tee', 'hoodie', 'jacket', 'overalls'];
const APPEARANCE_BOTTOM_STYLES = ['pants', 'shorts'];
const APPEARANCE_DEFAULTS = {
  skin: '#f5d0a9',
  hair: '#5a3520',
  shirt: '#6ba368',
  pant: '#3a3a4a',
  shoe: '#1a1410',
  accent: '#f5e6c8',
  hairStyle: 'short',
  shirtStyle: 'tee',
  bottomStyle: 'pants',
  hasGlasses: false,
};

function normalizeHexColor(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`.toLowerCase();
  }
  return null;
}

function normalizeHairStyle(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < APPEARANCE_HAIR_STYLES.length) {
    return APPEARANCE_HAIR_STYLES[value];
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (APPEARANCE_HAIR_STYLES.includes(trimmed)) return trimmed;
  if (/^[0-3]$/.test(trimmed)) return APPEARANCE_HAIR_STYLES[Number(trimmed)];
  return null;
}

function normalizeEnum(value, options) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return options.includes(trimmed) ? trimmed : null;
}

function normalizeAppearance(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = {};
  for (const field of APPEARANCE_COLOR_FIELDS) {
    const color = normalizeHexColor(input[field]);
    if (color) out[field] = color;
  }
  const hairStyle = normalizeHairStyle(input.hairStyle);
  if (hairStyle) out.hairStyle = hairStyle;
  const shirtStyle = normalizeEnum(input.shirtStyle, APPEARANCE_SHIRT_STYLES);
  if (shirtStyle) out.shirtStyle = shirtStyle;
  const bottomStyle = normalizeEnum(input.bottomStyle, APPEARANCE_BOTTOM_STYLES);
  if (bottomStyle) out.bottomStyle = bottomStyle;
  if (typeof input.hasGlasses === 'boolean') out.hasGlasses = input.hasGlasses;
  else if (typeof input.hasGlasses === 'string') {
    const v = input.hasGlasses.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(v)) out.hasGlasses = true;
    else if (['0', 'false', 'no', 'off'].includes(v)) out.hasGlasses = false;
  }
  return Object.keys(out).length ? out : null;
}

function readAppearanceProfile() {
  const raw = safeRead(VILLAGE_APPEARANCE_FILE);
  if (!raw || !raw.trim()) return null;
  try { return normalizeAppearance(JSON.parse(raw)); } catch { return null; }
}

function writeAppearanceProfile(profile) {
  const normalized = normalizeAppearance(profile);
  if (!normalized) return false;
  fs.mkdirSync(path.dirname(VILLAGE_APPEARANCE_FILE), { recursive: true });
  const tmp = `${VILLAGE_APPEARANCE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(normalized, null, 2)}\n`);
  fs.renameSync(tmp, VILLAGE_APPEARANCE_FILE);
  return true;
}

function deleteAppearanceProfile() {
  try { fs.unlinkSync(VILLAGE_APPEARANCE_FILE); } catch (e) {
    if (!e || e.code !== 'ENOENT') throw e;
  }
}

function tailLines(filePath, maxBytes = 4 * 1024 * 1024) {
  const st = safeStat(filePath);
  if (!st) return [];
  const fd = fs.openSync(filePath, 'r');
  try {
    const len = Math.min(maxBytes, st.size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    return buf.toString('utf8').split('\n').filter(Boolean);
  } finally {
    fs.closeSync(fd);
  }
}

function readFirstLine(filePath, maxBytes = 1024 * 1024) {
  const st = safeStat(filePath);
  if (!st) return null;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(Math.min(maxBytes, st.size));
    fs.readSync(fd, buf, 0, buf.length, 0);
    const text = buf.toString('utf8');
    const nl = text.indexOf('\n');
    return nl === -1 ? null : text.slice(0, nl);
  } finally {
    fs.closeSync(fd);
  }
}

function listPids() {
  const out = execSync('ps -axo pid=,ppid=,command=', { encoding: 'utf8' });
  const claude = [];
  const codex = [];
  const procMap = new Map();
  for (const line of out.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
    if (!m) continue;
    const pid = Number(m[1]);
    const ppid = Number(m[2]);
    const cmd = m[3];
    procMap.set(pid, { ppid, cmd });
    if (/Claude\.app\/Contents\/Helpers/.test(cmd)) continue;
    if (/^node\s.*\/bin\/codex(\s|$)/.test(cmd)) continue;
    if (/(^|\/)claude(\s|$)/.test(cmd)) claude.push({ pid, cmd });
    else if (/\/codex(\s|$)/.test(cmd) || /^codex(\s|$)/.test(cmd)) {
      if (ppid === 1) continue;
      codex.push({ pid, cmd });
    }
  }
  return { claude, codex, procMap };
}

function pidCwd(pid) {
  try {
    const out = execSync(`lsof -p ${pid} 2>/dev/null | awk '$4=="cwd"{print $NF}'`, { encoding: 'utf8' });
    return out.trim() || null;
  } catch { return null; }
}

function pidStart(pid) {
  try {
    const out = execSync(`ps -p ${pid} -o lstart=`, { encoding: 'utf8' }).trim();
    const t = new Date(out).getTime();
    return Number.isFinite(t) ? t : null;
  } catch { return null; }
}

function pidTty(pid) {
  try {
    const out = execFileSync('ps', ['-p', String(pid), '-o', 'tty='], { encoding: 'utf8' }).trim();
    return /^ttys\d{1,4}$/.test(out) ? out : null;
  } catch { return null; }
}

const TERMINAL_PATTERNS = [
  [/iTerm\.app/, 'iTerm'],
  [/Ghostty\.app/, 'Ghostty'],
  [/Terminal\.app/, 'Terminal'],
  [/WezTerm\.app/, 'WezTerm'],
  [/kitty\.app/i, 'kitty'],
  [/Alacritty/, 'Alacritty'],
  [/Warp\.app/, 'Warp'],
];

function findTerminalAncestor(pid, procMap) {
  let cur = pid;
  for (let i = 0; i < 20; i++) {
    const entry = procMap.get(cur);
    if (!entry) return null;
    for (const [pat, name] of TERMINAL_PATTERNS) {
      if (pat.test(entry.cmd)) return name;
    }
    if (entry.ppid === 0 || entry.ppid === 1) return null;
    cur = entry.ppid;
  }
  return null;
}

function parseRolloutTs(filename) {
  const m = filename.match(/^rollout-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
}

function slugCwd(cwd) {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

function lastClaudeUserPrompt(sessionId, cwd) {
  const dir = path.join(CLAUDE_PROJECTS_DIR, slugCwd(cwd));
  const file = path.join(dir, `${sessionId}.jsonl`);
  const lines = tailLines(file);
  for (let i = lines.length - 1; i >= 0; i--) {
    let row;
    try { row = JSON.parse(lines[i]); } catch { continue; }
    if (row.type !== 'user') continue;
    const content = row.message && row.message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      const textPart = content.find(c => c && c.type === 'text' && typeof c.text === 'string');
      if (textPart) return textPart.text;
    }
  }
  return null;
}

const codexRolloutByPid = new Map();

function rolloutCwd(filePath) {
  const head = readFirstLine(filePath);
  if (!head) return null;
  try {
    const meta = JSON.parse(head);
    if (meta && meta.type === 'session_meta' && meta.payload) return meta.payload.cwd || null;
  } catch {}
  return null;
}

function listAllRollouts() {
  const out = [];
  function walk(dir) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) {
        const ts = parseRolloutTs(e.name);
        if (ts != null) out.push({ path: full, ts });
      }
    }
  }
  walk(CODEX_SESSIONS_DIR);
  return out;
}

function findCodexRolloutForPid(pid, cwd) {
  const cached = codexRolloutByPid.get(pid);
  if (cached && safeStat(cached)) return cached;
  const start = pidStart(pid);
  const candidates = listAllRollouts()
    .filter(r => Math.abs(r.ts - (start ?? Date.now())) < 24 * 3600 * 1000)
    .sort((a, b) => Math.abs(a.ts - (start ?? Date.now())) - Math.abs(b.ts - (start ?? Date.now())));
  for (const c of candidates) {
    if (rolloutCwd(c.path) === cwd) {
      codexRolloutByPid.set(pid, c.path);
      return c.path;
    }
  }
  return null;
}

function lastCodexUserPrompt(rolloutPath) {
  const lines = tailLines(rolloutPath);
  for (let i = lines.length - 1; i >= 0; i--) {
    let row;
    try { row = JSON.parse(lines[i]); } catch { continue; }
    if (row.type !== 'response_item') continue;
    const p = row.payload;
    if (!p || p.type !== 'message' || p.role !== 'user') continue;
    if (Array.isArray(p.content)) {
      const t = p.content.find(c => c && c.type === 'input_text' && typeof c.text === 'string');
      if (t) return t.text;
    }
  }
  return null;
}

function buildSessions() {
  const { claude, codex, procMap } = listPids();
  const appearance = readAppearanceProfile();
  const sessions = [];

  for (const { pid } of claude) {
    const meta = safeRead(path.join(CLAUDE_SESSIONS_DIR, `${pid}.json`));
    if (!meta) continue;
    let m;
    try { m = JSON.parse(meta); } catch { continue; }
    if (!m.sessionId || !m.cwd) continue;
    sessions.push({
      kind: 'claude',
      pid,
      sessionId: m.sessionId,
      cwd: m.cwd,
      status: m.status || 'idle',
      lastPrompt: lastClaudeUserPrompt(m.sessionId, m.cwd),
      tty: pidTty(pid),
      terminalApp: findTerminalAncestor(pid, procMap),
    });
  }

  for (const { pid } of codex) {
    const cwd = pidCwd(pid);
    if (!cwd) continue;
    const rollout = findCodexRolloutForPid(pid, cwd);
    const tty = pidTty(pid);
    const terminalApp = findTerminalAncestor(pid, procMap);
    if (!rollout) {
      sessions.push({ kind: 'codex', pid, sessionId: `codex-${pid}`, cwd, status: 'idle', lastPrompt: null, tty, terminalApp });
      continue;
    }
    const st = safeStat(rollout);
    const status = st && (Date.now() - st.mtimeMs) < 10_000 ? 'busy' : 'idle';
    const sessionId = path.basename(rollout, '.jsonl');
    sessions.push({
      kind: 'codex',
      pid,
      sessionId,
      cwd,
      status,
      lastPrompt: lastCodexUserPrompt(rollout),
      tty,
      terminalApp,
    });
  }

  for (const s of sessions) {
    s.hostname = SELF_HOSTNAME;
    s.username = SELF_USERNAME;
    s.globalId = `${SELF_HOSTNAME}:${s.sessionId}`;
    s.startedAt = pidStart(s.pid);
    if (s.kind === 'codex' && !s.startedAt) s.startedAt = parseRolloutTs(`${s.sessionId}.jsonl`);
    if (appearance) s.appearance = appearance;
    if (REDACT_PROMPTS) s.lastPrompt = null;
  }

  sessions.sort((a, b) => a.sessionId.localeCompare(b.sessionId));
  return sessions;
}

// ── scoreboard persistence ──────────────────────────────────────────────────
const SCORES_DEFAULT = () => ({
  version: 1,
  matchIds: [],            // capped FIFO list for dedupe
  pingpong: { users: {}, recent: [] }, // users: { username: { wins, losses } }
  arcade:   { users: {} },             // users: { username: { highScore, achievedAt } }
});
const MATCH_ID_CAP = 500;
const PINGPONG_RECENT_CAP = 25;

let scoresState = null;
let scoresMatchIdSet = new Set();

function loadScores() {
  const raw = safeRead(VILLAGE_SCORES_FILE);
  if (!raw) { scoresState = SCORES_DEFAULT(); scoresMatchIdSet = new Set(); return; }
  try {
    const parsed = JSON.parse(raw);
    scoresState = {
      version: 1,
      matchIds: Array.isArray(parsed.matchIds) ? parsed.matchIds.slice(-MATCH_ID_CAP) : [],
      pingpong: {
        users: (parsed.pingpong && parsed.pingpong.users) || {},
        recent: Array.isArray(parsed.pingpong && parsed.pingpong.recent)
          ? parsed.pingpong.recent.slice(-PINGPONG_RECENT_CAP) : [],
      },
      arcade: { users: (parsed.arcade && parsed.arcade.users) || {} },
    };
    scoresMatchIdSet = new Set(scoresState.matchIds);
  } catch {
    scoresState = SCORES_DEFAULT();
    scoresMatchIdSet = new Set();
  }
}

function saveScores() {
  try {
    fs.mkdirSync(path.dirname(VILLAGE_SCORES_FILE), { recursive: true });
    const tmp = `${VILLAGE_SCORES_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(scoresState, null, 2)}\n`);
    fs.renameSync(tmp, VILLAGE_SCORES_FILE);
  } catch (e) {
    console.warn('agent-village: scores save failed:', e.message);
  }
}

function rememberMatchId(id) {
  scoresMatchIdSet.add(id);
  scoresState.matchIds.push(id);
  if (scoresState.matchIds.length > MATCH_ID_CAP) {
    const trimmed = scoresState.matchIds.slice(-MATCH_ID_CAP);
    scoresState.matchIds = trimmed;
    scoresMatchIdSet = new Set(trimmed);
  }
}

function applyMatch(body) {
  if (!body || typeof body !== 'object') return { ok: false, reason: 'bad-shape' };
  const matchId = typeof body.matchId === 'string' ? body.matchId.slice(0, 80) : null;
  if (!matchId) return { ok: false, reason: 'missing-matchId' };
  if (scoresMatchIdSet.has(matchId)) return { ok: true, deduped: true };
  if (body.kind === 'pingpong') {
    const wu = body.winner && typeof body.winner.username === 'string' ? body.winner.username.slice(0, 64) : null;
    const lu = body.loser && typeof body.loser.username === 'string' ? body.loser.username.slice(0, 64) : null;
    if (!wu || !lu) return { ok: false, reason: 'missing-users' };
    const sw = Number.isFinite(body.scoreWinner) ? body.scoreWinner : 0;
    const sl = Number.isFinite(body.scoreLoser) ? body.scoreLoser : 0;
    const w = scoresState.pingpong.users[wu] || { wins: 0, losses: 0 };
    w.wins += 1;
    scoresState.pingpong.users[wu] = w;
    const l = scoresState.pingpong.users[lu] || { wins: 0, losses: 0 };
    l.losses += 1;
    scoresState.pingpong.users[lu] = l;
    scoresState.pingpong.recent.push({
      matchId, winner: wu, loser: lu,
      winnerName: body.winner.agentName || null,
      loserName: body.loser.agentName || null,
      scoreWinner: sw, scoreLoser: sl,
      endedAt: Date.now(),
    });
    if (scoresState.pingpong.recent.length > PINGPONG_RECENT_CAP) {
      scoresState.pingpong.recent = scoresState.pingpong.recent.slice(-PINGPONG_RECENT_CAP);
    }
    rememberMatchId(matchId);
    saveScores();
    return { ok: true };
  }
  if (body.kind === 'arcade') {
    const u = body.player && typeof body.player.username === 'string' ? body.player.username.slice(0, 64) : null;
    if (!u) return { ok: false, reason: 'missing-user' };
    const score = Number.isFinite(body.score) ? Math.max(0, Math.floor(body.score)) : 0;
    const cur = scoresState.arcade.users[u] || { highScore: 0, achievedAt: 0 };
    if (score > cur.highScore) {
      scoresState.arcade.users[u] = { highScore: score, achievedAt: Date.now() };
    }
    rememberMatchId(matchId);
    saveScores();
    return { ok: true };
  }
  return { ok: false, reason: 'unknown-kind' };
}

function computeScoreboard() {
  if (!scoresState) loadScores();
  const ppRows = Object.entries(scoresState.pingpong.users)
    .map(([username, v]) => ({ username, wins: v.wins || 0, losses: v.losses || 0 }))
    .sort((a, b) => (b.wins - a.wins) || (a.losses - b.losses) || a.username.localeCompare(b.username))
    .slice(0, 10);
  const arRows = Object.entries(scoresState.arcade.users)
    .map(([username, v]) => ({ username, highScore: v.highScore || 0, achievedAt: v.achievedAt || 0 }))
    .sort((a, b) => (b.highScore - a.highScore) || a.username.localeCompare(b.username))
    .slice(0, 10);
  const recent = scoresState.pingpong.recent.slice(-8).reverse();
  return { pingpong: ppRows, arcade: arRows, pingpongRecent: recent };
}

function handleMatchPost(req, res) {
  readJsonBody(req, 16 * 1024, (err, body) => {
    if (err) return sendJson(res, 400, { ok: false, reason: 'bad-json' });
    const result = applyMatch(body);
    if (!result.ok) return sendJson(res, 400, result);
    sendJson(res, 200, result);
    // Push fresh scoreboard to viewers
    broadcast();
  });
}

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  if (urlPath === '/appearance') {
    if (!canEditAppearance()) {
      res.writeHead(404); return res.end('not found');
    }
    urlPath = '/appearance.html';
  }
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); return res.end('forbidden');
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
}

const sseClients = new Set();
let lastSnapshotStable = '';
const lastSessionsByPid = new Map();

// hub-only: peer state, keyed by hostname
const peers = new Map();

const PEER_STALE_MS = 10_000;

function sweepStalePeers() {
  const now = Date.now();
  for (const [host, peer] of peers) {
    if (now - peer.lastSeen > PEER_STALE_MS) peers.delete(host);
  }
}

function currentSessions() {
  // Local discovery always runs (even on the hub — the hub is also a source).
  const local = buildSessions();
  lastSessionsByPid.clear();
  for (const s of local) lastSessionsByPid.set(s.pid, s);

  if (MODE !== 'hub') return local.map(s => ({ ...s, isRemote: false }));

  sweepStalePeers();
  const merged = new Map();
  for (const s of local) merged.set(s.globalId, { ...s, isRemote: false });
  for (const peer of peers.values()) {
    for (const s of peer.sessions) {
      if (!s || !s.globalId) continue;
      if (merged.has(s.globalId)) continue; // local wins on collision
      merged.set(s.globalId, { ...s, isRemote: s.hostname !== SELF_HOSTNAME });
    }
  }
  return [...merged.values()];
}

function computeLeaderboard(sessions) {
  const byUser = new Map();
  for (const s of sessions) {
    const user = s.username || 'unknown';
    if (!byUser.has(user)) byUser.set(user, { username: user, count: 0, hosts: new Set() });
    const e = byUser.get(user);
    e.count += 1;
    e.hosts.add(s.hostname);
  }
  const mostAgents = [...byUser.values()]
    .map(e => ({ username: e.username, count: e.count, hostnames: [...e.hosts].sort() }))
    .sort((a, b) => b.count - a.count || a.username.localeCompare(b.username))
    .slice(0, 10);

  const longestRunning = sessions
    .filter(s => Number.isFinite(s.startedAt))
    .map(s => ({
      globalId: s.globalId,
      username: s.username,
      hostname: s.hostname,
      kind: s.kind,
      cwd: s.cwd,
      startedAt: s.startedAt,
    }))
    .sort((a, b) => a.startedAt - b.startedAt) // oldest first = longest running
    .slice(0, 10);

  return { mostAgents, longestRunning };
}

function buildSnapshotPayload() {
  const sessions = currentSessions();
  const leaderboard = computeLeaderboard(sessions);
  const scoreboard = computeScoreboard();
  return { sessions, leaderboard, scoreboard };
}

function wirePayload(snapshot) {
  return JSON.stringify({
    version: 1,
    hub: { hostname: SELF_HOSTNAME, username: SELF_USERNAME, mode: MODE },
    sessions: snapshot.sessions,
    leaderboard: snapshot.leaderboard,
    scoreboard: snapshot.scoreboard,
    generatedAt: Date.now(),
  });
}

function broadcast() {
  let snapshot;
  try { snapshot = buildSnapshotPayload(); } catch (e) { console.error('snapshot error', e); return; }
  const stable = JSON.stringify(snapshot);
  if (stable === lastSnapshotStable && sseClients.size === 0) return;
  lastSnapshotStable = stable;
  if (sseClients.size === 0) return;
  const payload = `data: ${wirePayload(snapshot)}\n\n`;
  for (const c of sseClients) c.write(payload);
}

function focusScriptForITerm(tty) {
  return `tell application "iTerm"
  activate
  set targetTty to "/dev/${tty}"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if tty of s is targetTty then
          select s
          return
        end if
      end repeat
    end repeat
  end repeat
end tell`;
}

function runOsascript(script, cb) {
  execFile('osascript', ['-e', script], { timeout: 3000 }, (err, _stdout, stderr) => {
    cb(err ? (stderr || err.message) : null);
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function canEditAppearance() {
  return MODE !== 'hub';
}

function appearancePayload() {
  return {
    ok: true,
    appearance: readAppearanceProfile(),
    defaults: APPEARANCE_DEFAULTS,
    options: {
      hairStyle: APPEARANCE_HAIR_STYLES,
      shirtStyle: APPEARANCE_SHIRT_STYLES,
      bottomStyle: APPEARANCE_BOTTOM_STYLES,
    },
    file: VILLAGE_APPEARANCE_FILE,
    user: { hostname: SELF_HOSTNAME, username: SELF_USERNAME },
  };
}

function handleAppearanceApi(req, res) {
  if (!canEditAppearance()) return sendJson(res, 404, { ok: false, reason: 'not-available' });
  if (req.method === 'GET' && req.url === '/api/appearance') {
    return sendJson(res, 200, appearancePayload());
  }
  if (req.method === 'PUT' && req.url === '/api/appearance') {
    return readJsonBody(req, 64 * 1024, (err, body) => {
      if (err) return sendJson(res, 400, { ok: false, reason: 'bad-json' });
      const profile = body && body.appearance && typeof body.appearance === 'object' ? body.appearance : body;
      const normalized = normalizeAppearance(profile);
      if (!normalized) return sendJson(res, 400, { ok: false, reason: 'empty-or-invalid-appearance' });
      try {
        writeAppearanceProfile(normalized);
        sendJson(res, 200, appearancePayload());
      } catch (e) {
        sendJson(res, 500, { ok: false, reason: 'write-failed', error: e.message });
      }
    });
  }
  if (req.method === 'DELETE' && req.url === '/api/appearance') {
    try {
      deleteAppearanceProfile();
      return sendJson(res, 200, appearancePayload());
    } catch (e) {
      return sendJson(res, 500, { ok: false, reason: 'delete-failed', error: e.message });
    }
  }
  sendJson(res, 404, { ok: false, reason: 'not-found' });
}

function handleFocus(req, res) {
  const m = req.url.match(/^\/focus\/(\d+)$/);
  if (!m) return sendJson(res, 400, { ok: false, reason: 'bad-request' });
  const pid = Number(m[1]);
  const s = lastSessionsByPid.get(pid);
  if (!s) return sendJson(res, 404, { ok: false, reason: 'unknown-pid' });

  if (s.terminalApp === 'iTerm' && s.tty && /^ttys\d{1,4}$/.test(s.tty)) {
    runOsascript(focusScriptForITerm(s.tty), err => {
      if (err) return sendJson(res, 200, { ok: false, reason: 'osascript-failed', error: err });
      sendJson(res, 200, { ok: true, action: 'focused-tab' });
    });
    return;
  }

  if (s.terminalApp) {
    const appName = s.terminalApp.replace(/"/g, '');
    runOsascript(`tell application "${appName}" to activate`, err => {
      if (err) return sendJson(res, 200, { ok: false, reason: 'osascript-failed', error: err });
      sendJson(res, 200, { ok: true, action: 'activated-app' });
    });
    return;
  }

  sendJson(res, 200, { ok: false, reason: 'no-terminal-detected' });
}

function serveSpriteIndex(req, res, kind) {
  const dir = path.join(PUBLIC_DIR, 'sprites', kind);
  let files = [];
  try {
    files = fs.readdirSync(dir).filter(f => /\.(png|jpg|jpeg|gif|svg)$/i.test(f)).sort();
  } catch {}
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(files));
}

function tokensMatch(a, b) {
  if (!a || !b) return false;
  const ab = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  if (ab.length !== bb.length) return false;
  try { return crypto.timingSafeEqual(ab, bb); } catch { return false; }
}

function readJsonBody(req, maxBytes, cb) {
  let total = 0;
  const chunks = [];
  req.on('data', c => {
    total += c.length;
    if (total > maxBytes) { req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return cb(new Error('bad-json')); }
    cb(null, body);
  });
  req.on('error', err => cb(err));
}

function handlePublish(req, res) {
  if (MODE !== 'hub') return sendJson(res, 404, { ok: false, reason: 'not-hub' });
  if (!tokensMatch(req.headers['x-village-token'], VILLAGE_TOKEN)) {
    return sendJson(res, 401, { ok: false, reason: 'unauthorized' });
  }
  readJsonBody(req, 1024 * 1024, (err, body) => {
    if (err) return sendJson(res, 400, { ok: false, reason: 'bad-json' });
    if (!body || typeof body.hostname !== 'string' || !Array.isArray(body.sessions)) {
      return sendJson(res, 400, { ok: false, reason: 'bad-shape' });
    }
    peers.set(body.hostname, {
      hostname: body.hostname,
      username: typeof body.username === 'string' ? body.username : 'unknown',
      remoteAddr: req.socket.remoteAddress,
      lastSeen: Date.now(),
      publishedAt: Number(body.publishedAt) || Date.now(),
      sessions: body.sessions.map(s => {
        if (!s || typeof s !== 'object') return s;
        const appearance = normalizeAppearance(s.appearance);
        if (appearance) return { ...s, appearance };
        const copy = { ...s };
        delete copy.appearance;
        return copy;
      }),
    });
    sendJson(res, 200, { ok: true, accepted: body.sessions.length });
  });
}

const server = http.createServer((req, res) => {
  const spriteIdx = req.url.match(/^\/sprites\/(claude|codex)\/index\.json$/);
  if (spriteIdx) return serveSpriteIndex(req, res, spriteIdx[1]);
  if (req.url === '/api/appearance') return handleAppearanceApi(req, res);
  if (req.method === 'POST' && req.url === '/api/match') return handleMatchPost(req, res);
  if (req.method === 'POST' && /^\/focus\/\d+$/.test(req.url)) return handleFocus(req, res);
  if (req.method === 'POST' && req.url === '/publish') return handlePublish(req, res);
  if (req.url === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    sseClients.add(res);
    let snapshot;
    try { snapshot = buildSnapshotPayload(); } catch { snapshot = { sessions: [], leaderboard: { mostAgents: [], longestRunning: [] } }; }
    lastSnapshotStable = JSON.stringify(snapshot);
    res.write(`data: ${wirePayload(snapshot)}\n\n`);
    req.on('close', () => sseClients.delete(res));
    return;
  }
  serveStatic(req, res);
});

let lastPublishError = { msg: '', when: 0 };
function logPublishErrorMaybe(msg) {
  const now = Date.now();
  if (msg === lastPublishError.msg && now - lastPublishError.when < 30_000) return;
  lastPublishError = { msg, when: now };
  console.warn(`agent-village publisher: ${msg}`);
}
let lastPublishOk = false;
function notePublishOk(count) {
  if (!lastPublishOk) console.log(`agent-village publisher: hub reachable, sent ${count} sessions`);
  lastPublishOk = true;
}
function notePublishFail() { lastPublishOk = false; }

async function publishToHub() {
  let sessions;
  try { sessions = buildSessions(); } catch (e) { logPublishErrorMaybe(`buildSessions failed: ${e.message}`); return; }
  const body = JSON.stringify({
    hostname: SELF_HOSTNAME,
    username: SELF_USERNAME,
    publishedAt: Date.now(),
    sessions,
  });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`${VILLAGE_HUB}/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Village-Token': VILLAGE_TOKEN },
      body,
      signal: ctrl.signal,
    });
    if (!res.ok) {
      notePublishFail();
      logPublishErrorMaybe(`hub returned ${res.status}`);
    } else {
      notePublishOk(sessions.length);
    }
  } catch (err) {
    notePublishFail();
    logPublishErrorMaybe(err && err.message ? err.message : String(err));
  } finally {
    clearTimeout(timer);
  }
}

loadScores();

if (MODE === 'publish') {
  if (typeof fetch !== 'function') {
    console.error('agent-village: publish mode requires Node 18+ (global fetch).');
    process.exit(1);
  }
  console.log(`agent-village publisher: hostname=${SELF_HOSTNAME} user=${SELF_USERNAME} hub=${VILLAGE_HUB}${REDACT_PROMPTS ? ' (redacting prompts)' : ''}`);
  publishToHub();
  setInterval(publishToHub, 2000);
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`agent-village publisher appearance editor at http://localhost:${PORT}/appearance`);
  });
} else {
  setInterval(broadcast, 2000);
  const bindHost = MODE === 'hub' ? '0.0.0.0' : '127.0.0.1';
  server.listen(PORT, bindHost, () => {
    if (MODE === 'hub') {
      console.log(`agent-village hub listening on http://${SELF_HOSTNAME}:${PORT} (bound to 0.0.0.0)${REDACT_PROMPTS ? ' (redacting local prompts)' : ''}`);
    } else {
      console.log(`agent-village listening on http://localhost:${PORT}`);
    }
  });
}
