# agent-village

A tiny localhost dashboard that shows every Claude Code and Codex CLI session you currently have running as a pixel-art person standing in a scene. Hover a person to see what that session is working on.

## Run

```sh
node server.js
```

Then open http://localhost:7777 (set `PORT=...` to override).

The server binds to `127.0.0.1` only — it is not reachable from other devices on your network. Don't change this without thinking: the dashboard exposes your running session prompts (`lastPrompt`) and a `POST /focus/:pid` endpoint that activates terminal windows.

macOS only — uses `lsof`, `ps`, and `osascript`. No dependencies (Node standard library + browser CDNs).

## How it works

- **Claude sessions** are read from `~/.claude/sessions/<PID>.json` (live metadata Claude Code itself writes) and `~/.claude/projects/<slug>/<sessionId>.jsonl` (conversation log).
- **Codex sessions** are linked by matching the running `codex` process's working directory (via `lsof`) to the most recent `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` file with the same cwd.
- The server polls every 2s and pushes updates over Server-Sent Events when the session list changes.
- Sprites are read from `public/sprites/{claude,codex}/`. Drop CC0 pixel characters in there. Falls back to emoji if empty. See `public/sprites/README.md`.
