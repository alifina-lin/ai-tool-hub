# 品管巡檢

## 本機執行

```bash
npm ci
```

```bash
npx playwright install chromium
```

```bash
npm run test:unit
```

```bash
npm run test:e2e
```

```bash
npm run test:links
```

```bash
npm run report:weekly
```

結果在 `reports/`。測試會在本機攔截所有外部請求，不會送出 GA4 事件。

## 自動執行

`.github/workflows/quality.yml`：每次 push 與每週一 09:00（台灣時間）。推送到 GitHub 後才會啟動。

## 新增或修改工具時

- 在 `index.html` 的 `BIG` 加上同 id 的圖示，否則 `home-icons` 會失敗。
- 卡片、篩選、下載與站內連結依 `tools.json` 自動納入。
- 新工具的操作流程要另外寫在 `tests/e2e/core-flows.spec.js`。

## 待整合（尚未測試）

- 個資遮罩 v2.0（P1）、3D 導覽文件直轉（P2）、Chatbot 嵌入 Shadow DOM（P5）的新流程。
- 外部工具（確吧、寫翻你、CC寫翻你、反轉故事、3D 導覽、嵌入產生器）只檢查連結，不操作。
- alilin.net 整站。
