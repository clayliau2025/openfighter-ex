# 招式微調 / Move overrides

想調整某一招的傷害或速度，又不想改角色原本的檔案，就在內容包放一個 `move-overrides.json`。
它會在載入時疊在原本的招式上，刪掉檔案就恢復原狀。也可以調整**別的內容包**裡的角色。

*Put `move-overrides.json` in a pack to adjust moves without editing the fighter. It can also adjust fighters from other packs. Delete the file to go back.*

`packs/<內容包>/move-overrides.json`：

```json
{
  "schemaVersion": 1,
  "fighters": {
    "nova": {
      "note": "重拳加重一點",
      "moves": {
        "5HP": { "damage": 61 },
        "M8": { "startup": 12, "blockAdv": -6 }
      }
    }
  }
}
```

- **只寫要改的欄位**，其他維持原樣。內容包要列在 `game.config.json` 的 `activePacks` 才有作用。
- 欄位名稱和 `fighter.json` 的 `moves` 相同，例如 `damage`、`startup`、`active`、`recovery`、`blockAdv`、`hitstun`、`reach`、`throwStyle`。完整清單在 [moveOverrides.ts](../src/features/move-overrides/moveOverrides.ts)。
- 改了傷害或時間，每一下的傷害、命中時間和取消時機會自動跟著調整。
- 改傷害或時間時，輕、中、重三種版本（`variants`）的差別會被清掉。想保留，請把 `variants` 一起寫進去。
- 特效、飛行道具的樣子（`projectileDsl`）和 EX 版本（`exOverride`）仍然寫在 `fighter.json`。
- 兩個內容包改到同一欄位時，`activePacks` 中排在後面的生效。

寫完執行 `npm run validate:all`。拼錯的欄位、不存在的角色或招式、太強的數值都會列出來。遊戲遇到寫錯的欄位會略過，其他照常生效。
