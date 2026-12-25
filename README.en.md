# OpenFighter EX

[繁體中文](README.md) ・ **English**

By **CLAYININDER STUDIO** ・ [**Play online**](https://clayliau2025.github.io/openfighter-ex/)

An open-source 2.5D pixel fighting game engine. You add fighters, stages and assists with JSON and images, without touching engine code. It also ships workflows that AI coding tools can follow, so an AI can build a fighter with you.

![Gameplay](docs/images/gameplay.gif)

> **Early version.** It comes with four fighters and one temporary stage. There are no assists or background music yet. The game interface is in Traditional Chinese. Gamepad and touch controls are not fully tested.

## Fighters

![Kai, Nova, Volt and Titan](docs/images/roster.png)

| Fighter | Type | Style |
| :-- | :-- | :-- |
| Kai | All-rounder | Good at any range, best for a first game |
| Nova | Rushdown | Fastest on foot, with an overhead kick to open guards |
| Volt | Zoner | Mixes slow and fast shots, up to two on screen |
| Titan | Grappler | Strongest throws and a charge that absorbs one hit |

## Play

You need [Node.js](https://nodejs.org/) 22.19 or later. Working with images also needs Python 3 and Pillow.

1. Click **Use this template** on GitHub to make your own copy, then clone it.
2. In the project folder, run:

   ```bash
   npm install
   ```

   ```bash
   npm run dev
   ```

3. Open the address it prints (usually `http://127.0.0.1:5173`).

To skip the installation, choose **Code → Codespaces** on GitHub, then run `npm run dev` there.

### Controls (change them under OPTIONS in the game)

| Action | Player 1 | Player 2 |
| :-- | :-- | :-- |
| Move, jump, crouch | `W` `A` `S` `D` | Arrow keys |
| Light, medium, heavy punch | `F` `G` `H` | `U` `I` `O` |
| Light, medium, heavy kick | `V` `B` `N` | `J` `K` `L` |
| Throw (hold back to throw behind you) | `R` | `P` |
| Command throw | Heavy punch + heavy kick | Heavy punch + heavy kick |
| Roll | Left `Shift` | Right `Shift` |

COMMAND LIST in the main menu shows every move. Facing right, the projectile is ↓↘→ + punch and the super is ↓↘→↓↘→ + punch.

## Make your own fighter

```bash
python3 -m pip install -r requirements.txt
```

```bash
npm run forge:new-fighter -- --id mina --name "Mina" --en "MINA" --archetype rushdown --pack my-pack
```

```bash
npm run dev
```

You now have a playable fighter with temporary art. `--archetype` can be `shoto` (balanced), `rushdown` (close pressure), `zoner` (long range), `grappler` (throws) or `trickster` (unusual moves).

To change a throw, write one name in `fighter.json`: 24 styles such as a judo overhead kick, a leg reap or a rolling human wheel. See [docs/THROWS.md](docs/THROWS.md).

Each move can have its own hit pause, shake and spark direction: [docs/HIT_FEEL.md](docs/HIT_FEEL.md).

To tune numbers without editing a fighter, use `move-overrides.json`: [docs/MOVE_OVERRIDES.md](docs/MOVE_OVERRIDES.md). To bring engine updates into a game you already changed: [docs/ENGINE_SYNC.md](docs/ENGINE_SYNC.md).

Next:

- **Change moves:** edit `packs/my-pack/fighters/mina/fighter.json`.
- **Add final art:** follow [art-source/README.md](art-source/README.md) (Chinese). The prompts and the image agent's guide, [GEMINI.md](art-source/GEMINI.md), are in English. One command imports the results.
- **Check your work:** `npm run validate:all`.
- **Step back:** `npm run forge:undo`.

Stages and assists work the same way with `npm run forge:new-stage` and `npm run forge:new-assist`.

### Let an AI help

Open the folder in Claude Code, Codex, Antigravity or another tool that can edit the project, and say:

> Follow the fighter-forge workflow and make me a close-range fighter.

The tool reads [AGENTS.md](AGENTS.md) and the workflows in `.agents/skills/`. Image and voice services are optional; [docs/SETUP_AI_PROVIDERS.md](docs/SETUP_AI_PROVIDERS.md) (Chinese) explains the setup. Never paste API keys into a chat.

## Put it online

GitHub Pages hosts a public site for free:

1. In your repository, open **Settings → Pages** and set Source to **GitHub Actions**.
2. Push to `main`, or run **Deploy to GitHub Pages** from the Actions tab.

`packs/my-pack` is private and never uploaded. To publish the fighters in it, rename it first:

```bash
npm run forge:move-pack -- --from my-pack --to my-heroes
```

Then open `packs/my-heroes/pack.json`, set `visibility` to `"public"` and fill in `license` (for example `"CC0-1.0"`). If either is missing, the deploy stops and nothing goes public. Check on your own computer first:

```bash
npm run check:public
```

You can also use Cloudflare; the free plan is enough:

```bash
npx wrangler login
```

```bash
npm run deploy
```

Neither site has a password, so anyone can see it. Keep fighters you don't want to publish on your own computer.

## Photos and privacy

Before you base a fighter on a real person's photo, get their consent, or a guardian's consent for a minor. Keep photos in `raw-photos/`, which is never uploaded. See [NOTICE.md](NOTICE.md).

## Using packs from other people

A pack with only JSON and images cannot run code. If it contains `behavior.ts`, that file is code that will run, so read it or trust its source before you turn the pack on.

`npm run dev` accepts connections from this computer only. To play from a phone on the same network, use `npm run dev -- --host`.

## Project layout

| Path | Contents |
| :-- | :-- |
| `src/` | Engine |
| `packs/` | Fighters, stages and assists |
| `art-source/` | Fighter and partner briefs, image prompts and raw art |
| `scripts/forge/` | Creation and checking tools |
| `.agents/skills/` | Workflows for AI tools |

## License

The engine is [MIT](LICENSE). `packs/starter/` and `art-source/` are [CC0 1.0](packs/starter/LICENSE): use them freely, no credit needed. The starter fighter images were generated with Google Gemini. What you make is yours. Details are in [NOTICE.md](NOTICE.md).

To help out, see [CONTRIBUTING.md](CONTRIBUTING.md).
