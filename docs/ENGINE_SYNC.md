# 引擎更新同步 / Engine sync

你用 OpenFighter EX 做了自己的遊戲，也改過引擎，之後想拿到新版引擎的功能，用這個工具合併。
它保留你的修改，只帶入新版改過的部分。

*Brings engine updates into a game you built from this repository, keeping your own changes. The result goes on a new branch; your folder is never edited.*

在**新版引擎**的資料夾執行。先預覽，不會改動任何檔案：

```bash
npm run sync:engine -- --to ../my-game --base <提交編號>
```

`--base` 是你的遊戲當初從哪一版引擎開始，只有第一次需要。確認後加上 `--apply`：

```bash
npm run sync:engine -- --to ../my-game --base <提交編號> --apply
```

結果會放在旁邊的新資料夾 `my-game-sync-xxxxxxx` 和新分支，原本的資料夾不會動到。

1. **沒有衝突**：已經提交到新分支。
2. **有衝突**：工具會列出檔案並停下，不會提交。搜尋 `<<<<<<<`，決定要留哪一邊，再提交。
3. 在新資料夾安裝套件（`npm install`），跑完你的遊戲的全部測試，再把分支合併回去。

## 會處理什麼

| 處理 | 不處理 |
| :-- | :-- |
| `src/`、`scripts/`、`index.html` | `packs/`、`public/`、`art-source/`、`docs/` |
| `package.json` 的指令 | `package.json` 的名稱、版本、套件 |
| | 測試 `src/__tests__/`、授權、`game.config.json` |

只讀取兩邊**已提交**的內容。圖檔兩邊都改過時，保留你的。新版刪掉的檔案只會列出，不會替你刪。
兩邊從一開始就不同、而新版沒改過的檔案不會列出；如果合併後缺檔案，型別檢查（`npx tsc --noEmit`）會指出來。

## 保留自己的版本

- **只有這一次**：`--keep src/a.ts,src/b.ts`
- **以後都不要動**：寫在你的遊戲的 `.engine-base.json`。資料夾結尾要加 `/`。

```json
{ "commit": "上次同步到的提交編號，由工具填寫", "skip": ["src/render/throwFx/"] }
```

## 開發新功能時

想讓功能容易同步，新程式放在 `src/features/<功能>/`，舊檔案只加幾行呼叫；新設定都做成選填，沒填時遊戲必須和原本一樣。
