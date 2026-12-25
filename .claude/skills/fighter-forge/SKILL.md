---
name: fighter-forge
description: >-
  Portable workflow for designing, scaffolding, packing, validating, and reporting
  a playable fighter in OpenFighter EX from a reference photo and 3 short questions.
---

# Fighter Forge (Portable Workflow)

This skill works across Antigravity, Codex, Claude Code, and Muse with zero tool lock-in.

## Golden Rules
1. Never skip design confirmation: ask 3 concise multiple-choice questions first (archetype, signature move theme, super style).
2. Prefer **classic arcade multi-hit action supers** by default unless the creator asks for a hit-confirm cinematic sequence.
3. Strip EXIF metadata before storing reference photos: run `npm run forge:scrub-exif -- --input raw-photos/<file> --output raw-photos/clean_<file>`.
4. Create a rollback point automatically before changing manifests (`npm run forge:snapshot`).
5. Never put API keys in chat or commit `.env.local` or `raw-photos/`.

## Step-by-Step Pipeline
1. **Interactive Design (3 Questions)**:
   - Role archetype: `shoto` / `rushdown` / `zoner` / `grappler` / `trickster` / `boss`
   - Signature props / projectile / command-throw idea
   - Super style: multi-hit on-stage action combo or hit-confirm cinematic
2. **Concept Art**:
   - Run `npm run forge:concept -- --kind fighter --id <cid>`.
   - If the active agent has native image generation and `forge.config.json.providers.image === "agent-native"`, generate the concept turnaround and portrait; otherwise follow the configured provider or manual PNG drop-in.
3. **Scaffold Manifest**:
   - Run `npm run forge:new-fighter -- --id <cid> --name "<Name>" --en "<EN_NAME>" --archetype <archetype> --pack <packId> --accent "#RRGGBB"`.
   - This takes a snapshot, writes a balanced move set, draws temporary pixel art, and switches the pack on in `game.config.json`. The fighter is playable immediately with `npm run dev`; let the creator try it before spending time on art.
   - Personalise `packs/<packId>/fighters/<cid>/fighter.json`: move names, `bio`, `projectileDsl`, `exOverride`, `onTickFx`. A move only needs the fields you change; when you change `damage` or timing, hit counts and cancel windows follow automatically.
   - Throws: set `"throwStyle"` on `M5` and `M11` to one of the 24 styles in `docs/THROWS.md`. Pick two that look different and suit the character. The style brings its own timing; `throwImpactTick` overrides when the slam lands, and the recovery after it does not change.
   - Hit feel: give the main heavies and specials a `"feel"` block (`docs/HIT_FEEL.md`): `sparkAngle` follows the blow (0 forward, 70-80 uppercut, -70 slam), `shakeDir` matches it, and `hitstop` suits the character (9-10 quick, 14-15 heavy). Leave light attacks alone.
   - To rebalance a fighter that already exists, or one from another pack, write `packs/<packId>/move-overrides.json` instead of editing its files (`docs/MOVE_OVERRIDES.md`).
   - A `<move>_HITS` list in `frameMap` shows a different pose for every hit of a multi-hit move. `"scaleFrom": "base"` on a sheet keeps the body the same size as in `base.png`.
   - `projectileDsl.kind` and `onTickFx.vfxClipId` must match a `clipId` in `fighter.visuals.json`.
   - Use optional `behavior.ts` ONLY for unique mechanics (storing state strictly in `fighter.customVars: Int32Array(8)` and `ctx.nextRng()`).
4. **Final Art (replace the temporary sheets one at a time)**:
   - Every sheet is `1024x512`, 4 columns x 2 rows, facing right, feet on `y=230`. Cell order, left to right then down:
     - `base.png`: idle A, idle B, walk A, walk B, crouch, jump, guard, hurt
     - `attacks.png`: punch wind-up, punch hit, kick wind-up, kick hit, crouch attack, air attack, grab, knocked down
     - `specials.png`: cast wind-up, cast release, rising uppercut, rush, spin, super charge, super hit, victory
     - `throws.png`: throwing (clamp, lift, overhead, slam), then being thrown (held, flat with the head on the right, upside down, landing). Wired as `THROW` and `THROWN` in `frameMap`. A fighter without it still works, with simpler throws. A pose drawn the wrong way round is mirrored with `--flip-throw 6`.
     - `vfx.png`: projectile 1-4, impact 1-4
     - `portrait.png`: square bust portrait (768x768)
   - Prompts for all sheets, with four finished character briefs to copy, are in `art-source/`. Put raw images in `art-source/<cid>/raw/` and run `npm run forge:import-art -- --fighter <cid> --pack <packId>` to check, pack and install them together.
   - For a single sheet, run `npm run forge:pack-sheet -- --input <raw.png> --output packs/<packId>/fighters/<cid>/base.png --qa reports/qa_<cid>_base.png --mode fighter`.
   - Visually inspect `reports/qa_<cid>_base.png` if the active agent can view images; otherwise enforce `npm run validate:assets -- --path packs/<packId>/fighters/<cid>/base.png --strict-inset`.
   - `npm run validate:assets` keeps listing files that are still temporary art.
5. **Voice Line**:
   - Run `npm run forge:voice -- --text "<callout>" --out packs/<packId>/fighters/<cid>/super.mp3`, then set `"audio": { "superVoiceUrl": "./super.mp3" }` in `fighter.json`.
6. **Validate & Report**:
   - Run `npm run validate:all` and `npm run report:fighter <cid>`.
   - Share the offline HTML report `reports/fighters/<cid>/index.html` with the creator.
   - Optional launch kit: `npm run forge:marketing -- --kind all --fighter <cid>` (posters and an 18-second gameplay short).
   - Not happy with the result? `npm run forge:undo` steps back to the previous snapshot; the current state is saved first.
