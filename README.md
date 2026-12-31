# DLNA Video Server

**PCに保存した録画や動画を、テレビの大画面で。**

Windows PCやApple SiliconのMacを家庭内LANのメディアサーバーにして、手元の動画をテレビから選んで再生できる無料のDLNAサーバーです。REGZAテレビ・レコーダーとの互換性を重視しており、必要に応じて再生できる形式へサーバー側で変換します。VLCでも元の動画をそのまま視聴できます（対応する形式の場合）。

## 主な特徴

- **いつものテレビで視聴**：保存した録画TSやMP4、MKV、AVI、WMV／ASFなどをテレビの「録画番組」から参照。複数の保存先やサブフォルダーも登録できます。
- **事前変換は不要**：対応するREGZA受信機と動画については、再生時に互換性を重視した変換（JIT）を実行。VLCには元ファイルの直接配信（Direct Play）を優先します。
- **録画の再生を便利に**：通常の非保護放送TSではPCR索引によるシークに対応。条件により番組情報やシーンジャンプ、複数音声を利用できます。
- **フォルダーを自動更新**：新規導入では30分ごとに差分スキャン。手動でもすぐスキャンを開始でき、管理画面で解析状況を確認できます。
- **Windows・Mac対応**：配布ZIPにNode.jsを同梱。別途FFmpegとffprobeを用意するだけで、開発環境のインストールは不要です。

## ダウンロード

