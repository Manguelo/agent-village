// Agent bridge — maps real Claude Code / Codex sessions (from /events SSE) to
// the design's pixel-art agent model. State transitions are driven by real
// busy/idle flips, not by random timers. Movement, sprite animation, bubble
// expiry are kept from the original design.

(function () {
  const COFFEE_LINES = ['need a refill ☕', 'fueling up', 'compiling caffeine', 'mmm beans', 'taking five'];

  function basename(p) {
    if (!p) return '';
    const parts = p.split('/').filter(Boolean);
    return parts[parts.length - 1] || '/';
  }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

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
    };
  }

  function placeAtDesk(agent) {
    const seat = window.World.DESKS[agent.desk].seat;
    const px = window.PixelSprites.PX;
    agent.tile = { x: seat.x, y: seat.y };
    agent.pos = { x: seat.x * px + px / 2, y: seat.y * px + px / 2 };
    agent.dir = 3;
  }

  function placeAtCoffee(agent) {
    const spot = window.World.COFFEE.spots[agent.desk % window.World.COFFEE.spots.length];
    const px = window.PixelSprites.PX;
    agent.tile = { x: spot.x, y: spot.y };
    agent.pos = { x: spot.x * px + px / 2, y: spot.y * px + px / 2 };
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
        .filter(a => a !== agent && a.target && a.target.kind === 'coffee')
        .map(a => `${a.target.x},${a.target.y}`)
    );
    const free = window.World.COFFEE.spots.filter(s => !used.has(`${s.x},${s.y}`));
    return free.length ? pick(free) : pick(window.World.COFFEE.spots);
  }

  function walkTo(agent, world, target, after) {
    agent.target = target;
    agent._afterWalk = after;
    agent.status = 'walking';
    agent.path_ = window.World.findPath(world.grid, agent.tile, target);
    agent.lastStateChange = Date.now();
  }

  function applyStatusFlip(agent, world) {
    if (agent.realStatus === 'busy') {
      const seat = window.World.DESKS[agent.desk].seat;
      walkTo(agent, world, { ...seat, kind: 'desk' }, 'working');
      setBubble(agent, agent.lastPrompt || 'back to work');
      logEvent(agent, 'became busy → heading to desk');
    } else {
      const spot = chooseCoffeeSpot(world, agent);
      walkTo(agent, world, { ...spot, kind: 'coffee' }, 'coffee');
      setBubble(agent, pick(COFFEE_LINES));
      logEvent(agent, 'became idle → heading to coffee');
    }
  }

  // Reconcile world.agents against the latest SSE session list.
  function reconcile(world, sessions) {
    const keyOf = s => s.globalId || s.sessionId;
    const incoming = new Map(sessions.map(s => [keyOf(s), s]));

    // Remove agents whose session disappeared
    for (let i = world.agents.length - 1; i >= 0; i--) {
      const a = world.agents[i];
      if (!incoming.has(a.id)) {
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
        // Always start at the desk; let the first flip walk them out if idle.
        placeAtDesk(a);
        if (s.status !== 'busy') {
          // immediately route to coffee
          a.realStatus = s.status;
          applyStatusFlip(a, world);
        } else {
          setBubble(a, a.lastPrompt || a.taskText, 5000);
          a.bubble && (a.bubble.startsAt = Date.now() + world.agents.length * 400);
        }
        setAgentSheet(world, a, s.appearance);
        world.agents.push(a);
      } else {
        // refresh real fields
        if (s.lastPrompt && s.lastPrompt !== a.lastPrompt) {
          a.lastPrompt = s.lastPrompt;
          a.taskText = s.lastPrompt;
          // refresh bubble if currently working at desk
          if (a.status === 'working') {
            setBubble(a, s.lastPrompt, 5000);
          }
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

  // Per-frame animation + path follower (adapted from design tick, no random transitions).
  function tick(world, dt) {
    const tilePx = window.PixelSprites.PX;
    const speed = 2.4 * tilePx;

    for (const a of world.agents) {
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
          if (a.path_.length === 0) {
            const post = a._afterWalk || 'working';
            a._afterWalk = null;
            a.status = post;
            a.lastStateChange = Date.now();
            if (post === 'coffee') {
              setBubble(a, pick(COFFEE_LINES));
              logEvent(a, 'arrived at coffee');
              a.dir = 3;
            } else if (post === 'working') {
              setBubble(a, a.lastPrompt || a.taskText);
              logEvent(a, 'arrived at desk');
              a.dir = 3;
            } else {
              a.dir = 0;
            }
          }
        } else {
          const step = Math.min(dist, speed * dt);
          a.pos.x += (dx / dist) * step;
          a.pos.y += (dy / dist) * step;
          if (Math.abs(dx) > Math.abs(dy)) a.dir = dx > 0 ? 2 : 1;
          else a.dir = dy > 0 ? 0 : 3;
        }
      } else if (a.status === 'working' || a.status === 'coffee') {
        a.dir = 3;
      }

      if (a.bubble && Date.now() > a.bubble.until) a.bubble = null;
    }
  }

  window.AgentSim = { reconcile, tick, placeAtDesk, placeAtCoffee, logEvent, setBubble };
})();
