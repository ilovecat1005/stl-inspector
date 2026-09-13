# STL 檢視

拖一個 STL 檔進來，直接在瀏覽器看模型，同時告訴你列印前想知道的數字：三軸尺寸、三角面數、表面積、體積、1.75mm 線材大概要幾公尺、PLA 估重多少。

寫這個是因為每次拿到 STL 都要開一套桌面軟體才能回答「這個印起來大概多少料」。現在把檔案丟進網頁就有。

**線上使用：<https://ilovecat1005.github.io/stl-inspector/>**

## 特點

- binary 和 ASCII STL 都吃，自動判斷
- 量測在瀏覽器本地計算：有號體積加總、三角面積累加，數字怎麼來的程式碼裡都看得到
- three.js 直接打包在 repo 裡（`vendor/`）——整個頁面没有任何對外請求，斷網也能用
- 滑鼠左鍵旋轉、滾輪縮放、右鍵或 Shift 拖曳平移

## 量測的準確度

- 封閉網格：體積與重量估計是準的（測試用 10mm 立方體驗證過：體積 1000mm³、面積 600mm²）
- 有破洞的模型：體積只供參考，頁面上有標註
- 線材估計假設 100% 填充、1.75mm、PLA 密度 1.24 g/cm³。實際用量會依填充率、支撐、裙邊而不同，把數字當下限比較合理

## 開發

```bash
git clone https://github.com/ilovecat1005/stl-inspector.git
cd stl-inspector
python3 -m http.server 8080
node test.mjs   # 解析與量測的單元測試（含 10mm 立方體 fixture）
```

## 授權

MIT（three.js 為 MIT 授權，版權見 `vendor/three.module.min.js` 開頭）