最新正式版 **v0.7.1** / [リリースノート・全配布ファイル](https://github.com/saburahu/dlna-video-server/releases/tag/v0.7.1)

| 対応環境 | 配布ZIP | SHA-256 |
| --- | --- | --- |
| Windows 10／11 x64 | [Windows版をダウンロード](https://github.com/saburahu/dlna-video-server/releases/download/v0.7.1/DLNA-Video-Server-Public-0.7.1-94594ce-windows-x64.zip) | [チェックサム](https://github.com/saburahu/dlna-video-server/releases/download/v0.7.1/DLNA-Video-Server-Public-0.7.1-94594ce-windows-x64.zip.sha256) |
| Mac（Apple Silicon／arm64） | [Mac版をダウンロード](https://github.com/saburahu/dlna-video-server/releases/download/v0.7.1/DLNA-Video-Server-Public-0.7.1-94594ce-macos-arm64.zip) | [チェックサム](https://github.com/saburahu/dlna-video-server/releases/download/v0.7.1/DLNA-Video-Server-Public-0.7.1-94594ce-macos-arm64.zip.sha256) |

GitHubの `Source code (zip)` ではなく、利用するOSの配布ZIPを選んでください。v0.7.1の配布ZIPに残る「候補版」「開発候補」などの表記は古い文書の記述で、両OSの配布物は正式版です。

**安全のため、共有してよい録画・動画だけを登録してください。** 信頼できる家庭内LAN専用です。外部へのポート開放はしないでください（メディア閲覧の利用者別認証・TLSはありません）。

## 使い始める

### Windows x64

1. 配布ZIPのSHA-256を確認して、書き込み可能なローカルフォルダーに**すべて展開**します。ZIP内から直接実行しないでください。
2. [FFmpeg導入ガイド](docs/FFMPEG.md)に従い、`ffmpeg.exe` と `ffprobe.exe` があるbinフォルダーを用意します。v0.7.1の検証構成はGyan 8.1.2 fullです。
3. `Setup.cmd` を開き、FFmpegのbinなどを指定します。録画フォルダーは後から管理画面で登録できます。[入力項目の説明](docs/SETUP.md)
4. Setupが起動したら、同じPCで管理画面（既定は `http://localhost:19090`）を開き、録画・動画フォルダーを登録します。起動済みの場合、`Start.cmd` を重ねて実行する必要はありません。Windows FirewallはPrivateネットワークのみ許可してください。

### Apple Silicon Mac

1. ZIPとチェックサムを同じフォルダーに置いて照合し、展開します。
2. FFmpegとffprobeを用意します。Homebrewを使用する場合は `brew install ffmpeg-full molten-vk` で導入できます（既存の依存パッケージが更新されることがあります）。
3. 外付けディスクやNASを接続し、`Start.command` を開きます。同じMacで管理画面（`http://localhost:19091/`）を開き、録画・動画フォルダーを追加してスキャンします。
4. 停止するには起動したターミナルで Control+C を押します。

Developer ID署名・公証は未実施です。GitHubの本リポジトリから入手し、SHA-256が一致していることを確認したうえで、未確認の開発元を理由に起動できない場合は、まず一度起動を試み、「システム設定」→「プライバシーとセキュリティ」→「このまま開く（Open Anyway）」で対象のみを許可できます。再度表示される確認は、信頼できる場合に限り承認してください。ソースから再ビルドする必要はありません。

破損・マルウェアの警告が出る場合は起動せず、配布元から再取得・確認してください。管理対象Macでは管理者のポリシーにより例外を設定できない場合があります。システム全体の保護設定は変更不要です。[Appleの公式案内](https://support.apple.com/ja-jp/102445)・[Mac版の導入・更新・復旧](packaging/mac/README.md)。

Intel Macには対応していません。M1 Pro・macOS 27.3.1で検証しており、別のMacや旧OS、外部ツールの要件は未確認です。

### テレビやVLCで見る

同じLANに接続し、テレビやレコーダーのネットワークメディアサーバー一覧、またはVLCのUPnP一覧からサーバー名を選びます。「録画番組」→「すべて」または「フォルダ別」から見たい動画を選択してください。解析中は再生準備が整っていない場合があります。

管理画面・管理APIはサーバー自身のlocalhostからのみアクセス可能です。別のPC・テレビでのDLNA視聴とは区別してください。

## 対応環境と制限

- 対応する動画形式・再生方式の詳細は[互換性一覧](docs/COMPATIBILITY.md)を参照してください。拡張子だけで再生可否は決まりません。受信機の実装や入力のコーデック・構成によって変わります。
- 一部のREGZAテレビ・レコーダーで再生・音声切替・Seekの実績がありますが、全製品・全ファイルの動作を保証するものではありません。他メーカー製品での動作は未確認です。
- 同時JIT変換は最大2本。高負荷時は供給不足で映像が途切れる場合があります。
- HDRは対応するGPU・ドライバーと起動時の検査が必要です。Macは合格時にHLG→SDR変換が有効になります。MacでのPQ変換は対象外です。[WindowsのHDR導入ガイド](packaging/HDR-INSTALL.md)・[MacのHDR条件](packaging/mac/README.md#別のffmpegを使う場合)
- 一部形式の音声終端エラー、REGZAレコーダーでの再生系復帰不能事象、59.94pでの映像飛びなどは[既知の問題](docs/KNOWN-ISSUES.md)を確認してください。同じ動画で機器が正常に復帰しない場合は再試行を繰り返さないでください。
- Windowsでの導入試験はWindows 11で実施し、Windows 10のクリーンVM試験は未実施です。今回の両OS最終照合にテレビ実機での再試験、長編動画の自然終了、NAS切断からの復帰は含まれていません。

本ソフトは独立したオープンソースプロジェクトで、REGZAのメーカーによる公式製品・公式ソフトウェアではありません。サーバー自体に録画・チューナー制御機能はありません。適法に利用できる平文のメディアを扱い、DRM・DTCP-IP・放送の暗号化を解除する機能は提供しません。

## 困ったとき

| 症状 | 最初に見るページ |
| --- | --- |
| テレビにサーバー／番組が見えない | [接続・一覧](docs/TROUBLESHOOTING.md#サーバーが見つからない) |
| 再生できない・黒画面・無音・AVIが崩れる | [再生](docs/TROUBLESHOOTING.md#選択すると再生できませんになる) |
| 開始が遅い・タイムバーなし・Seek不可 | [PCR索引とSeek](docs/TROUBLESHOOTING.md#pcr索引とseek) |
| FFmpegが認識されない（Windows） | [FFmpegの確認](docs/FFMPEG.md#認識されないとき) |
| 更新・移行・削除をしたい | [Windows版のバックアップと更新](docs/UPDATE.md) · [Mac版のバックアップと更新](packaging/mac/README.md#更新と復旧) |
| 不具合を報告したい | [ログの採り方](docs/LOGS.md) → [Issues](https://github.com/saburahu/dlna-video-server/issues/new/choose) |

Windowsでサーバーが見えない場合は `Diagnose.cmd` を実行すると、現在のネットワーク・実行パス・受信規則を読み取り診断します（設定変更なし）。[ファイアウォール診断](docs/FIREWALL.md)

## さらに詳しく

- [変更履歴](CHANGELOG.md)・[v0.7.1の変更内容](packaging/release-notes/0.7.1.md)・[v0.7.0の変更内容と制限](packaging/release-notes/0.7.0.md)
- [メディアスキャン](docs/MEDIA-SCAN.md)（TSのPCR索引はバックグラウンドで準備。既存の保存済みスキャン間隔は保持されます）・[端末探索の復旧](docs/CLIENT-DISCOVERY.md)
- [放送メタデータ・番組時間軸・シーンジャンプ](packaging/release-notes/0.4.4.md)・[限定2音声の条件](docs/MULTI-AUDIO.md)
- [SD WMV3／WMA Proの対応条件](WMA_PRO_AUTOMATIC_INPUT.md)・[MKV／1080p MP4の受信機別CFR](REGZA_CONTAINER_CFR.md)・[撮影動画・HDR等の検証記録](packaging/release-notes/0.6.0-rc.7.md)
- [旧名称版からの更新・互換性](docs/BRANDING.md)・[セキュリティ](docs/SECURITY.md)
- [開発・ビルド手順](docs/DEVELOPMENT.md)

本体は[MIT License](LICENSE)、Copyright (c) 2026 saburahu。[第三者ライセンス](third-party/README.md)を参照してください。
