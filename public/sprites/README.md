# Sprites

Drop pixel-character PNGs into:

- `claude/` — characters used for Claude Code sessions (suggested: orange-tinted)
- `codex/` — characters used for Codex sessions (suggested: green-tinted)

Each PNG should be a single character on a transparent background. Square aspect (e.g. 32×32 or 64×64) works best. The CSS scales them up with `image-rendering: pixelated`.

The server lists this folder at `/sprites/<kind>/index.json`, and the client picks one per session by hashing the session id. If the folder is empty the app falls back to colored emoji glyphs so it still works out of the box.

## Free CC0 sources

- https://opengameart.org/ — search "tiny RPG character" or "16x16 character"
- https://itch.io/game-assets/free/tag-pixel-art — many free character packs
