---
name: one-click-deploy
description: >-
  Pre-flight privacy, IP, schema, and build verification workflow for deploying
  OpenFighter EX to GitHub Pages or Cloudflare as a public site.
---

# One-Click Deploy

Always run privacy, IP, and build checks BEFORE deploying anywhere.

## Pre-Flight Gate (Mandatory)
```bash
npm run doctor
npm run validate:all
npm run build
```

## Target Options
Both targets are public and have no password. If the creator wants the game to stay private, do not deploy: they play it with `npm run dev`.

Run `npm run check:public` first. It fails when the game or an active pack is marked private, or a pack is missing from the repository or has no licence. Never change `visibility` to `public` without the creator's clear yes.
1. **GitHub Pages**: the creator sets Settings > Pages > Source to **GitHub Actions**; `.github/workflows/deploy-pages.yml` then deploys every push to `main`.
2. **Cloudflare**: after `npx wrangler login`, `npm run deploy` runs the check, builds and deploys.

## Post-Deploy Check
- Verify the deployed URL loads with zero console errors, crisp sprites, working audio unlock, and clean mobile layout.
