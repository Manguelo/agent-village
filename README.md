# agent-village

A tiny dashboard that shows every Claude Code and Codex CLI session running on your machine — and optionally on other machines on the same WiFi — as pixel-art people in a scene. Hover a person to see what that session is working on. A leaderboard ranks users by concurrent agents and longest-running session.

## Run (single machine)

```sh
node server.js
```

Then open http://localhost:7777 (set `PORT=...` to override).

The server binds to `127.0.0.1` only — it is not reachable from other devices on your network. The dashboard exposes your running session prompts (`lastPrompt`) and a `POST /focus/:pid` endpoint that activates terminal windows.

macOS only — uses `lsof`, `ps`, and `osascript`. No dependencies (Node standard library + browser CDNs).

## Multi-host mode

You can run one machine as a **hub** and have other laptops on the LAN publish their sessions to it. The hub's browser then shows everyone's agents in the same village.

### Pick a shared token

```sh
openssl rand -hex 32
```

All hub and publisher machines must use the same value in `VILLAGE_TOKEN`. Don't commit it; put it in your shell profile or a launchd plist.

### Hub (the machine showing the dashboard)

```sh
VILLAGE_MODE=hub VILLAGE_TOKEN=<token> node server.js
```

The hub binds to `0.0.0.0` so other machines can reach it. **This intentionally exposes your local `lastPrompt` to anyone on the LAN with the token** — only run this on a network you control.

### Publisher (each laptop joining the village)

```sh
VILLAGE_MODE=publish VILLAGE_HUB=http://hub.local:7777 VILLAGE_TOKEN=<token> node server.js
```

The publisher reads its own Claude/Codex sessions every 2s and POSTs them to the hub. It heartbeats even when there are no sessions; if it stops publishing for 10s, its agents disappear from the dashboard.

The publisher also serves a local-only sprite editor at http://localhost:7777/appearance. It binds to `127.0.0.1`, so the editor is only available on the publisher machine.

### Customize your sprite

Open the editor on each publisher machine:

```sh
open http://localhost:7777/appearance
```

Saving a look writes `~/.agent-village/appearance.json` and applies it to every agent published by that machine. The editor supports colors, hair style, glasses, shirt options, and pants/shorts. The next heartbeat updates the hub automatically. If there is no saved look, the app uses the normal generated sprites.

The editor saves these appearance fields:

- `skin`, `hair`, `shirt`, `pant`, `shoe`, `accent` — hex colors.
- `hairStyle` — one of `short`, `long`, `spike`, or `cap`.
- `shirtStyle` — one of `tee`, `hoodie`, `jacket`, or `overalls`.
- `bottomStyle` — `pants` or `shorts`.
- `hasGlasses` — `true` or `false`.

Example saved profile:

```json
{
  "skin": "#f5d0a9",
  "hair": "#123456",
  "shirt": "#6ba368",
  "pant": "#334455",
  "shoe": "#1a1410",
  "accent": "#f5e6c8",
  "hairStyle": "cap",
  "shirtStyle": "hoodie",
  "bottomStyle": "shorts",
  "hasGlasses": true
}
```

Invalid or missing fields are ignored and fall back to generated defaults, so older saved profiles continue to work.

To store the file somewhere else:

```sh
VILLAGE_APPEARANCE_FILE=/path/to/appearance.json \
VILLAGE_MODE=publish VILLAGE_HUB=http://hub.local:7777 VILLAGE_TOKEN=<token> node server.js
```

Use **Reset to generated** in the editor to delete the saved look and return to normal generated sprites.

### Privacy: redact prompts

If you don't want your prompts visible to other viewers, set `VILLAGE_REDACT_PROMPTS=1` on the **publisher** (or on the hub for the hub's own sessions). Prompts are stripped before they ever cross the wire. The agent and its host/user are still visible — just no `lastPrompt`.

```sh
VILLAGE_MODE=publish VILLAGE_HUB=http://hub.local:7777 VILLAGE_TOKEN=<token> \
VILLAGE_REDACT_PROMPTS=1 node server.js
```

### Notes

- **Focus terminal is local-only** by design. The button in the side panel is disabled for agents on other machines — cross-machine `osascript` is not implemented.
- **Identity**: the leaderboard ranks by OS username (`os.userInfo().username`). Hostnames are shown alongside.
- **Don't run a publisher and the hub on the same machine** — both will surface the same local sessions. The hub already discovers its own.

## How it works

- **Claude sessions** are read from `~/.claude/sessions/<PID>.json` (live metadata Claude Code itself writes) and `~/.claude/projects/<slug>/<sessionId>.jsonl` (conversation log).
- **Codex sessions** are linked by matching the running `codex` process's working directory (via `lsof`) to the most recent `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` file with the same cwd.
- Each session is stamped with `hostname`, `username`, `globalId = ${hostname}:${sessionId}`, and `startedAt` (from `ps -o lstart`).
- The hub polls every 2s, merges its own sessions with publisher heartbeats (deduped by `globalId`), and broadcasts a `{ sessions, leaderboard, hub }` payload over Server-Sent Events on `/events`.
- Sprites are generated in the browser from the session id unless a publisher includes a saved appearance profile.
