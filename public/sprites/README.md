# Sprites

Agent sprites are generated in the browser by `public/sprites.jsx`.

By default, each session gets a deterministic generated look from its session id. A publisher can override that with a saved appearance profile from the local editor at `/appearance`; when the profile is deleted, sessions go back to the normal generated look.

The SVG files in `claude/` and `codex/` are legacy generated assets kept for reference. They are not used by the current canvas renderer.
