// React UI: full-bleed canvas world + tooltip + side panel + status bar.
// Adapted from the design to surface real Claude Code / Codex session data.

const { useEffect, useRef, useState, useMemo } = React;

function fmtAgo(ts) {
  const d = (Date.now() - ts) / 1000;
  if (d < 60) return `${Math.floor(d)}s`;
  if (d < 3600) return `${Math.floor(d / 60)}m`;
  if (d < 86400) return `${Math.floor(d / 3600)}h`;
  return `${Math.floor(d / 86400)}d`;
}

function basename(p) {
  if (!p) return '';
  const parts = p.split('/').filter(Boolean);
  return parts[parts.length - 1] || '/';
}

const STATUS_LABEL = {
  working: 'BUSY',
  idle: 'IDLE',
  walking: 'MOVING',
  coffee: 'COFFEE',
  pingpong: 'PING-PONG',
  arcade: 'ARCADE',
  celebrating: 'DONE!',
  error: 'ERROR',
};
const STATUS_BG = {
  working: '#6ba368',
  idle: '#f4c860',
  walking: '#7a8cc4',
  coffee: '#c9882c',
  pingpong: '#c75c4a',
  arcade: '#9b6cc4',
  celebrating: '#f4c860',
  error: '#c75c4a',
};

function postFocus(pid) {
  if (pid == null) return;
  fetch(`/focus/${pid}`, { method: 'POST' })
    .then(r => r.json())
    .then(j => { if (!j.ok) console.warn('focus failed:', j.reason, j.error || ''); })
    .catch(err => console.warn('focus error:', err));
}

