# Lily iPad コネクト — NSIPS リアルタイム処方監査・高速薬歴作成・JAHIS/SSD連携

薬局のレセプトコンピュータが出力する **NSIPS / JAHIS 連携ファイル（Shift-JIS / UTF-8・公式NSIPS Ver.1.04対応）** をリアルタイムに監視・取得し、iPad Safari やPCブラウザ上で **処方鑑査・前回比較・音声入力・手書きメモ・SOAP高速作成・JAHIS出力＆外付けSSD二重保存** を行うための薬局内完結型システムです。

## 主な機能

- **iPad 高速薬歴作成（4つの時短機能）**
  - **🎙 音声入力 ＆ 定型短文バー**: 【S】【O】【A】【P】の記入先を選んで音声入力（Web Speech `ja-JP`／HTTP LAN時はiPadキーボードマイクへ自動案内）、スクリブル追記枠、1タップ定型文チップを搭載。
  - **✏ Apple Pencil 手書きメモ**: Pointer Events 対応（筆圧調整・手のひら誤反応を防ぐ **Pencil専用モード**・3色インク・太さ・消しゴム・戻す・PNG保存）。
  - **⚡ 前回薬歴比較・Do/変更ハイライト**: 同一患者の過去処方と自動比較し、`Do`・`新規`・`変更（規格/用量/日数/用法）`・`中止確認` を表示。前回【P】を1タップで確認反映できます。
  - **📱 iPad最適化UI**: **S/O/A/P 分割カード ↔ 一括テキスト** 切替、血圧/HbA1c/体重/残薬クイック入力、**🚀 送信して次へ ▶**、左一覧の開閉（集中モード）、**ライト／ダーク切替** に対応。
- **ファーミー `C:\SIPS1` 自動認識 ＆ 3,000件超の高速キャッシュ対応**
  - 起動時に `C:\SIPS1` → `C:\NSIPS` → サンプルの順で自動認識し、`DATA` サブフォルダを自動で監視します。
  - 3,000件超の履歴があっても **更新日時の新しい直近分のみ** をキャッシュ付きで高速読み込み（Node.js版：直近200件、PowerShell版：直近120件）。
  - 別PCの共有フォルダ（例：`\\ファーミーPC名\SIPS1`）を選ぶ場合は **`start-pick-folder.bat`** からフォルダダイアログで選択できます。
- **完全オフライン・内蔵ルールによる薬歴自動作成**
  - 外部AIに患者情報を送らず、処方薬とリスク判定から **【A】薬学的評価・算定加算根拠** と **【P】次回確認計画** を即時生成します。
  - **`✨ 前回同様・オート完成`** ボタン1タップで、全品目監査＋安全確認チップ＋算定根拠＋次回計画を含むSOAPが完成します。
- **ファーミーPC 自動コピー ＆ まとめ転記パレット (`pc-paste.html` / `open-pharmypaste.bat`)**
  - iPad で **`🚀 薬歴へ送信・自動出力`** または **`💻 PCへコピー`** を押すと、ファーミーPCのクリップボードへ SOAP が自動同期されるため、ファーミー側で **`Ctrl+V` 1回** で貼り付けできます。
  - PC画面の端に横並び表示できる **`open-pharmypaste.bat`**（`http://localhost:8787/pc-paste.html`）から、未転記リストを **「全文コピー」「S / O / A / P 個別コピー」「患者IDコピー」「⏭ 転記済にして次をコピー」** で連続転記できます（転記済状態は iPad 側とも同期）。
- **JAHIS 調剤結果連携 (`JAHISCZK01`) 自動出力 ＆ 外付けSSD二重保存**
  - LANサーバー（`server.js` / `nsips-server.ps1`）接続時に **`🚀 薬歴へ送信・自動出力`** を押すと、共有出力フォルダ（`OUTBOX\JAHISCZK\DATA`）へ Shift-JIS 連携CSVと SOAP テキストを出力します。
  - **`SSD_DIR`**（または設定画面 `⚙` の「外付けSSD保存先」）を指定すると、月別フォルダ（`YYYY-MM\CZK_*.csv`、`SOAP_*.txt`）および `yakureki-archive.jsonl` へも自動アーカイブします。
- **個人情報保護・匿名化モード（公開URL上では自動ON）**
  - GitHub Pages 等で開いた場合は自動で患者氏名・ID・生年月日・処方医・前回薬歴医師名・生データをマスクし、`localStorage` への端末保存も停止します。
- **Node.js不要・Windows標準 PowerShell サーバー対応**
  - `start-windows-no-node.bat`（初回のみ `setup-windows-lan.bat` を管理者実行）または `start-pick-folder.bat` で Windows 10/11 からすぐ LAN 配信できます。

---

## 薬局Windows PC ＋ iPad での起動手順（Node.js不要）

1. このリポジトリを薬局PCへダウンロード（GitHub 右上の `Code` → `Download ZIP` → **必ず「すべて展開」** し、実患者データ運用時は `C:\lily-ipad` など OneDrive 外へ配置）します。
2. **初回のみ**、`setup-windows-lan.bat` を右クリック →「**管理者として実行**」します（ポート `8787` / `8788` / `3000` を許可）。
3. ファーミーPC上なら **`start-windows-no-node.bat`** をダブルクリック（`C:\SIPS1` を自動認識し、既定ポート `8787` で起動。使用中なら自動で空きポートへ切り替わります）。別PCから共有フォルダを参照する場合は **`start-pick-folder.bat`** から `\\ファーミーPC名\SIPS1` を選択します。
4. コンソールに表示される **`iPad LAN URL : http://192.168.x.x:8787`** を iPad の Safari で開きます（「ホーム画面に追加」推奨）。
5. ファーミーPCでは **`open-pharmypaste.bat`** をダブルクリック（またはブラウザで `http://localhost:8787/pc-paste.html`）して、画面の端に「まとめ転記パレット」を置くと、iPad送信分を `Ctrl+V` で高速転記できます。

## Node.js を使う場合

```bash
NSIPS_DIR="C:\SIPS1" OUTBOX_DIR="C:\SIPS1\OUTBOX" SSD_DIR="E:\YakurekiSSD" node server.js --port 8787
```

## テスト・ビルド

```bash
npm run build
npm test
```
