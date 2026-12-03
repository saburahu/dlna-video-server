HDR runtime: Private bundles one FFmpeg 8.1.2 full; Public selects one external full build. No separate 7.1.1 colour path is needed. See packaging/HDR-INSTALL.md.

> Development candidate: **v0.6.0-rc.8**. Published v0.5.0 remains unchanged. See [HDR installation](packaging/HDR-INSTALL.md) for the unified FFmpeg runtime and GPU requirements.

v0.5.0の正式版です。[59.94p自動選択・更新方法・既知の制限](packaging/release-notes/0.5.0.md)。

v0.4.4：放送メタデータと番組時間軸によるシーンジャンプを統合。X9900R／DBR-T1010の確認範囲・境界制限は[リリースノート](packaging/release-notes/0.4.4.md)を参照。

# DLNA Video Server

> v0.4.4：放送情報・番組時間軸・シーンジャンプを改善。境界復号警告と既存のWMV Seek等の制限があります。

[Private／Public共通 v0.4.4の変更・確認範囲・既知制限](packaging/release-notes/0.4.4.md)。

**v0.5.0**。限定2音声の条件は[複数音声](docs/MULTI-AUDIO.md)、未解決の音声終端・REGZAレコーダーの復帰不能事象は[既知の問題](docs/KNOWN-ISSUES.md)を確認してください。

Windows PC上の録画・動画を家庭内LANへ配信する、**REGZAテレビ・レコーダー向けの互換性を重視したDLNAサーバー**です。VLC向けにはDirect Playも提供します。本ソフトウェアは独立したオープンソースプロジェクトであり、REGZAのメーカーによる公式製品・公式ソフトウェアではありません。**サーバー自体に録画・チューナー制御機能はありません。** 適法に利用できる平文メディアを扱い、DRM・DTCP-IP・放送の暗号化を解除する機能は提供しません。

