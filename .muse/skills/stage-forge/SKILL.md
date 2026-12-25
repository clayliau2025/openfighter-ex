---
name: stage-forge
description: >-
  Portable workflow for creating, scaling, validating, and inspecting a 2.5D
  parallax battle stage in OpenFighter EX using stage.manifest.json.
---

# Stage Forge (Portable Workflow)

Build crisp 2.5D side-scrolling stages with realistic human-to-architecture proportions.

## Pipeline
1. **Ask 3 Short Questions**:
   - Setting & time of day (day / golden hour / night)
   - Ground surface & reflection mood (matte / glossy wood / wet asphalt)
   - Background music vibe (`builtin-cc0` track choice or custom MP3)
2. **Clean Reference Photos**:
   - Run `npm run forge:scrub-exif -- --input raw-photos/<photo> --output raw-photos/clean_<photo>`.
3. **Concept & Proportion Check**:
   - Run `npm run forge:concept -- --kind stage --id <sid>`.
   - Ensure doors, chairs, counters, and vehicles scale naturally to a 175cm adult fighter standing on `groundY`.
4. **Scaffold Manifest**:
   - Run `npm run forge:new-stage -- --id <sid> --name "<Name>" --badge "<BADGE>" --pack <packId>`.
   - The stage is playable immediately with a temporary background, and its pack is switched on in `game.config.json`.
   - Replace the temporary art: put the `16:9` background PNG (default `1344x756`) in `packs/<packId>/stages/<sid>/` and update `source`, `visualConfig`, `depthSpec`, `metrics`, `lighting`, and `bgmTrack` (or `bgmUrl` for your own MP3 next to the manifest) in `stage.manifest.json`.
   - `visualConfig.groundY` is where feet touch the floor on a 640x360 screen; `lighting.ambientTint` / `rimColor` colour the fighters to match the scene.
5. **Validate & Inspect Report**:
   - Run `npm run validate:all`.
   - Run `npm run report:stage <sid>` and inspect `reports/stages/<sid>/index.html` (which overlays 175cm and 135cm silhouettes along `groundY`).