// WorldCanvas
function WorldCanvas({ world, onHover, onClick, dayPhase }) {
  const canvasRef = useRef(null);
  const stateRef = useRef({ camera: { x: 0, y: 0 } });

  const PX = window.PixelSprites.PX;
  const W = window.World.W;
  const H = window.World.H;
  const worldPxW = W * PX;
  const worldPxH = H * PX;

  const staticLayer = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = worldPxW; c.height = worldPxH;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    const Sp = window.PixelSprites;
    const floor = Sp.tileFloor();
    const wallTop = Sp.tileWallTop();
    const wainscot = Sp.tileWainscot();

    for (let y = window.World.FLOOR_TOP; y < H; y++) {
      for (let x = 0; x < W; x++) ctx.drawImage(floor, x * PX, y * PX, PX, PX);
    }
    for (let x = 0; x < W; x++) ctx.drawImage(wallTop, x * PX, 0, PX, PX);
    for (let x = 0; x < W; x++) ctx.drawImage(wainscot, x * PX, PX, PX, PX);

    const rug = Sp.rugLarge();
    ctx.drawImage(rug, 21 * PX, 12.4 * PX, rug.width * Sp.SCALE, rug.height * Sp.SCALE);

    drawWallPoster(ctx, 4 * PX, 0.2 * PX, '#6ba368');
    drawWallPoster(ctx, 10 * PX, 0.2 * PX, '#7a8cc4');
    drawWindow(ctx, 14.5 * PX, 0.2 * PX);
    drawWindow(ctx, 19.5 * PX, 0.2 * PX);
    drawWallPoster(ctx, 24 * PX, 0.2 * PX, '#c75c4a');

    const desk = Sp.deskWithMonitor(true);
    for (const d of window.World.DESKS) {
      ctx.drawImage(desk, d.x * PX, (d.y - 0.6) * PX, desk.width * Sp.SCALE, desk.height * Sp.SCALE);
    }

    const coffee = Sp.coffeeStation();
    const cx = window.World.COFFEE.x;
    const cy = window.World.COFFEE.y;
    ctx.drawImage(coffee, cx * PX, (cy - 0.5) * PX, coffee.width * Sp.SCALE, coffee.height * Sp.SCALE);

    // Ping-pong table — drawn slightly raised so legs read below the floor line.
    const pp = Sp.pingPongTable();
    const ppx = window.World.PINGPONG.x;
    const ppy = window.World.PINGPONG.y;
    ctx.drawImage(pp, ppx * PX, (ppy - 0.2) * PX, pp.width * Sp.SCALE, pp.height * Sp.SCALE);

    // Arcade cabinet — anchor bottom to its tile row.
    const ar = Sp.arcadeMachine();
    const arx = window.World.ARCADE.x;
    const ary = window.World.ARCADE.y;
    ctx.drawImage(ar, arx * PX, (ary - 0.4) * PX, ar.width * Sp.SCALE, ar.height * Sp.SCALE);

    for (const item of window.World.DECOR) {
      if (item.kind === 'plant') {
        const p = Sp.plantBig();
        ctx.drawImage(p, item.x * PX, (item.y - 0.5) * PX, p.width * Sp.SCALE, p.height * Sp.SCALE);
      } else if (item.kind === 'lamp') {
        const l = Sp.lamp();
        ctx.drawImage(l, item.x * PX + PX / 4, (item.y - 0.7) * PX, l.width * Sp.SCALE, l.height * Sp.SCALE);
      }
    }

    return c;
  }, []);

  function drawWallPoster(ctx, x, y, color) {
    const w = 32 * 3, h = 28 * 3;
    ctx.fillStyle = '#3a2515'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = color; ctx.fillRect(x + 6, y + 6, w - 12, h - 12);
    ctx.fillStyle = '#f5e6c8';
    ctx.fillRect(x + 12, y + 12, w - 24, 6);
    ctx.fillRect(x + 12, y + 24, w - 24, 4);
  }
  function drawWindow(ctx, x, y) {
    const w = 48 * 3, h = 30 * 3;
    ctx.fillStyle = '#5a3a26'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#9bd0c4'; ctx.fillRect(x + 6, y + 6, w - 12, h - 12);
    ctx.fillStyle = '#7ab8d0'; ctx.fillRect(x + 6, y + 6, w - 12, (h - 12) / 2);
    ctx.fillStyle = '#5a3a26';
    ctx.fillRect(x + (w / 2) - 3, y + 6, 6, h - 12);
    ctx.fillRect(x + 6, y + (h / 2) - 3, w - 12, 6);
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    let raf;
    let last = performance.now();

    function resize() {
      const dpr = Math.max(1, Math.floor(window.devicePixelRatio || 1));
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = window.innerWidth + 'px';
      canvas.style.height = window.innerHeight + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
    }
    resize();
    window.addEventListener('resize', resize);

    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      window.AgentSim.tick(world, dt);

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const camX = Math.round((vw - worldPxW) / 2);
      const camY = Math.round((vh - worldPxH) / 2);
      stateRef.current.camera = { x: camX, y: camY };

      ctx.fillStyle = '#1a1410';
      ctx.fillRect(0, 0, vw, vh);

      ctx.drawImage(staticLayer, camX, camY);

      // monitor glow flicker for working agents
      for (let di = 0; di < window.World.DESKS.length; di++) {
        const d = window.World.DESKS[di];
        const occupant = world.agents.find(a => a.desk === di && a.status === 'working');
        if (occupant) {
          const t = (now / 200 + di) % 6;
          const alpha = 0.05 + 0.04 * Math.sin(t);
          ctx.fillStyle = `rgba(155,208,196,${alpha})`;
          ctx.fillRect(camX + (d.x + 1) * PX - 4, camY + (d.y - 0.6) * PX, PX + 8, PX);
        }
      }

      // agents (sorted by y for proper draw order)
      const sorted = [...world.agents].sort((a, b) => a.pos.y - b.pos.y);
      for (const a of sorted) {
        const sheet = world.agentSheets.get(a.id);
        if (!sheet) continue;
        const fw = 16, fh = 24;
        const frameIdx = a.dir * 2 + (a.frame % 2);
        const sx = frameIdx * fw;
        const sy = a.expression === 'happy' ? fh : 0;
        // Celebration "jump" lift — pure visual offset, no sim impact
        const lift = a.celebrate && a.celebrate.kind === 'jump'
          ? Math.max(0, Math.sin(((Date.now() - a.celebrate.startedAt) / 180)) * 8)
          : 0;
        const dx = camX + a.pos.x - (fw * window.PixelSprites.SCALE) / 2;
        const dy = camY + a.pos.y - (fh * window.PixelSprites.SCALE) + (PX / 2) - lift;
        ctx.drawImage(sheet.canvas, sx, sy, fw, fh,
          Math.round(dx), Math.round(dy),
          fw * window.PixelSprites.SCALE, fh * window.PixelSprites.SCALE);

        // status dot above head
        const dotX = Math.round(dx + (fw * window.PixelSprites.SCALE) / 2 - 4);
        const dotY = Math.round(dy - 8);
        ctx.fillStyle = STATUS_BG[a.status] || '#fff';
        ctx.fillRect(dotX, dotY, 8, 8);
        ctx.fillStyle = '#1a1410';
        ctx.fillRect(dotX - 1, dotY - 1, 10, 1);
        ctx.fillRect(dotX - 1, dotY + 8, 10, 1);
        ctx.fillRect(dotX - 1, dotY, 1, 8);
        ctx.fillRect(dotX + 8, dotY, 1, 8);
      }

      // Live game overlays — ping-pong ball + score, arcade running score
      const games = world.games;
      if (games && games.pingpong && games.pingpong.matchId) {
        const m = games.pingpong;
        const aA = world.agents.find(x => x.id === m.a);
        const bA = world.agents.find(x => x.id === m.b);
        const bothAtTable = aA && bA && aA.status === 'pingpong' && bA.status === 'pingpong';
        if (bothAtTable) {
          const t = (now - m.rallyStartedAt) / 600;
          const phase = (Math.sin(t * Math.PI) + 1) / 2;
          const left = window.World.PINGPONG.spots[0];
          const right = window.World.PINGPONG.spots[1];
          const xLeft = (left.x + 1) * PX;
          const xRight = right.x * PX;
          const ballX = xLeft + (xRight - xLeft) * phase;
          const tableTopY = window.World.PINGPONG.y * PX;
          const arc = Math.abs(Math.sin(t * Math.PI * 2)) * 16;
          const ballY = tableTopY + 8 - arc;
          ctx.fillStyle = '#1a1410';
          ctx.fillRect(camX + ballX - 2, camY + ballY - 2, 5, 5);
          ctx.fillStyle = '#f5e6c8';
          ctx.fillRect(camX + ballX - 1, camY + ballY - 1, 3, 3);
          // live score above table
          const cx = camX + (window.World.PINGPONG.x + window.World.PINGPONG.w / 2) * PX;
          const cy = camY + (window.World.PINGPONG.y - 0.7) * PX;
          ctx.font = 'bold 14px ui-monospace, "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(26,20,16,0.85)';
          ctx.fillRect(cx - 38, cy - 14, 76, 20);
          ctx.fillStyle = '#f5e6c8';
          ctx.fillText(`${m.scoreA} – ${m.scoreB}`, cx, cy + 1);
        }
      }
      if (games && games.arcade && games.arcade.sessionId) {
        const r = games.arcade;
        const ax = window.World.ARCADE.x;
        const ay = window.World.ARCADE.y;
        const cx = camX + (ax + window.World.ARCADE.w / 2) * PX;
        const cy = camY + (ay - 0.6) * PX;
        ctx.font = 'bold 12px ui-monospace, "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(26,20,16,0.85)';
        ctx.fillRect(cx - 36, cy - 12, 72, 18);
        ctx.fillStyle = '#f4c860';
        ctx.fillText(r.score.toLocaleString(), cx, cy + 1);
      }

      drawDayNight(ctx, vw, vh, dayPhase);

      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [world, staticLayer, dayPhase]);

  function drawDayNight(ctx, vw, vh, phase) {
    let color = null;
    if (phase < 0.4) return;
    if (phase < 0.6) {
      const t = (phase - 0.4) / 0.2;
      color = `rgba(255, 140, 80, ${0.18 * t})`;
    } else if (phase < 0.85) {
      const t = (phase - 0.6) / 0.25;
      color = `rgba(80, 60, 120, ${0.18 + 0.22 * t})`;
    } else {
      color = `rgba(20, 16, 50, ${0.55})`;
    }
    if (color) { ctx.fillStyle = color; ctx.fillRect(0, 0, vw, vh); }
    if (phase > 0.7) {
      const intensity = Math.min(1, (phase - 0.7) / 0.3);
      const cam = stateRef.current.camera;
      for (const item of window.World.DECOR) {
        if (item.kind === 'lamp') {
          const cx = cam.x + item.x * PX + PX;
          const cy = cam.y + item.y * PX - 30;
          const r = 80;
          const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
          grad.addColorStop(0, `rgba(244, 200, 96, ${0.35 * intensity})`);
          grad.addColorStop(1, 'rgba(244, 200, 96, 0)');
          ctx.fillStyle = grad;
          ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        }
      }
    }
  }

  function pickHit(clientX, clientY) {
    const cam = stateRef.current.camera;
    const x = clientX - cam.x;
    const y = clientY - cam.y;
    let hit = null;
    let bestDist = 40;
    for (const a of world.agents) {
      const dx = x - a.pos.x;
      const dy = y - (a.pos.y - PX / 2);
      const d = Math.hypot(dx, dy);
      if (d < bestDist) { bestDist = d; hit = a; }
    }
    return hit;
  }

  function handleMove(e) { onHover(pickHit(e.clientX, e.clientY), e.clientX, e.clientY); }
  function handleClick(e) { onClick(pickHit(e.clientX, e.clientY), e.shiftKey || e.altKey); }

  return (
    <>
      <canvas ref={canvasRef} onMouseMove={handleMove} onClick={handleClick}
        style={{ position: 'fixed', inset: 0, cursor: 'crosshair', display: 'block' }} />
      <BubbleLayer world={world} cameraRef={stateRef} />
    </>
  );
}

