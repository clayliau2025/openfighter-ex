# AGENTS.md — OpenFighter EX Universal Agent Entrypoint

This repository is powered by **OpenFighter EX** (48Hz deterministic 2.5D pixel arcade fighting engine, MIT-licensed core). These instructions apply identically to **Antigravity**, **Codex**, **Claude Code**, and **Muse**.

## Core Workflow Commands
- Interactive setup wizard: `npm run setup`
- Environment & privacy check: `npm run doctor`
- Full 6-gate validation suite: `npm run validate:all`
- Offline HTML reports: `npm run report:fighter <id>`, `npm run report:stage <id>`, `npm run report:roster`
- Scaffold new fighter / stage / assist (playable at once, with temporary art): `npm run forge:new-fighter`, `npm run forge:new-stage`, `npm run forge:new-assist`
- Pack & QA sprite/VFX sheet: `npm run forge:pack-sheet`
- Character art prompts & raw art: `art-source/` (image agents start at `art-source/GEMINI.md`); check and install with `npm run forge:import-art -- --fighter <id> [--pack <packId>]`. Partners: `art-source/assists/GEMINI.md` and `--assist <id>`
- Strip photo EXIF metadata: `npm run forge:scrub-exif`
- Voice synthesis / mastering: `npm run forge:voice`
- Concept art, marketing posters & gameplay short: `npm run forge:concept`, `npm run forge:marketing`
- Snapshot / rollback: `npm run forge:snapshot`, `npm run forge:undo`
- Rename a pack, e.g. to publish what is in the never-uploaded `packs/my-pack`: `npm run forge:move-pack -- --from my-pack --to <packId>`
- Check that nothing private would go public: `npm run check:public` (runs before every public deploy)
- Sync cross-agent adapters: `npm run agent:sync`
- Build & tests: `npx tsc --noEmit && npm run build && NODE_OPTIONS="--expose-gc" npx vitest run`
- Accept an intended change to how fights play out: `npm run test:golden`, then commit the new `golden_baseline.json`

## Portable Skills (`.agents/skills/`)
- `fighter-forge` — Add/revise playable fighters declaratively via `fighter.json` + `fighter.visuals.json`
- `stage-forge` — Add/tune 2.5D parallax stages via `stage.manifest.json`
- `assist-forge` — Add original Partner / Assist characters via `assist.json`
- `audio-forge` — Generate voice callouts & master recordings (`-13.5 LUFS`)
- `concept-art-forge` — Produce concept turnarounds, expression sheets, and stage briefs
- `marketing-forge` — Produce zero-cost posters (`16:9`, `9:16`, `og:image`, controls card) & trailer plans
- `game-branding` — Update title, theme, active packs, and VRAM preset via `game.config.json`
- `one-click-deploy` — Run pre-flight privacy/IP/build checks and deploy safely

## Strict Safety & Quality Guardrails
1. **Zero Secret Leaks**: Never ask users to paste API keys into chat, and never commit `.env.local`, `raw-photos/`, `reports/`, `.forge-backups/`, or private packs.
2. **Clean-Room IP**: Public packs, skills, and docs must contain zero third-party copyrighted characters, moves, or trademarks. Use the neutral term **"Partner / Assist System"**.
3. **Zero Core Edits for New Content**: Add new fighters, stages, and assists under `packs/<packId>/` using declarative JSON manifests rather than modifying `src/`.
4. **Always Snapshot & Validate**: Take `npm run forge:snapshot` before edits and pass `npm run validate:all` after edits.
5. **Visual Quality**: Follow `.agents/rules/pixel-vfx-quality.md` — no primitive solid-block VFX for final assets; inspect dark-background QA sheets before wiring sprites.
