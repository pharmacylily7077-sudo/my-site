# Lily iPad コネクト — NSIPS リアルタイム処方監査・投薬・SOAP支援

薬局のレセプトコンピュータが出力する **NSIPS / JAHIS 連携ファイル（Shift-JIS / UTF-8）** をリアルタイムに監視・取得し、iPad Safari やPCブラウザ上で **処方鑑査チェック・ハイリスク薬アラート抽出・ワンタップSOAP薬歴作成** を行うための薬局内ローカルLAN完結型システムです。

## 主な特徴

- **Node.js不要・Windows標準機能だけで動く LAN サーバー (`start-windows-no-node.bat` / `nsips-server.ps1`)**
  - 追加ソフトのインストール不要で、Windows 10/11 標準の PowerShell で NSIPS フォルダを監視し、同一Wi-Fi内の iPad へ配信できます。
  - Node.js 18以上がある環境では `server.js`（SSEプッシュ配信対応）も利用できます。
- **患者情報を外部クラウドへ出さないローカルLAN完結設計**
  - 薬局内の PC と iPad の間だけで通信します。
- **Shift-JIS (CP932) / UTF-8 自動デコード & NSIPS / JAHIS 対応 (`js/nsips-parser.js`)**
  - レセコン出力の Shift-JIS CSV を自動判別して解析します。
- **ハイリスク薬・注意薬の自動バッジ抽出 (`js/clinical-rules.js`)**
  - 自己注射・低血糖注意、抗凝固薬（出血注意）、抗血栓薬、免疫抑制剤/Bio、SGLT2阻害薬（シックデイ注意）、NSAIDs 等を自動判定し、一覧と詳細に表示します。
- **iPad ワンタップ監査 & SOAP自動生成**
  - 薬品カードをタップして1品目ずつ監査チェックし、指導チップをタップするだけで SOAP 下書きが完成します。

---

## 薬局Windows PC ＋ iPad での起動手順（Node.js不要）

1. このリポジトリを薬局PCへダウンロード（GitHub 右上の `Code` → `Download ZIP` → 展開）します。
2. **初回のみ**、展開したフォルダ内の **`setup-windows-lan.bat`** を右クリック →「**管理者として実行**」し、ポート `3000` とファイアウォール許可を登録します。
3. **`start-windows-no-node.bat`** をダブルクリックして起動します（`C:\NSIPS` があれば自動監視します。別フォルダの場合は Web 画面右上の `⚙` から変更可能です）。
4. コンソールに表示される **`iPad LAN URL : http://192.168.x.x:3000`** を、同じWi-Fiにつないだ iPad の Safari で開きます。

## Node.js を使う場合

```bash
NSIPS_DIR="C:\NSIPS" node server.js --port 3000
```

## テストの実行

```bash
npm test
```
