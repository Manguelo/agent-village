// World layout — defines the office floor: dimensions, walkable grid, and
// fixed furniture placements (desks, coffee, ping-pong, arcade). Coordinates
// are tile units.

(function () {
  const W = 32;          // world width in tiles
  const H = 20;          // world height in tiles
  const WALL_TOP = 2;
  const FLOOR_TOP = WALL_TOP;

  // Desk positions (top-left tile of the desk; desk is 3 tiles wide × 2 tall visually).
  // Each desk has a "seat" tile right below it where the agent sits/stands.
  const DESKS = [
    { id: 'd0', x: 2,  y: 4,  seat: { x: 3,  y: 6  } },
    { id: 'd1', x: 7,  y: 4,  seat: { x: 8,  y: 6  } },
    { id: 'd2', x: 12, y: 4,  seat: { x: 13, y: 6  } },
    { id: 'd3', x: 17, y: 4,  seat: { x: 18, y: 6  } },
    { id: 'd4', x: 22, y: 4,  seat: { x: 23, y: 6  } },
    { id: 'd5', x: 2,  y: 10, seat: { x: 3,  y: 12 } },
    { id: 'd6', x: 7,  y: 10, seat: { x: 8,  y: 12 } },
    { id: 'd7', x: 12, y: 10, seat: { x: 13, y: 12 } },
  ];

  // Coffee station: 4 tiles wide on right side of the room
  const COFFEE = {
    x: 22, y: 10, w: 4, h: 2,
    spots: [
      { x: 22, y: 13 },
      { x: 23, y: 13 },
      { x: 24, y: 13 },
      { x: 25, y: 13 },
    ],
    // Casual hangout tiles agents wander to while idle
    wander: [
      { x: 21, y: 13 }, { x: 26, y: 13 },
      { x: 21, y: 14 }, { x: 22, y: 14 }, { x: 23, y: 14 }, { x: 24, y: 14 }, { x: 25, y: 14 }, { x: 26, y: 14 },
      { x: 22, y: 15 }, { x: 23, y: 15 }, { x: 24, y: 15 }, { x: 25, y: 15 },
    ],
  };

  // Ping-pong table — table sits between two players (long axis horizontal).
  const PINGPONG = {
    x: 14, y: 16, w: 4, h: 2, // table footprint (blocks walking)
    // Player spots — one on each end of the table
    spots: [
      { x: 13, y: 16, side: 'left'  },
      { x: 18, y: 16, side: 'right' },
    ],
  };

  // Arcade cabinet — 2 wide × 3 tall. Up to two players stand in front.
  const ARCADE = {
    x: 28, y: 15, w: 2, h: 3,
    spots: [
      { x: 28, y: 18 },
      { x: 29, y: 18 },
    ],
  };

  // Decor (no collision impact for agents, just visuals)
  const DECOR = [
    { kind: 'plant', x: 0,  y: 13 },
    { kind: 'plant', x: 31, y: 4  },
    { kind: 'lamp',  x: 19, y: 10 },
    { kind: 'lamp',  x: 6,  y: 10 },
    { kind: 'rug',   x: 16, y: 12 },
  ];

  // Build a walkability grid. Desks block their footprint; coffee, ping-pong,
  // and arcade block theirs. Walls block top rows.
  function buildGrid() {
    const grid = Array.from({ length: H }, () => new Array(W).fill(1));
    for (let y = 0; y < FLOOR_TOP; y++) for (let x = 0; x < W; x++) grid[y][x] = 0;
    // desk footprint: 3 tiles wide, 2 tall
    for (const d of DESKS) {
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 3; dx++) {
        if (grid[d.y + dy]) grid[d.y + dy][d.x + dx] = 0;
      }
    }
    // coffee counter
    for (let dy = 0; dy < COFFEE.h; dy++) for (let dx = 0; dx < COFFEE.w; dx++) {
      if (grid[COFFEE.y + dy]) grid[COFFEE.y + dy][COFFEE.x + dx] = 0;
    }
    // ping-pong table
    for (let dy = 0; dy < PINGPONG.h; dy++) for (let dx = 0; dx < PINGPONG.w; dx++) {
      if (grid[PINGPONG.y + dy]) grid[PINGPONG.y + dy][PINGPONG.x + dx] = 0;
    }
    // arcade cabinet
    for (let dy = 0; dy < ARCADE.h; dy++) for (let dx = 0; dx < ARCADE.w; dx++) {
      if (grid[ARCADE.y + dy]) grid[ARCADE.y + dy][ARCADE.x + dx] = 0;
    }
    // Always-walkable spots even if a footprint accidentally clips them
    for (const d of DESKS) grid[d.seat.y][d.seat.x] = 1;
    for (const s of COFFEE.spots) grid[s.y][s.x] = 1;
    for (const s of PINGPONG.spots) grid[s.y][s.x] = 1;
    for (const s of ARCADE.spots) grid[s.y][s.x] = 1;
    return grid;
  }

  // A* on tile grid (4-neighbor)
  function findPath(grid, start, goal) {
    if (start.x === goal.x && start.y === goal.y) return [start];
    const key = (x, y) => `${x},${y}`;
    const open = new Map();
    const came = new Map();
    const g = new Map();
    const f = new Map();
    const sk = key(start.x, start.y);
    g.set(sk, 0);
    f.set(sk, Math.abs(goal.x - start.x) + Math.abs(goal.y - start.y));
    open.set(sk, start);

    while (open.size) {
      // pick lowest f
      let curK = null, curF = Infinity;
      for (const [k] of open) {
        const fv = f.get(k) ?? Infinity;
        if (fv < curF) { curF = fv; curK = k; }
      }
      if (!curK) break;
      const cur = open.get(curK);
      open.delete(curK);
      if (cur.x === goal.x && cur.y === goal.y) {
        const path = [cur];
        let k = curK;
        while (came.has(k)) { k = came.get(k); const [x, y] = k.split(',').map(Number); path.unshift({ x, y }); }
        return path;
      }
      const neigh = [
        { x: cur.x + 1, y: cur.y },
        { x: cur.x - 1, y: cur.y },
        { x: cur.x, y: cur.y + 1 },
        { x: cur.x, y: cur.y - 1 },
      ];
      for (const n of neigh) {
        if (n.x < 0 || n.y < 0 || n.x >= W || n.y >= H) continue;
        if (!grid[n.y][n.x]) continue;
        const nk = key(n.x, n.y);
        const tentative = (g.get(curK) ?? Infinity) + 1;
        if (tentative < (g.get(nk) ?? Infinity)) {
          came.set(nk, curK);
          g.set(nk, tentative);
          f.set(nk, tentative + Math.abs(goal.x - n.x) + Math.abs(goal.y - n.y));
          if (!open.has(nk)) open.set(nk, n);
        }
      }
    }
    return null;
  }

  window.World = { W, H, WALL_TOP, FLOOR_TOP, DESKS, COFFEE, PINGPONG, ARCADE, DECOR, buildGrid, findPath };
})();
