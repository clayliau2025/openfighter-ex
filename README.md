# OpenFighter EX

**繁體中文** ・ [English](README.en.md)

由 **CLAYININDER STUDIO** 製作 ・ [**線上試玩**](https://clayliau2025.github.io/openfighter-ex/)

開源的 2.5D 像素格鬥遊戲引擎。角色、場地、幫手都用 JSON 和圖片加入，不用改引擎程式；也附上 AI 工具看得懂的製作流程，可以請 AI 陪你一起做。

![實際對戰畫面](docs/images/gameplay.gif)

> **早期版本。** 目前附四位角色和一個暫用場地，還沒有幫手與背景音樂。遊戲介面是繁體中文。手把與觸控尚未完整測試。

## 角色

![Kai、Nova、Volt、Titan](docs/images/roster.png)

| 角色 | 類型 | 打法 |
| :-- | :-- | :-- |
| Kai | 平衡型 | 遠近都能打，最適合第一次玩 |
| Nova | 速攻型 | 移動最快，用中段踢破防，貼身連打 |
| Volt | 遠程型 | 慢球和快球交替，場上最多兩顆電球 |
| Titan | 摔角型 | 摔技最痛，衝撞能硬吃一下攻擊 |

## 開始玩

需要 [Node.js](https://nodejs.org/) 22.19 以上；製作圖片時另外需要 Python 3 與 Pillow。

1. 按 GitHub 頁面上的 **Use this template** 建立自己的專案，再下載到電腦。
2. 在專案資料夾執行：

   ```bash
   npm install
   ```

   ```bash
   npm run dev
   ```

3. 開啟畫面上顯示的網址（通常是 `http://127.0.0.1:5173`）。

不想安裝的話，在 GitHub 按 **Code → Codespaces** 建立線上環境，再執行 `npm run dev`。

### 操作（可在遊戲的 OPTIONS 修改）

| 動作 | 1P | 2P |
| :-- | :-- | :-- |
| 移動、跳、蹲 | `W` `A` `S` `D` | 方向鍵 |
| 輕、中、重拳 | `F` `G` `H` | `U` `I` `O` |
| 輕、中、重腳 | `V` `B` `N` | `J` `K` `L` |
| 摔技（按住後方向是往後摔） | `R` | `P` |
| 指令摔 | 重拳＋重腳 | 重拳＋重腳 |
| 翻滾 | 左 `Shift` | 右 `Shift` |

全部招式在主選單的 COMMAND LIST。朝右時，氣彈是 ↓↘→＋拳，超必殺是 ↓↘→↓↘→＋拳。

## 做一位自己的角色

```bash
python3 -m pip install -r requirements.txt
```

```bash
npm run forge:new-fighter -- --id mina --name "米娜" --en "MINA" --archetype rushdown --pack my-pack
```

```bash
npm run dev
```

這樣就有一位能打的角色，先用暫時的圖。`--archetype` 可以選 `shoto`（平衡）、`rushdown`（近戰壓制）、`zoner`（遠程）、`grappler`（摔技）、`trickster`（變化）。

想換摔技，在 `fighter.json` 寫一個名字就好：巴投、大外割、人體風火輪等 24 種，見 [docs/THROWS.md](docs/THROWS.md)。

接著：

- **改招式**：編輯 `packs/my-pack/fighters/mina/fighter.json`。
- **只微調數值**：用 `move-overrides.json`，不必動角色檔案，見 [docs/MOVE_OVERRIDES.md](docs/MOVE_OVERRIDES.md)。
- **調打擊手感**：每一招都能設定停頓、震動和火花方向，見 [docs/HIT_FEEL.md](docs/HIT_FEEL.md)。
- **換成正式圖片**：照 [art-source/README.md](art-source/README.md)，把裡面的 prompt 交給產圖 AI，再用一行指令匯入。
- **檢查**：`npm run validate:all`。
- **後悔了**：`npm run forge:undo` 回到上一步。

場地和幫手分別用 `npm run forge:new-stage` 和 `npm run forge:new-assist`。

### 請 AI 幫你做

用 Claude Code、Codex、Antigravity 等能讀寫專案的工具開啟資料夾，直接說：

> 請依照 fighter-forge 流程，幫我做一位近戰型的角色。

工具會讀取 [AGENTS.md](AGENTS.md) 和 `.agents/skills/` 裡的流程。產圖與配音服務都是選用的，設定方式在 [docs/SETUP_AI_PROVIDERS.md](docs/SETUP_AI_PROVIDERS.md)。不要把 API key 貼進對話。

## 放上網路

GitHub Pages 是免費的公開網站：

1. 到專案的 **Settings → Pages**，Source 選 **GitHub Actions**。
2. 推送到 `main`，或在 Actions 頁手動執行 **Deploy to GitHub Pages**。

`packs/my-pack` 是私人資料夾，不會上傳。要公開裡面的角色，先把它改名：

```bash
npm run forge:move-pack -- --from my-pack --to my-heroes
```

再打開 `packs/my-heroes/pack.json`，把 `visibility` 改成 `"public"`，並填好 `license`（例如 `"CC0-1.0"`）。少了任何一項，部署會停下來，不會公開任何東西。先在自己電腦確認：

```bash
npm run check:public
```

也可以放在 Cloudflare，免費方案即可：

```bash
npx wrangler login
```

```bash
npm run deploy
```

這兩種網站都沒有密碼，任何人都能看到。不想公開的角色，請留在自己的電腦上玩。

## 照片與隱私

用真人照片做角色前，先取得本人同意，未成年人由監護人同意。照片放 `raw-photos/`，這個資料夾不會上傳。詳見 [NOTICE.md](NOTICE.md)。

## 用別人做的內容包

只有 JSON 和圖片的內容包不會執行程式。如果裡面有 `behavior.ts`，那是會執行的程式碼，請先看過內容或確認來源再啟用。

`npm run dev` 只讓這台電腦連線。想用同一個網路的手機試玩，改用 `npm run dev -- --host`。

## 專案結構

| 位置 | 內容 |
| :-- | :-- |
| `src/` | 引擎 |
| `packs/` | 角色、場地、幫手 |
| `art-source/` | 角色與幫手的設定、產圖 prompt 與原稿 |
| `scripts/forge/` | 製作與檢查工具 |
| `.agents/skills/` | 給 AI 工具的製作流程 |

## 授權

引擎採 [MIT](LICENSE)；`packs/starter/` 與 `art-source/` 採 [CC0 1.0](packs/starter/LICENSE)，可以自由使用、不必標示出處。入門角色的圖片由 Google Gemini 生成。你自己做的內容屬於你。細節見 [NOTICE.md](NOTICE.md)。

改過引擎、又想拿到新版功能，見 [docs/ENGINE_SYNC.md](docs/ENGINE_SYNC.md)。

想幫忙請看 [CONTRIBUTING.md](CONTRIBUTING.md)。未來方向與類似專案的比較在 [docs/SIMILAR_PROJECTS.md](docs/SIMILAR_PROJECTS.md)。
