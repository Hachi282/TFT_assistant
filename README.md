# 戰棋攻略（實驗室版）

聯盟戰棋攻略網站，手機和電腦都能開，需要實驗室密碼。

- **推薦**（主功能）：選你手上的散件、已合成的裝備和英雄，排出最適合轉的陣容，並說明哪些裝備能做、給誰、還差什麼；另列出你的散件最適合做的裝備和英雄。
- **陣容**：OP.GG 強勢陣容排行，含前期／中期／成形站位。
- **裝備**：英雄怎麼出裝、某件裝備適合誰。
- **海克斯**：名稱與效果（評分待接 Riot 資料）。

目前推薦只能從 OP.GG 公開的強勢陣容（約 10 套）裡挑；之後改用 Riot 對戰紀錄自己建陣容資料庫，可選陣容會變多。

## 資料怎麼來
- 每天台灣時間早上 6 點多，GitHub Actions 執行 `scripts/build_data.py`，
  從 OP.GG 官方開放給應用程式的資料接口（`https://mcp-api.op.gg/mcp`）抓陣容、出裝統計、海克斯名稱與說明。
  沒有爬 OP.GG 網頁（OP.GG 使用條款禁止）。
- 資料看起來異常（陣容少於 3 套或英雄少於 20 隻）時不更新，網站維持前一天的內容。
- 海克斯評分（平均名次、前四率）還沒有，之後用 Riot 官方資料自己計算。

## 英雄羈絆、定位、解鎖條件
- 來自 League of Legends Wiki 的資料模組（`Module:TFTUnitData/data`、`Module:TFTTraitData/data`，CC BY-SA），由 `scripts/wiki.py` 讀取。
- 用 Riot Data Dragon 的英文名稱對應到官方 ID，再換成繁中名稱。
- Wiki 抓不到時改用 `data/wiki_cache.json`（上次成功的備份，每日排程會自動更新）。
- 解鎖條件的中譯在 `data/unlock_zh.json`，每條都記著翻譯時的 Wiki 原文；原文改了就先顯示英文，直到更新翻譯。

## 密碼鎖
- 資料用 `scripts/seal.py` 加密成 `docs/data.enc.json` 才發布；repo 裡沒有明文資料，也沒有密碼。
- `docs/lock.json` 存的是「被密碼鎖住的解鎖鑰匙」，瀏覽器輸入密碼才能打開。
- 換密碼：`SITE_PASSWORD=新密碼 python scripts/make_lock.py --force`，commit 後網站會自動重新發布。

## 本機預覽
```
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt
.venv/Scripts/python scripts/build_data.py
.venv/Scripts/python scripts/seal.py
python -m http.server 8000 --directory docs   # 打開 http://localhost:8000
```

## 模擬手機測試
`tests/preview.js` 會用 Chrome 模擬手機把整個網站點過一遍（密碼、推薦、陣容、裝備、海克斯、亮暗色），截圖存到 `build/shots`。
```
cd tests && npm install
SITE_PASSWORD=實驗室密碼 node preview.js https://hachi282.github.io/TFT_assistant/
```
密碼只在執行時輸入，不寫進任何檔案（這個 repo 是公開的）。
