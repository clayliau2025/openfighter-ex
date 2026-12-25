---
name: assist-forge
description: >-
  Portable workflow for adding an original Partner / Assist System character
  (3 distinct assist moves + 4x2 sprite sheet) via assist.json.
---

# Assist Forge (Partner / Assist System)

Create original Partner / Assist characters with zero edits to engine source files.

## Rules & Balance Caps
- Keep cooldown between `288` and `432` ticks (6–9 seconds at 48Hz).
- Cap single-hit assist move damage at `<= 75`.
- Use only original characters, mascots, or pets — never copyrighted third-party characters.
- Pack `4×2` (`1024×512`) RGBA sheets cleanly with `240×240` cells aligned at foot origin `(120, 218)`.

## Finished examples
`art-source/assists/` holds three complete partner designs to copy: `bram` (strike, overhead, anti-air), `pip` (projectiles) and `nori` (healing, low, anti-air). Each folder has the look and image prompts (`character.md`), the moves (`assist.json`) and a `raw/` folder for the art.

## Steps
1. Ask 3 questions: mascot/pet theme, preferred role (`strike` / `projectile` / `antiair` / `buff`), and signature crossover finisher name.
2. Pick a route:
   - **Art first**: copy the closest folder in `art-source/assists/` to `art-source/assists/<aid>/`, empty `raw/`, then rewrite `character.md` and `assist.json` (`id` and `spec.id` must match the folder name). Importing the art in step 4 creates the partner.
   - **Play first**: `npm run forge:new-assist -- --id <aid> --name "<Name>" --en "<EN_NAME>" --pack <packId> --accent "#RRGGBB"` makes a playable partner with temporary art (snapshot and pack activation included). Copy its `assist.json` rules from step 3 and add art later.
3. Design the 3 moves (slot `0` neutral/down, `1` forward, `2` back). Slot `2` is also the guard-cancel move, so keep it a fast anti-air. Give the three moves different jobs:
   - Reach: melee partners start `spawnOffsetX` px in front of the player (negative is behind) and move `vxPerTick` for `activeTicks`. A strike should connect from about 150 px away, an anti-air from 60-90 px; the examples do.
   - `melee`: `hitboxLocal`, `vxPerTick`; `guardLevel` `M` must be blocked standing (use `startupTicks` >= 16), `L` crouching.
   - `projectile`: `projectile.kind` is `<aid>_shot`, drawn from `visuals.vfxUrl` (`./vfx.png`). Without that picture a plain glowing ball is shown.
   - `buff`: `healHp`, `healGuard`, `healRangePx`; use a longer cooldown.
4. Generate the art and install it:
   - Image agents follow `art-source/assists/GEMINI.md`: `sheet.png`, `portrait.png`, and `vfx.png` for partners that shoot.
   - Cell order of `sheet.png` (4x2): entrance (also used to measure height, so draw it standing), move 1 wind-up, move 1 hit, move 2 wind-up, move 2 hit, move 3 wind-up, move 3 hit, exit.
   - Check: `npm run forge:import-art -- --assist <aid>`, then look at `reports/art/assist-<aid>/`.
   - Install: add `--pack <packId>`. A pose facing the wrong way is mirrored with `--flip-pose 4`.
5. Run `npm run validate:all`, then `npm run dev` and call all 3 moves in training mode.
