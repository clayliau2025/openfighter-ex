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

## Steps
1. Ask 3 questions: mascot/pet theme, preferred role (`strike` / `projectile` / `antiair` / `buff`), and signature crossover finisher name.
2. Scaffold a playable partner (snapshot, `assist.json`, temporary art, and pack activation included):
   `npm run forge:new-assist -- --id <aid> --name "<Name>" --en "<EN_NAME>" --pack <packId> --accent "#RRGGBB"`
3. Personalise the 3 moves in `packs/<packId>/assists/<aid>/assist.json` (slots `0` neutral/down, `1` forward, `2` back).
4. Generate or import a `4x2` sprite sheet on a solid green or magenta backdrop. Cell order: entrance (also used to measure height, so draw it standing), move 1 wind-up, move 1 hit, move 2 wind-up, move 2 hit, move 3 wind-up, move 3 hit, exit. Pack it with:
   `npm run forge:pack-sheet -- --input <raw.png> --output packs/<packId>/assists/<aid>/sheet.png --qa reports/qa_<aid>.png --mode fighter`
5. Run `npm run validate:all` to verify schema, asset quality, balance caps, IP safety, and privacy.