**[最新版のダウンロード](https://github.com/saburahu/dlna-video-server/releases/latest)** → AssetsのWindows ZIPを選びます。`Source code (zip)` は利用者向け配布版ではありません。

## できること・必要なもの

- TS、MP4、MKV、AVI、WMV／ASFなどを「録画番組 → すべて／フォルダ別」から参照。保存先は複数登録でき、サブフォルダも探索します。
- 対応するREGZAテレビ・レコーダーには必要に応じて互換性を重視したJIT変換を行い、VLCには可能な範囲で元ファイルをそのまま配信します。変換は最大2本同時。対応可否は実際のcodec・機器で変わります。
- 新規導入では全対応メディアを30分ごとに差分更新。手動再スキャンは待ち時間なく開始できます。既存の保存済み間隔は保持します。詳しくは[メディアスキャン](docs/MEDIA-SCAN.md)。TSのPCR索引は空き時間に準備します。
- 配布対象はWindows 10／11 **x64**。今回の導入試験はWindows 11で、Windows 10のクリーンVM試験は未実施です。
- Node.jsは同梱済み。Git・npm・TypeScriptの導入は不要です。**FFmpegとffprobeは別途必要**です。CPUで変換し、NVIDIA GPUは不要です。

## 初回再生まで

1. Windows ZIPをダウンロードし、**すべて展開**します。ZIP内から直接実行しないでください。
2. [FFmpeg導入ガイド](docs/FFMPEG.md)に従い、`ffmpeg.exe` と `ffprobe.exe` のある **binフォルダ**を用意します。PCおよび限定したREGZA受信機で検証した版は8.1.2です。最新版という意味ではありません。
3. `Setup.cmd` を開き、FFmpegのbin等を入力します。録画フォルダは空欄で完了でき、起動後に管理画面「設定」から追加できます。[入力項目ごとの説明](docs/SETUP.md)を参照してください。
4. Setupは最後にサーバーを起動し、管理画面を開きます。**起動済みならStart.cmdを重ねて実行する必要はありません。** Windows FirewallはPrivateネットワークだけ許可します。
5. テレビ等で指定したサーバー名 →「録画番組」→「すべて」または「フォルダ別」→ 動画を選びます。

管理画面は**サーバーPC自身の** `http://localhost:19090`（ポート変更時はその番号）です。**別PCからの管理は現版ではできません。** DLNAで動画を見る機器は別PC・テレビでも構いません。認証付きLAN管理は未実装です。

v0.2.3では端末探索失敗後の自動復旧を改善しました。v0.2.0 ZIPやRelease添付の初期文書より、このWeb版の手順を優先してください。v0.2.2は全メディア再スキャンと状態表示を改善し、新規導入の自動間隔を30分にした版です。保存済み間隔・再生方式・runtimeは維持します。v0.2.1のSetup終了コード修正も含みます。[変更履歴](CHANGELOG.md)

## 動作実績と困ったとき

[対応形式・受信機の制限](docs/COMPATIBILITY.md)を確認してください。一部のREGZAテレビ・レコーダーで再生・音声切替・Seekの実績がありますが、REGZA全製品や全ファイルの動作保証ではありません。REGZA以外のメーカー製品で動作確認済みとは案内していません。PC自動検証と受信機での確認範囲は異なります。

| 症状 | 最初に見るページ |
|---|---|
| テレビにサーバー／番組が見えない | [接続・一覧](docs/TROUBLESHOOTING.md#サーバーが見つからない) |
| 再生できない・黒画面・無音・AVIが崩れる | [再生](docs/TROUBLESHOOTING.md#選択すると再生できませんになる) |
| 開始が遅い・タイムバーなし・Seek不可 | [PCR索引とSeek](docs/TROUBLESHOOTING.md#pcr索引とseek) |
| FFmpegが認識されない | [FFmpegの確認](docs/FFMPEG.md#認識されないとき) |
| 更新・移行・削除をしたい | [バックアップと更新](docs/UPDATE.md) |
| 不具合を報告したい | [ログの採り方](docs/LOGS.md) → [Issues](https://github.com/saburahu/dlna-video-server/issues/new/choose) |

**信頼できる家庭内LAN専用です。インターネットへポートを開放しないでください。** メディア閲覧に利用者別認証やTLSはありません。[セキュリティ](docs/SECURITY.md)

本体は[MIT License](LICENSE)、Copyright (c) 2026 saburahu。[第三者ライセンス](third-party/README.md)。開発する方は[開発・ビルド手順](docs/DEVELOPMENT.md)を参照してください。


v0.2.3の端末探索復旧については[詳しい説明](docs/CLIENT-DISCOVERY.md)を参照してください。既存の設定・UDN・catalog・PCR索引は保持します。

名称変更前からの更新と内部名称の維持については [名称変更・互換性](docs/BRANDING.md) を参照してください。

TVから見えない場合はDiagnose.cmdを実行してください。Windowsの現在のネットワーク・実行パス・受信規則を読み取り診断し、設定変更は行いません。詳細は [ファイアウォール診断](docs/FIREWALL.md) を参照してください。

### v0.4.1候補：WMV3 / WMA Pro入力

適格な受信機互換性profileとSD WMV3 Main / WMA Proの技術条件から、素材登録なしで入力を自動選択します。
再生開始・2音声・SeekのPC検証と、未解決の自然EOF制限は別です。
[対応条件と検証範囲](WMA_PRO_AUTOMATIC_INPUT.md)を確認してください。技術条件付きの対応であり、全WMA Pro・全受信機の保証ではありません。

### v0.4.1候補：MKV／1080p MP4の受信機別CFR

互換性プロファイルと入力の技術条件から通常CFRを自動選択します。VFR系受信機の既存処理は維持します。
[対応条件・安全監査・検証範囲](REGZA_CONTAINER_CFR.md)を確認してください。診断A/B機能は通常版に含めません。

## v0.6.0-rc.8 配布候補

共通AVC JITの入力対応を広げ、音声PTSの小さな空き・重複を正規化します。確認範囲と制限は [rc.8リリースノート](packaging/release-notes/0.6.0-rc.8.md) に記載しています。

## v0.6.0-rc.7 配布候補

スマートフォンMOVの回転、高fps・混在cadence、フルレンジ、音声なし、HLG入力の対応範囲を広げました。実機確認と既知の制限は [rc.7リリースノート](packaging/release-notes/0.6.0-rc.7.md) に記載しています。

変更内容と既知の制限は [変更履歴](CHANGELOG.md) を参照してください。既存の29.97p、VFR、インターレース、MPEG-2、録画TSの配信経路は継続します。