# 打擊手感 / Hit feel

打中的那一瞬間，遊戲會讓雙方短暫停住、震動畫面、噴出火花。沒有特別設定時，這些依攻擊的輕重決定。
想讓某一招有自己的感覺，在那一招加上 `feel`。寫在 `fighter.json`，或寫在 [`move-overrides.json`](MOVE_OVERRIDES.md) 都可以。

*Add `feel` to a move to give it its own pause, shake and sparks. Everything is optional; what you leave out follows the strength of the hit.*

```json
"moves": {
  "M7": { "feel": { "hitstop": 13, "shake": 6, "shakeDir": "y", "sparkAngle": 75, "sparkScale": 1.15 } }
}
```

![往前、往上、往下的火花](images/hit-feel.png)

| 欄位 | 範圍 | 作用 |
| :-- | :-- | :-- |
| `hitstop` | 1～20 | 命中時停住幾 tick（48 tick = 1 秒）。被防住時少 2 |
| `shake` | 0～10 | 畫面震動幅度，0 是不震 |
| `shakeDir` | `x`、`y`、`both` | 震動方向。直拳、衝撞用 `x`，升龍、下砸用 `y` |
| `sparkAngle` | -180～180 | 火花噴的方向：0 往前、90 往上、-90 往下 |
| `sparkScale` | 0.4～2 | 火花大小 |
| `pushback` | `smooth`、`snap` | `snap` 會先猛然彈開再煞住，距離不變 |

## 怎麼調

- **不用怕影響平衡**：近身攻擊時雙方一起停，加長 `hitstop` 不會改變誰先能動。飛行道具只有被打的人會停，加長會讓攻擊方占便宜，請少量調整。
- 沒設定時：輕 6、中 8、重與必殺 11、EX 12、超必殺最後一下 14。
- 多段招式中間的每一下固定很短，`hitstop` 只作用在最後一下。
- 角色要有對比。範例：Nova 的重拳是 9，俐落；Titan 是 14，沉重。全部都調高，就沒有一招特別重。

## 反擊

打斷對手的攻擊（反擊），或打中對手的空檔（懲罰反擊），會停得更久。攻擊越重，差距越大：

| 攻擊 | 一般 | 反擊 | 懲罰反擊 |
| :-- | :-- | :-- | :-- |
| 輕 | 6 | 7 | 8 |
| 中 | 8 | 11 | 13 |
| 重、必殺 | 11 | 16 | 18 |

鏡頭推動、震動和慢動作也跟著輕重分級。有設定 `hitstop` 的招式，反擊從你設定的數字往上加，最多到 18；設定超過 18 時維持你的數字。
