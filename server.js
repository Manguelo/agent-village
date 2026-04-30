#!/usr/bin/env node
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync, execFile, execFileSync } = require('child_process');

const PORT = Number(process.env.PORT || 7777);
const HOME = os.homedir();
const CLAUDE_SESSIONS_DIR = path.join(HOME, '.claude', 'sessions');
const CLAUDE_PROJECTS_DIR = path.join(HOME, '.claude', 'projects');
const CODEX_SESSIONS_DIR = path.join(HOME, '.codex', 'sessions');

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

  sessions.sort((a, b) => a.sessionId.localeCompare(b.sessionId));
  return sessions;
}

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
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
let lastSnapshotJson = '';
const lastSessionsByPid = new Map();

function refreshSnapshot() {
  const snapshot = buildSessions();
  lastSessionsByPid.clear();
  for (const s of snapshot) lastSessionsByPid.set(s.pid, s);
  return snapshot;
}

function broadcast() {
  let snapshot;
  try { snapshot = refreshSnapshot(); } catch (e) { console.error('snapshot error', e); return; }
  const json = JSON.stringify(snapshot);
  if (json === lastSnapshotJson) return;
  lastSnapshotJson = json;
  const payload = `data: ${json}\n\n`;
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

const server = http.createServer((req, res) => {
  const spriteIdx = req.url.match(/^\/sprites\/(claude|codex)\/index\.json$/);
  if (spriteIdx) return serveSpriteIndex(req, res, spriteIdx[1]);
  if (req.method === 'POST' && /^\/focus\/\d+$/.test(req.url)) return handleFocus(req, res);
  if (req.url === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    sseClients.add(res);
    let snapshot;
    try { snapshot = refreshSnapshot(); } catch { snapshot = []; }
    lastSnapshotJson = JSON.stringify(snapshot);
    res.write(`data: ${lastSnapshotJson}\n\n`);
    req.on('close', () => sseClients.delete(res));
    return;
  }
  serveStatic(req, res);
});

setInterval(broadcast, 2000);

server.listen(PORT, '127.0.0.1', () => {
  console.log(`agent-village listening on http://localhost:${PORT}`);
});
