// Main app — connects /events SSE to the agent bridge + renders the canvas world.

const { useEffect, useRef, useState, useCallback } = React;

function dayPhaseForNow() {
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  if (h >= 8 && h < 17) return 0.1;
  if (h >= 17 && h < 19) return 0.45 + ((h - 17) / 2) * 0.15;
  if (h >= 19 && h < 22) return 0.65 + ((h - 19) / 3) * 0.24;
  if (h >= 22 || h < 6) return 0.92;
  // 6 to 8: dawn
  return 0.7 - ((h - 6) / 2) * 0.6;
}

function App() {
  const worldRef = useRef(null);
  if (!worldRef.current) {
    const grid = window.World.buildGrid();
    worldRef.current = { grid, agents: [], agentSheets: new Map() };
  }
  const [hover, setHover] = useState({ agent: null, x: 0, y: 0 });
  const [pinned, setPinned] = useState(null);
  const [connected, setConnected] = useState(false);
  const [dayPhase, setDayPhase] = useState(dayPhaseForNow());
  const [leaderboard, setLeaderboard] = useState({ mostAgents: [], longestRunning: [] });
  const [scoreboard, setScoreboard] = useState({ pingpong: [], arcade: [], pingpongRecent: [] });
  const [hub, setHub] = useState(null);
  const [, forceTick] = useState(0);

  useEffect(() => {
    const es = new EventSource('/events');
    es.onopen = () => setConnected(true);
    es.onmessage = (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (!payload || payload.version !== 1) {
          console.warn('agent-village: unknown payload version', payload && payload.version);
          return;
        }
        window.AgentSim.reconcile(worldRef.current, payload.sessions || []);
        if (payload.leaderboard) setLeaderboard(payload.leaderboard);
        if (payload.scoreboard) setScoreboard(payload.scoreboard);
        if (payload.hub) setHub(payload.hub);
        forceTick(x => x + 1);
      } catch (e) { console.error('parse', e); }
    };
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, []);

  useEffect(() => {
    const id = setInterval(() => setDayPhase(dayPhaseForNow()), 60_000);
    return () => clearInterval(id);
  }, []);

  const onHover = useCallback((agent, x, y) => setHover({ agent, x, y }), []);
  const onClick = useCallback((agent, modKey) => {
    if (!agent) { setPinned(null); return; }
    if (modKey) {
      if (agent.isRemote) {
        console.warn('focus is local-only; this agent is on', agent.hostname);
        setPinned(agent);
      } else {
        window.AgentUI.postFocus(agent.pid);
      }
    } else {
      setPinned(agent);
    }
  }, []);

  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape') setPinned(null); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <window.AgentUI.WorldCanvas
        world={worldRef.current}
        onHover={onHover}
        onClick={onClick}
        dayPhase={dayPhase}
      />
      <window.AgentUI.StatusBar world={worldRef.current} dayPhase={dayPhase} connected={connected} hub={hub} />
      <window.AgentUI.Leaderboard leaderboard={leaderboard} scoreboard={scoreboard} hub={hub} />
      {hover.agent && !pinned && (
        <window.AgentUI.HoverTooltip agent={hover.agent} x={hover.x} y={hover.y} />
      )}
      {pinned && (
        <window.AgentUI.SidePanel agent={pinned} world={worldRef.current} onClose={() => setPinned(null)} />
      )}
    </>
  );
}

window.App = App;
ReactDOM.createRoot(document.getElementById('root')).render(<App />);
