---
name: audio-forge
description: >-
  Portable workflow for generating voice callouts, mastering phone recordings
  to arcade loudness (-13.5 LUFS), and integrating CC0/original BGM tracks.
---

# Audio Forge (Voice & BGM Pipeline)

All audio workflows support zero-cost local fallbacks alongside optional API providers configured in `forge.config.json`.

## Voice Callouts
- **Character name announcements**: keep one consistent announcer voice across the whole roster.
- **Super move callouts**: keep lines punchy (4–8 words / ~2.0–2.8 seconds).
- **Phone recording mastering** (free, offline):
  `npm run forge:voice -- --master --input raw-photos/voice.m4a --output packs/<packId>/fighters/<cid>/super.mp3`
- **Free TTS fallback** (`edge-tts`):
  `npm run forge:voice -- --provider edge-tts --text "<line>" --out packs/<packId>/fighters/<cid>/super.mp3`
- Output format: `44100 Hz`, mono, `128 kbps`, `-13.5 LUFS`, true peak `-1.5 dBTP`.

## Background Music (BGM)
- Default `builtin-cc0` requires zero keys and is safe for MIT/public builds.
- Custom MP3 files can be referenced by `stage.manifest.json` (`bgmUrl`).
- Always verify music licensing before public distribution (avoid free-tier streaming music plans that forbid redistribution; consult `docs/SETUP_AI_PROVIDERS.md`).
