# Lily iPad コネクト — NSIPS リアルタイム処方監査・薬歴自動作成・JAHIS/SSD連携

薬局のレセプトコンピュータが出力する **NSIPS / JAHIS 連携ファイル（Shift-JIS / UTF-8）** をリアルタイムに監視・取得し、iPad Safari やPCブラウザ上で **処方鑑査チェック・加算算定根拠チェック・1タップSOAP自動完成・JAHIS出力＆外付けSSD二重保存** を行うための薬局内完結型システムです。

## 主な機能

- **完全オフライン・内蔵ルールによる薬歴自動作成**
  - 外部AIに患者情報を送らず、処方薬とリスク判定から **【A】薬学的評価・算定加算根拠** と **【P】次回確認計画** を即時生成します。
  - **`✨ 前回同様・オート完成`** ボタン1タップで、全品目監査＋安全確認チップ＋算定根拠＋次回計画を含むSOAPが完成します。
- **JAHIS 調剤結果連携 (`JAHISCZK01`) 自動出力 ＆ 外付けSSD二重保存**
  - LANサーバー（`server.js` / `nsips-server.ps1`）接続時に **`🚀 薬歴へ送信・自動出力`** を押すと、共有出力フォルダ（`OUTBOX\JAHISCZK\DATA`）へ Shift-JIS 連携CSVと SOAP テキストを出力します。
  - **`SSD_DIR`**（または設定画面 `⚙` の「外付けSSD保存先」）を指定すると、月別フォルダ（`YYYY-MM\CZK_*.csv`、`SOAP_*.txt`）および `yakureki-archive.jsonl` へも自動アーカイブします。
  - iPad 単体（USB-C SSD接続）でも、`📥 JAHIS連携CSV`・`📊 完了分まとめCSV保存`・`💾 SSD保存用アーカイブ(.txt)` から「ファイル」アプリ経由でそのままSSDへ保存できます。
- **個人情報保護・匿名化モード（公開URL上では自動ON）**
  - GitHub Pages 等で開いた場合は自動で患者氏名・ID・生年月日・処方医・生データをマスクし、`localStorage` への端末保存も停止します。
- **Node.js不要・Windows標準 PowerShell サーバー対応**
  - `start-windows-no-node.bat`（初回のみ `setup-windows-lan.bat` を管理者実行）で Windows 10/11 からすぐ LAN 配信できます。

---

## 薬局Windows PC ＋ iPad での起動手順（Node.js不要）

1. このリポジトリを薬局PCへダウンロード（GitHub 右上の `Code` → `Download ZIP` → 展開）します。
2. **初回のみ**、`setup-windows-lan.bat` を右クリック →「**管理者として実行**」します。
3. `start-windows-no-node.bat` をダブルクリックして起動します（外付けSSDにも自動保存する場合は、画面右上の `⚙` から「外付けSSD保存先」例 `E:\YakurekiSSD` を設定します）。
4. コンソールに表示される **`iPad LAN URL : http://192.168.x.x:3000`** を iPad の Safari で開きます。

## Node.js を使う場合

```bash
NSIPS_DIR="C:\NSIPS" OUTBOX_DIR="C:\JAHISCZK" SSD_DIR="E:\YakurekiSSD" node server.js --port 3000
```

## テスト・ビルド

```bash
npm run build
npm test
```
