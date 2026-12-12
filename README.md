# 戰棋攻略（實驗室版）

聯盟戰棋攻略網站：陣容排行、英雄出裝、海克斯清單。手機和電腦都能開，需要實驗室密碼。

## 資料怎麼來
- 每天台灣時間早上 7 點，GitHub Actions 執行 `scripts/build_data.py`，
  從 OP.GG 官方開放給應用程式的資料接口（`https://mcp-api.op.gg/mcp`）抓陣容、出裝統計、海克斯名稱與說明。
  沒有爬 OP.GG 網頁（OP.GG 使用條款禁止）。
- 資料看起來異常（陣容少於 3 套或英雄少於 20 隻）時不更新，網站維持前一天的內容。
- 海克斯評分（平均名次、前四率）還沒有，之後用 Riot 官方資料自己計算。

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
