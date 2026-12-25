---
name: marketing-forge
description: >-
  Generate zero-cost marketing posters (16:9 VS card, 9:16 vertical story,
  1200x630 og:image, 1080x1080 challenger card, controls quick-guide) and
  short gameplay videos recorded from the real engine in OpenFighter EX.
---

# Marketing Forge (Posters & Trailers)

Produce shareable launch assets without paying for video APIs by default.

## Static Posters (Zero API Cost)
```bash
npm run forge:marketing -- --kind posters --p1 <hero1> --p2 <hero2> --fighter <newHero> --url "<gameUrl>"
```
Use fighter ids: names, colours, and portraits come from the game. Outputs inside `reports/marketing/`:
- `poster_vs_16x9.png` (`1280×720`)
- `poster_story_9x16.png` (`720×1280`)
- `og_share_1200x630.png` (`1200×630`)
- `card_challenger_1080x1080.png` (`1080×1080`)
- `card_controls_1280x720.png` (`1280×720` Keyboard / Xbox / Touch cheat sheet)

## Gameplay Short (Zero API Cost)
```bash
npm run forge:marketing -- --kind trailer --fighter <hero1> --p2 <hero2> --stage <stageId> --seconds 18
```
- Plays computer-vs-computer rounds in the real engine, picks the most exciting round won by the first fighter, and writes `trailer_16x9.mp4` and `trailer_9x16.mp4` with stage music. Sound effects are not recorded.
- Optional: `--assist <aid>`, `--title "<text>"`, `--tagline "<text>"`.
- Needs `ffmpeg` and an installed Chrome, Edge, or Chromium (`FORGE_CHROME` can point to it). Without them it writes a shot list and exits with an error so the gap is visible.
- `--mode plan` writes only the shot list, for creators who edit their own recording.
- `--kind all` makes posters and video together.

## Privacy Reminder
Never embed private family names, raw un-scrubbed photos, or secret URLs into public promotional cards.
