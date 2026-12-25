---
name: game-branding
description: >-
  Rebrand OpenFighter EX title, subtitle, slug, active packs, default matchup,
  and VRAM preset cleanly via game.config.json without editing engine code.
---

# Game Branding

All brand configuration lives in `game.config.json`.

## Checklist
1. Take a snapshot first: `npm run forge:snapshot -- --label branding`.
2. Update `game.config.json`:
   - `title`, `subtitle`, `slug`, `locale`, `studio` (maker's name on the title screen; optional)
   - `activePacks`: list only the packs to include in this build
   - `defaults`: `p1Char`, `p2Char`, `p1Assist`, `p2Assist`, `stageId`, `bossCharId`
   - `performance`: `console_mobile` (112 MB), `desktop_hd` (512 MB), or `unlimited`
3. Run `npm run validate:schema && npm run build`.
4. Confirm the generated `dist/index.html` displays the updated `<title>` automatically via the Vite pack plugin.
5. Roll back anytime with `npm run forge:undo`.