function BubbleLayer({ world, cameraRef }) {
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force(x => x + 1), 80);
    return () => clearInterval(id);
  }, []);
  const cam = cameraRef.current.camera;
  return (
    <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}>
      {world.agents.filter(a => a.bubble && (!a.bubble.startsAt || Date.now() >= a.bubble.startsAt)).map(a => {
        const x = cam.x + a.pos.x;
        const y = cam.y + a.pos.y - 24 * window.PixelSprites.SCALE - 32;
        const text = a.bubble.text.length > 64 ? a.bubble.text.slice(0, 64) + '…' : a.bubble.text;
        return (
          <div key={a.id} className="bubble" style={{ left: x, top: y }}>
            <span className="bubble-name">{a.name}</span> {text}
            <div className="bubble-tail" />
          </div>
        );
      })}
    </div>
  );
}

function HoverTooltip({ agent, x, y }) {
  if (!agent) return null;
  const px = Math.min(x + 16, window.innerWidth - 280);
  const py = Math.min(y + 16, window.innerHeight - 220);
  const who = agent.username && agent.hostname ? `${agent.username}@${agent.hostname}` : null;
  return (
    <div className="tooltip" style={{ left: px, top: py }}>
      <div className="tooltip-row">
        <div className="thumb"><img src={agent.thumbnail} alt="" /></div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="tooltip-name">{agent.name}</div>
          {who && <div className="tooltip-who">{who}</div>}
          <div className="tooltip-path">{agent.path}</div>
        </div>
      </div>
      <div className="tags">
        <span className="tag tag-model">{agent.model}</span>
        <span className="tag" style={{ background: STATUS_BG[agent.status] }}>{STATUS_LABEL[agent.status] || agent.status}</span>
        {agent.terminalApp && <span className="tag tag-model">{agent.terminalApp}</span>}
        {agent.isRemote && <span className="tag tag-remote">REMOTE</span>}
      </div>
      <div className="tooltip-task">{agent.lastPrompt || agent.taskText || '(no prompt yet)'}</div>
      <div className="tooltip-hint">{agent.isRemote ? 'click to pin · focus is local-only' : 'click to pin · shift+click to focus terminal'}</div>
    </div>
  );
}

