# 參與貢獻

歡迎回報問題、修正錯誤和改進工具。English follows below.

## 送出修改前

1. 新角色、場地、幫手放在自己的專案就好，不需要送回這裡。這裡只收引擎、工具、文件與入門角色包的修改。
2. 執行全部檢查：

   ```bash
   npm run build
   ```

   ```bash
   NODE_OPTIONS=--expose-gc npm test
   ```

   ```bash
   npm run validate:all
   ```

3. 改變了對戰結果（傷害、時間、判定）時，基準測試會失敗。確定是刻意的改變，就執行 `npm run test:golden`，並在說明裡寫出原因。
4. 說明改了什麼、怎麼確認。畫面有變化請附圖。

## 內容規則

- 只收原創內容。不要使用他人的角色、招式名稱、商標、音樂，也不要以真人為原型。
- AI 生成的圖片可以送，請在 `raw/CREDITS.md` 寫明工具與日期，並確認服務條款允許以 CC0 釋出。
- 不要提交 API key、真人照片或私人內容包。

送出修改即表示你有權提供這些內容，並同意以該檔案所在位置的授權釋出（引擎 MIT，`packs/starter/` 與 `art-source/` 為 CC0 1.0）。

---

## English

- New fighters, stages and assists belong in your own copy. This repository takes changes to the engine, tools, docs and starter pack.
- Before you send a pull request, run the three commands above.
- If you meant to change how fights play out, run `npm run test:golden` and say why.
- Original content only: no existing characters, move names, trademarks, music or real people. AI-made images are fine if `raw/CREDITS.md` names the tool and date and the service allows CC0 release.
- Never commit API keys, photos of people or private packs.
- By contributing you confirm that you have the right to do so, and you agree to the license of the place you change (MIT for the engine, CC0 1.0 for `packs/starter/` and `art-source/`).
