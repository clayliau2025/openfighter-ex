---
name: concept-art-forge
description: >-
  Create structured concept art briefs and prompts for fighter turnarounds,
  expression sheets, stage atmosphere/proportion guides, and arcade logos.
---

# Concept Art Forge

Generate crisp design sheets BEFORE investing time in sprite sheets or VFX flipbooks.

## Usage
- Fighter concept brief: `npm run forge:concept -- --kind fighter --id <cid>`
- Stage concept brief: `npm run forge:concept -- --kind stage --id <sid>`

## Provider Dispatch
- Read `forge.config.json` -> `providers.image`.
- If `agent-native` and the current agent supports native image generation, produce the requested sheet directly and save it under `reports/concepts/<id>/` (or `packs/<packId>/...`).
- Otherwise display the generated prompt template from `reports/concepts/<id>/brief.md` for `comfyui-local`, `manual`, or the configured API provider.

## Quality Checklist
- Clear bold silhouette with distinct 3-color palette readable at 640×360 arcade scale.
- Front / side / back turnaround plus 4 expressions (confident, angry, hurt, victory).
- Stages show a flat playable floor strip at the bottom ~25% and realistic human-height architecture.
- Zero watermarks, zero copyrighted logos, zero unintended text overlays.