function SidePanel({ agent, onClose, world }) {
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force(x => x + 1), 500);
    return () => clearInterval(id);
  }, []);
  if (!agent) return null;
  const live = world.agents.find(a => a.id === agent.id);
  if (!live) return null;
  return (
    <div className="side-panel">
      <button className="side-close" onClick={onClose} aria-label="close">×</button>
      <div className="side-head">
        <div className="thumb-lg"><img src={live.thumbnail} alt="" /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="side-name">{live.name}</div>
          <div className="side-path">{live.path}</div>
          <div className="tags" style={{ marginTop: 8 }}>
            <span className="tag tag-model">{live.model}</span>
            <span className="tag" style={{ background: STATUS_BG[live.status] }}>{STATUS_LABEL[live.status] || live.status}</span>
          </div>
        </div>
      </div>
      <div className="side-stats">
        <div><span className="stat-k">UPTIME</span><span className="stat-v">{fmtAgo(live.spawnedAt)}</span></div>
        <div><span className="stat-k">PID</span><span className="stat-v">{live.pid}</span></div>
        <div><span className="stat-k">TERMINAL</span><span className="stat-v" title={live.terminalApp || ''}>{live.terminalApp || '—'}</span></div>
        <div><span className="stat-k">USER</span><span className="stat-v" title={live.username || ''}>{live.username || '—'}</span></div>
        <div><span className="stat-k">HOST</span><span className="stat-v" title={live.hostname || ''}>{live.hostname || '—'}</span></div>
        <div><span className="stat-k">SCOPE</span><span className="stat-v">{live.isRemote ? 'remote' : 'local'}</span></div>
      </div>
      <div className="side-actions">
        <button
          className="side-btn"
          disabled={!live.pid || live.isRemote}
          title={live.isRemote ? 'Focus is only available for local agents' : ''}
          onClick={() => postFocus(live.pid)}
        >
          Focus terminal
        </button>
      </div>
      <div className="side-section-h">CURRENT</div>
      <div className="side-current">{live.lastPrompt || live.taskText || '(no prompt yet)'}</div>
      <div className="side-section-h">EVENT LOG</div>
      <div className="side-log">
        {[...live.log].reverse().map((entry, i) => (
          <div key={i} className="log-line">
            <span className="log-t">{new Date(entry.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
            <span className="log-m">{entry.msg}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusBar({ world, dayPhase, connected, hub }) {
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force(x => x + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const counts = world.agents.reduce((acc, a) => { acc[a.status] = (acc[a.status] || 0) + 1; return acc; }, {});
  const hosts = new Set();
  const users = new Set();
  for (const a of world.agents) {
    if (a.hostname) hosts.add(a.hostname);
    if (a.username) users.add(a.username);
  }
  const phaseLabel = dayPhase < 0.4 ? 'day' : dayPhase < 0.6 ? 'sunset' : dayPhase < 0.85 ? 'evening' : 'night';
  return (
    <div className="status-bar">
      <div className="status-bar-l">
        <span className={connected ? 'conn-dot' : 'conn-dot off'} />
        <span>{connected ? 'connected' : 'disconnected'}</span>
        <span className="sep" />
        <span><b>{world.agents.length}</b> agents</span>
        <span className="sep" />
        <span style={{ color: STATUS_BG.working }}>● {counts.working || 0} busy</span>
        <span style={{ color: STATUS_BG.coffee }}>● {(counts.coffee || 0) + (counts.idle || 0)} idle</span>
        {(counts.walking || 0) > 0 && <span style={{ color: STATUS_BG.walking }}>● {counts.walking} moving</span>}
        {hosts.size > 0 && (
          <>
            <span className="sep" />
            <span>{hosts.size} {hosts.size === 1 ? 'host' : 'hosts'} · {users.size} {users.size === 1 ? 'user' : 'users'}</span>
          </>
        )}
      </div>
      <div className="status-bar-r">
        {hub && hub.mode && hub.mode !== 'local' && <span className="hub-tag">{hub.mode}</span>}
        <span>{phaseLabel}</span>
      </div>
    </div>
  );
}

function Leaderboard({ leaderboard, scoreboard, hub }) {
  const [collapsed, setCollapsed] = useState(false);
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force(x => x + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const most = (leaderboard && leaderboard.mostAgents) || [];
  const longest = (leaderboard && leaderboard.longestRunning) || [];
  const ppRows = (scoreboard && scoreboard.pingpong) || [];
  const arRows = (scoreboard && scoreboard.arcade) || [];
  const ppRecent = (scoreboard && scoreboard.pingpongRecent) || [];
  if (most.length === 0 && longest.length === 0 && ppRows.length === 0 && arRows.length === 0) return null;
  const meUser = hub && hub.username;

  if (collapsed) {
    return (
      <button className="leaderboard-pill" onClick={() => setCollapsed(false)} title="Show leaderboard">
        leaderboard
      </button>
    );
  }
  return (
    <div className="leaderboard">
      <div className="lb-head">
        <span className="lb-title">leaderboard</span>
        <button className="lb-collapse" onClick={() => setCollapsed(true)} aria-label="hide">–</button>
      </div>
      {most.length > 0 && (
        <div className="lb-section">
          <div className="lb-section-h lb-h-gold">Most agents</div>
          {most.map((row, i) => (
            <div key={`m-${i}`} className={`lb-row ${row.username === meUser ? 'lb-row-me' : ''}`}>
              <span className="lb-rank">{i + 1}</span>
              <span className="lb-user" title={row.hostnames.join(', ')}>{row.username}</span>
              <span className="lb-hosts">{row.hostnames.slice(0, 3).join(' · ')}{row.hostnames.length > 3 ? ` +${row.hostnames.length - 3}` : ''}</span>
              <span className="lb-num">{row.count}</span>
            </div>
          ))}
        </div>
      )}
      {longest.length > 0 && (
        <div className="lb-section">
          <div className="lb-section-h lb-h-leaf">Longest running</div>
          {longest.map((row, i) => (
            <div key={`l-${i}`} className={`lb-row ${row.username === meUser ? 'lb-row-me' : ''}`}>
              <span className="lb-rank">{i + 1}</span>
              <span className="lb-user" title={`${row.username}@${row.hostname}`}>{row.username}</span>
              <span className="lb-hosts" title={row.cwd}>{basename(row.cwd) || row.kind}</span>
              <span className="lb-num lb-dur">{fmtAgo(row.startedAt)}</span>
            </div>
          ))}
        </div>
      )}
      {ppRows.length > 0 && (
        <div className="lb-section">
          <div className="lb-section-h lb-h-rust">🏓 Ping-pong wins</div>
          {ppRows.map((row, i) => (
            <div key={`pp-${i}`} className={`lb-row ${row.username === meUser ? 'lb-row-me' : ''}`}>
              <span className="lb-rank">{i + 1}</span>
              <span className="lb-user">{row.username}</span>
              <span className="lb-hosts">{row.wins}W · {row.losses}L</span>
              <span className="lb-num">{row.wins}</span>
            </div>
          ))}
        </div>
      )}
      {arRows.length > 0 && (
        <div className="lb-section">
          <div className="lb-section-h lb-h-plum">🎮 Arcade high scores</div>
          {arRows.map((row, i) => (
            <div key={`ar-${i}`} className={`lb-row ${row.username === meUser ? 'lb-row-me' : ''}`}>
              <span className="lb-rank">{i + 1}</span>
              <span className="lb-user">{row.username}</span>
              <span className="lb-num">{row.highScore.toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
      {ppRecent.length > 0 && (
        <div className="lb-section">
          <div className="lb-section-h lb-h-leaf">Recent matches</div>
          {ppRecent.map((m, i) => (
            <div key={`r-${i}`} className="lb-row lb-row-recent">
              <span className="lb-user" title={`${m.winner} beat ${m.loser}`}>{m.winner}</span>
              <span className="lb-hosts">vs {m.loser}</span>
              <span className="lb-num">{m.scoreWinner}–{m.scoreLoser}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

window.AgentUI = { WorldCanvas, HoverTooltip, SidePanel, StatusBar, Leaderboard, postFocus };
