// Agent bridge — maps real Claude Code / Codex sessions (from /events SSE) to
// the design's pixel-art agent model. State transitions are driven by real
// busy/idle flips, not by random timers. Movement, sprite animation, bubble
// expiry are kept from the original design.

(function () {
  const COFFEE_LINES = ['need a refill ☕', 'fueling up', 'compiling caffeine', 'mmm beans', 'taking five'];
  const WANDER_LINES = ['stretching legs', 'taking a stroll', '...', 'bit of a walk', 'thinking'];
  const CELEBRATION_BUBBLES = [
    '🎉 done!', 'shipped it!', 'huzzah!', 'task complete', '✓ nailed it',
    "let's go!", 'yes!!', 'phew', 'another one bites the dust',
    'committed', 'done and dusted', 'ship it!', 'big win', 'finally',
  ];
  const CELEBRATION_KINDS = ['jump', 'spin', 'pose'];

  function basename(p) {
    if (!p) return '';
    const parts = p.split('/').filter(Boolean);
    return parts[parts.length - 1] || '/';
  }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function rand(min, max) { return min + Math.random() * (max - min); }

  function appearanceKey(appearance) {
    if (!appearance || typeof appearance !== 'object') return '';
    const keys = ['skin', 'hair', 'shirt', 'pant', 'shoe', 'accent', 'hairStyle', 'shirtStyle', 'bottomStyle', 'hasGlasses'];
    return JSON.stringify(keys.reduce((out, key) => {
      if (appearance[key] !== undefined) out[key] = appearance[key];
      return out;
    }, {}));
  }

  function makeThumbnail(sheet) {
    const c = document.createElement('canvas');
    c.width = 32; c.height = 32;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    // Draw frame 0 (down-facing, neutral) from row 0 of the sheet
    ctx.drawImage(sheet.canvas, 0, 0, 16, 24, 5, 0, 22, 32);
    return c.toDataURL();
  }

  function setAgentSheet(world, agent, appearance) {
    const sheet = window.PixelSprites.generateAgent(agent.id, appearance || null);
    world.agentSheets.set(agent.id, sheet);
    agent.appearance = appearance || null;
    agent.appearanceKey = appearanceKey(appearance);
    agent.thumbnail = makeThumbnail(sheet);
  }

  function setBubble(agent, text, ms = 5000) {
    if (!text) { agent.bubble = null; return; }
    agent.bubble = { text, until: Date.now() + ms };
  }
  function logEvent(agent, msg) {
    agent.log.push({ t: Date.now(), msg });
    if (agent.log.length > 80) agent.log.shift();
  }

  function ensureGames(world) {
    if (!world.games) {
      world.games = {
        pingpong: { matchId: null },
        arcade: { sessionId: null },
        reportedMatchIds: new Set(),
      };
    }
  }

  function buildAgent(session, deskIdx) {
    const globalId = session.globalId || session.sessionId;
    const name = basename(session.cwd) || session.sessionId.slice(0, 8);
    return {
      id: globalId,
      globalId,
      pid: session.pid,
      kind: session.kind,
      name,
      path: session.cwd,
      model: session.kind,
      tty: session.tty || null,
      terminalApp: session.terminalApp || null,
      sessionId: session.sessionId,
      hostname: session.hostname || null,
      username: session.username || null,
      isRemote: !!session.isRemote,
      startedAt: Number.isFinite(session.startedAt) ? session.startedAt : null,
      spawnedAt: Number.isFinite(session.startedAt) ? session.startedAt : Date.now(),
      desk: deskIdx,
      pos: null,
      tile: null,
      target: null,
      path_: null,
      intent: null,
      dir: 3,
      frame: 0,
      frameTime: 0,
      status: session.status === 'busy' ? 'working' : 'coffee',
      realStatus: session.status,
      bubble: null,
      lastStateChange: Date.now(),
      log: [{ t: Date.now(), msg: 'session appeared' }],
      taskText: session.lastPrompt || '(no prompt yet)',
      lastPrompt: session.lastPrompt || null,
      appearance: session.appearance || null,
      appearanceKey: appearanceKey(session.appearance),
      thumbnail: null,
      expression: null,         // null | 'happy'
      celebrate: null,          // { kind, startedAt, endsAt }
      idleNextDecisionAt: 0,
    };
  }

  function placeAtDesk(agent) {
    const seat = window.World.DESKS[agent.desk].seat;
    const px = window.PixelSprites.PX;
    agent.tile = { x: seat.x, y: seat.y };
    agent.pos = { x: seat.x * px + px / 2, y: seat.y * px + px / 2 };
    agent.dir = 3;
  }

  function pickFreeDesk(world) {
    const total = window.World.DESKS.length;
    const used = new Set(world.agents.map(a => a.desk));
    for (let i = 0; i < total; i++) if (!used.has(i)) return i;
    // overflow: deterministic-by-count fallback
    return world.agents.length % total;
  }

  function chooseCoffeeSpot(world, agent) {
    const used = new Set(
      world.agents
        .filter(a => a !== agent && a.target && a.target.x != null && a.intent === 'coffee')
        .map(a => `${a.target.x},${a.target.y}`)
    );
    const free = window.World.COFFEE.spots.filter(s => !used.has(`${s.x},${s.y}`));
    return free.length ? pick(free) : pick(window.World.COFFEE.spots);
  }

  function walkTo(agent, world, target, intent) {
    agent.target = { x: target.x, y: target.y };
    agent.intent = intent;
    agent.status = 'walking';
    agent.path_ = window.World.findPath(world.grid, agent.tile, target);
    agent.lastStateChange = Date.now();
  }

  // ── celebration ─────────────────────────────────────────────────────────
  function startCelebration(agent, world) {
    placeAtDesk(agent);
    agent.path_ = null;
    agent.target = null;
    agent.intent = null;
    agent.status = 'celebrating';
    agent.expression = 'happy';
    agent.dir = 0;
    const kind = pick(CELEBRATION_KINDS);
    const dur = Math.floor(rand(3500, 5000));
    agent.celebrate = { kind, startedAt: Date.now(), endsAt: Date.now() + dur };
    setBubble(agent, pick(CELEBRATION_BUBBLES), dur);
    logEvent(agent, `task complete — celebrating (${kind})`);
    agent.lastStateChange = Date.now();
  }

  function handleCelebrate(agent, world) {
    if (!agent.celebrate) {
      agent.status = 'coffee';
      return;
    }
    if (agent.celebrate.kind === 'spin') {
      const t = (Date.now() - agent.celebrate.startedAt) / 220;
      const seq = [0, 2, 0, 1];
      agent.dir = seq[Math.floor(t) % seq.length];
    } else {
      agent.dir = 0;
    }
    if (Date.now() > agent.celebrate.endsAt) {
      agent.celebrate = null;
      agent.expression = null;
      chooseNextIdleActivity(agent, world);
    }
  }

  // ── idle activities ─────────────────────────────────────────────────────
  function chooseNextIdleActivity(agent, world) {
    if (agent.realStatus === 'busy') {
      // Defensive: don't override if they should be working
      const seat = window.World.DESKS[agent.desk].seat;
      walkTo(agent, world, seat, 'desk');
      return;
    }
    const r = Math.random();
    if (r < 0.30 && tryStartPingPong(agent, world)) return;
    if (r < 0.55 && tryStartArcade(agent, world)) return;
    if (r < 0.80) return goWander(agent, world);
    return goCoffee(agent, world);
  }

  function goCoffee(agent, world) {
    const spot = chooseCoffeeSpot(world, agent);
    walkTo(agent, world, spot, 'coffee');
    // Don't overwrite a fresh bubble (e.g. trophy after a match win)
    if (!agent.bubble || agent.bubble.until - Date.now() < 1000) {
      setBubble(agent, pick(COFFEE_LINES));
    }
  }

  function goWander(agent, world) {
    const tiles = window.World.COFFEE.wander;
    const t = pick(tiles);
    walkTo(agent, world, t, 'wander');
    if (!agent.bubble || agent.bubble.until - Date.now() < 1000) {
      setBubble(agent, pick(WANDER_LINES), 5000);
    }
  }

  // ── ping-pong ───────────────────────────────────────────────────────────
  function tryStartPingPong(agent, world) {
    ensureGames(world);
    if (world.games.pingpong.matchId) return false;
    // Find a partner: any other idle agent (not busy, not in a game/celebrating)
    const partner = world.agents.find(x =>
      x !== agent &&
      x.realStatus !== 'busy' &&
      (x.status === 'coffee' || x.status === 'idle') &&
      !x.intent
    );
    if (!partner) return false;
    startPingPongMatch(world, agent, partner);
    return true;
  }

  function startPingPongMatch(world, a, b) {
    ensureGames(world);
    const matchId = makeMatchId('pingpong', a, b);
    world.games.pingpong = {
      matchId,
      a: a.id, b: b.id,
      aName: a.name, bName: b.name,
      aUsername: a.username, aHostname: a.hostname,
      bUsername: b.username, bHostname: b.hostname,
      startedAt: Date.now(),
      endsAt: Date.now() + Math.floor(rand(55000, 70000)),
      scoreA: 0, scoreB: 0,
      nextPointAt: Date.now() + Math.floor(rand(4000, 7000)),
      ballSide: Math.random() < 0.5 ? 'a' : 'b',
      rallyStartedAt: Date.now(),
      readyAt: 0,
    };
    walkTo(a, world, window.World.PINGPONG.spots[0], 'pingpong');
    walkTo(b, world, window.World.PINGPONG.spots[1], 'pingpong');
    setBubble(a, '🏓 game on', 4000);
    setBubble(b, '🏓 game on', 4000);
    logEvent(a, `ping-pong vs ${b.name}`);
    logEvent(b, `ping-pong vs ${a.name}`);
  }

  function enterPingPongStance(agent) {
    const spot = window.World.PINGPONG.spots.find(s => s.x === agent.tile.x && s.y === agent.tile.y);
    agent.dir = (spot && spot.side === 'left') ? 2 : 1;
    agent.status = 'pingpong';
  }

  function tickPingPongMatch(world) {
    const m = world.games.pingpong;
    if (!m || !m.matchId) return;
    const aA = world.agents.find(x => x.id === m.a);
    const bA = world.agents.find(x => x.id === m.b);
    if (!aA || !bA) {
      world.games.pingpong = { matchId: null };
      return;
    }
    if (aA.status !== 'pingpong' || bA.status !== 'pingpong') {
      // Bail out if either agent didn't make it within 30s of match start
      if (Date.now() - m.startedAt > 30000) {
        world.games.pingpong = { matchId: null };
      }
      return;
    }
    // Score points at intervals
    if (Date.now() >= m.nextPointAt) {
      const winsA = Math.random() < 0.5;
      if (winsA) m.scoreA += 1; else m.scoreB += 1;
      m.nextPointAt = Date.now() + Math.floor(rand(3500, 6500));
      m.ballSide = winsA ? 'b' : 'a'; // loser serves next
      m.rallyStartedAt = Date.now();
      setBubble(winsA ? aA : bA, '+1', 1500);
    }
    // End conditions: time runs out, or someone hits 11
    const ended = Date.now() >= m.endsAt || m.scoreA >= 11 || m.scoreB >= 11;
    if (!ended) return;

    const aWon = m.scoreA > m.scoreB || (m.scoreA === m.scoreB && Math.random() < 0.5);
    const winner = aWon ? aA : bA;
    const loser = aWon ? bA : aA;
    setBubble(winner, `🏆 won ${aWon ? m.scoreA : m.scoreB}–${aWon ? m.scoreB : m.scoreA}`, 4000);
    winner.expression = 'happy';
    winner.celebrate = { kind: 'jump', startedAt: Date.now(), endsAt: Date.now() + 3000 };
    setBubble(loser, 'good game', 3000);
    logEvent(winner, `won 🏓 ${aWon ? m.scoreA : m.scoreB}–${aWon ? m.scoreB : m.scoreA}`);
    logEvent(loser, `lost 🏓 ${aWon ? m.scoreB : m.scoreA}–${aWon ? m.scoreA : m.scoreB}`);
    reportPingPongResult(m, winner, loser);
    world.games.pingpong = { matchId: null };
    goCoffee(aA, world);
    goCoffee(bA, world);
  }

  // ── arcade ──────────────────────────────────────────────────────────────
  function tryStartArcade(agent, world) {
    ensureGames(world);
    const r = world.games.arcade;
    if (r && r.sessionId) {
      // Try to join an existing round if there's a free spot
      if (r.players.length >= 2) return false;
      r.players.push(agent.id);
      walkTo(agent, world, window.World.ARCADE.spots[r.players.length - 1], 'arcade');
      setBubble(agent, '🎮 1up?', 4000);
      logEvent(agent, 'joined arcade round');
      return true;
    }
    // Start new round
    const sessionId = `ar-${Math.floor(Date.now() / 1000)}-${agent.id}`;
    world.games.arcade = {
      sessionId,
      players: [agent.id],
      startedAt: Date.now(),
      endsAt: Date.now() + Math.floor(rand(35000, 55000)),
      targetScore: Math.floor(rand(4000, 32000)),
      score: 0,
    };
    walkTo(agent, world, window.World.ARCADE.spots[0], 'arcade');
    setBubble(agent, '🎮 high score time', 4000);
    logEvent(agent, 'started arcade round');
    return true;
  }

  function enterArcadeStance(agent) {
    agent.dir = 3; // facing the cabinet (north)
    agent.status = 'arcade';
  }

  function tickArcadeRound(world) {
    const r = world.games.arcade;
    if (!r || !r.sessionId) return;
    // Linear ramp displayed score for visual interest
    const denom = r.endsAt - r.startedAt;
    const t = denom > 0 ? Math.min(1, (Date.now() - r.startedAt) / denom) : 1;
    r.score = Math.floor(r.targetScore * t);
    if (Date.now() < r.endsAt) return;

    // End round — each player gets a personal score; report each
    for (let i = 0; i < r.players.length; i++) {
      const id = r.players[i];
      const p = world.agents.find(x => x.id === id);
      if (!p) continue;
      const personalScore = Math.floor(r.targetScore * rand(0.7, 1.3));
      p.expression = 'happy';
      p.celebrate = { kind: 'pose', startedAt: Date.now(), endsAt: Date.now() + 2500 };
      setBubble(p, `🎮 ${personalScore.toLocaleString()}`, 4000);
      logEvent(p, `arcade score: ${personalScore.toLocaleString()}`);
      reportArcadeScore(r, p, personalScore);
      goCoffee(p, world);
    }
    world.games.arcade = { sessionId: null };
  }

  // ── score reporting ─────────────────────────────────────────────────────
  // matchId is deterministic across browsers in a 30s window so duplicate
  // POSTs from concurrent viewers dedupe server-side.
  function makeMatchId(kind, a, b) {
    const ids = [a.id, b ? b.id : ''].sort().join('|');
    const win = Math.floor(Date.now() / 30000);
    let h = 2166136261;
    const s = `${kind}|${ids}|${win}`;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return `${kind}-${(h >>> 0).toString(16)}`;
  }

  function postMatch(body) {
    fetch('/api/match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => { /* swallow */ });
  }

  function reportPingPongResult(match, winner, loser) {
    postMatch({
      matchId: match.matchId,
      kind: 'pingpong',
      winner: { username: winner.username || 'unknown', hostname: winner.hostname || null, agentName: winner.name },
      loser: { username: loser.username || 'unknown', hostname: loser.hostname || null, agentName: loser.name },
      scoreWinner: match.scoreA > match.scoreB ? match.scoreA : match.scoreB,
      scoreLoser: match.scoreA > match.scoreB ? match.scoreB : match.scoreA,
    });
  }

  function reportArcadeScore(round, player, score) {
    postMatch({
      matchId: `${round.sessionId}-${player.id}`,
      kind: 'arcade',
      player: { username: player.username || 'unknown', hostname: player.hostname || null, agentName: player.name },
      score,
    });
  }

  // ── status flips ────────────────────────────────────────────────────────
  function applyStatusFlip(agent, world) {
    if (agent.realStatus === 'busy') {
      const seat = window.World.DESKS[agent.desk].seat;
      walkTo(agent, world, seat, 'desk');
      setBubble(agent, agent.lastPrompt || 'back to work');
      logEvent(agent, 'became busy → heading to desk');
      // If they were celebrating or playing a game, that gets cancelled
      agent.celebrate = null;
      agent.expression = null;
    } else {
      // Was busy — task just finished; celebrate at desk.
      if (agent.status === 'working') {
        startCelebration(agent, world);
      } else {
        chooseNextIdleActivity(agent, world);
      }
    }
  }

  // Reconcile world.agents against the latest SSE session list.
  function reconcile(world, sessions) {
    ensureGames(world);
    const keyOf = s => s.globalId || s.sessionId;
    const incoming = new Map(sessions.map(s => [keyOf(s), s]));

    // Remove agents whose session disappeared
    for (let i = world.agents.length - 1; i >= 0; i--) {
      const a = world.agents[i];
      if (!incoming.has(a.id)) {
        // If they were in an active game, end it
        const m = world.games.pingpong;
        if (m.matchId && (m.a === a.id || m.b === a.id)) world.games.pingpong = { matchId: null };
        const r = world.games.arcade;
        if (r.sessionId && r.players.includes(a.id)) {
          r.players = r.players.filter(id => id !== a.id);
          if (r.players.length === 0) world.games.arcade = { sessionId: null };
        }
        world.agentSheets.delete(a.id);
        world.agents.splice(i, 1);
      }
    }

    // Add or update
    for (const s of sessions) {
      const key = keyOf(s);
      let a = world.agents.find(x => x.id === key);
      if (!a) {
        const deskIdx = pickFreeDesk(world);
        a = buildAgent(s, deskIdx);
        placeAtDesk(a);
        if (s.status !== 'busy') {
          a.realStatus = s.status;
          chooseNextIdleActivity(a, world);
        } else {
          setBubble(a, a.lastPrompt || a.taskText, 5000);
          a.bubble && (a.bubble.startsAt = Date.now() + world.agents.length * 400);
        }
        setAgentSheet(world, a, s.appearance);
        world.agents.push(a);
      } else {
        if (s.lastPrompt && s.lastPrompt !== a.lastPrompt) {
          a.lastPrompt = s.lastPrompt;
          a.taskText = s.lastPrompt;
          if (a.status === 'working') setBubble(a, s.lastPrompt, 5000);
          logEvent(a, 'new prompt');
        }
        a.pid = s.pid;
        a.tty = s.tty || a.tty;
        a.terminalApp = s.terminalApp || a.terminalApp;
        a.hostname = s.hostname || a.hostname;
        a.username = s.username || a.username;
        a.isRemote = !!s.isRemote;
        if (appearanceKey(s.appearance) !== a.appearanceKey) {
          setAgentSheet(world, a, s.appearance);
          logEvent(a, s.appearance ? 'sprite updated' : 'sprite reset');
        }
        if (Number.isFinite(s.startedAt)) {
          a.startedAt = s.startedAt;
          a.spawnedAt = s.startedAt;
        }
        if (s.status !== a.realStatus) {
          a.realStatus = s.status;
          applyStatusFlip(a, world);
        }
      }
    }
  }

  // Per-frame animation + path follower.
  function tick(world, dt) {
    ensureGames(world);
    const tilePx = window.PixelSprites.PX;
    const speed = 2.4 * tilePx;

    for (const a of world.agents) {
      // Expression timeout — works even after they've walked off mid-celebration.
      if (a.celebrate && Date.now() > a.celebrate.endsAt && a.status !== 'celebrating') {
        a.celebrate = null;
        a.expression = null;
      }

      a.frameTime += dt;
      const frameRate = (a.status === 'walking') ? 0.18 : 0.5;
      while (a.frameTime > frameRate) { a.frameTime -= frameRate; a.frame = (a.frame + 1) % 2; }

      if (a.status === 'walking' && a.path_ && a.path_.length) {
        const t = a.path_[0];
        const tx = t.x * tilePx + tilePx / 2;
        const ty = t.y * tilePx + tilePx / 2;
        const dx = tx - a.pos.x;
        const dy = ty - a.pos.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1.5) {
          a.pos.x = tx; a.pos.y = ty;
          a.tile = { x: t.x, y: t.y };
          a.path_.shift();
          if (a.path_.length === 0) onArrival(a, world);
        } else {
          const step = Math.min(dist, speed * dt);
          a.pos.x += (dx / dist) * step;
          a.pos.y += (dy / dist) * step;
          if (Math.abs(dx) > Math.abs(dy)) a.dir = dx > 0 ? 2 : 1;
          else a.dir = dy > 0 ? 0 : 3;
        }
      } else if (a.status === 'celebrating') {
        handleCelebrate(a, world);
      } else if (a.status === 'pingpong') {
        // Re-anchor stance every frame in case sprite was just placed
        const spot = window.World.PINGPONG.spots.find(s => s.x === a.tile.x && s.y === a.tile.y);
        a.dir = (spot && spot.side === 'left') ? 2 : 1;
      } else if (a.status === 'arcade') {
        a.dir = 3;
      } else if (a.status === 'working') {
        a.dir = 3;
      } else if (a.status === 'coffee' || a.status === 'idle') {
        a.dir = 0;
        if (a.realStatus !== 'busy' && Date.now() > a.idleNextDecisionAt) {
          chooseNextIdleActivity(a, world);
        }
      }

      if (a.bubble && Date.now() > a.bubble.until) a.bubble = null;
    }

    // Game ticks (independent of agent loop so they only fire once per frame)
    tickPingPongMatch(world);
    tickArcadeRound(world);
  }

  function onArrival(agent, world) {
    const intent = agent.intent;
    agent.intent = null;
    agent.target = null;
    if (intent === 'desk') {
      agent.status = 'working';
      agent.dir = 3;
      setBubble(agent, agent.lastPrompt || agent.taskText);
      logEvent(agent, 'arrived at desk');
    } else if (intent === 'coffee') {
      agent.status = 'coffee';
      agent.dir = 0;
      if (!agent.bubble || agent.bubble.until - Date.now() < 500) {
        setBubble(agent, pick(COFFEE_LINES));
      }
      agent.idleNextDecisionAt = Date.now() + Math.floor(rand(8000, 16000));
      logEvent(agent, 'arrived at coffee');
    } else if (intent === 'wander') {
      agent.status = 'idle';
      agent.dir = 0;
      agent.idleNextDecisionAt = Date.now() + Math.floor(rand(4000, 9000));
      logEvent(agent, 'arrived at wander spot');
    } else if (intent === 'pingpong') {
      enterPingPongStance(agent);
      logEvent(agent, 'at the table');
    } else if (intent === 'arcade') {
      enterArcadeStance(agent);
      logEvent(agent, 'at the arcade');
    } else {
      agent.status = 'coffee';
      agent.dir = 0;
      agent.idleNextDecisionAt = Date.now() + Math.floor(rand(8000, 16000));
    }
  }

  window.AgentSim = { reconcile, tick, placeAtDesk, logEvent, setBubble };
})();
