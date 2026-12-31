# DLNA Video Server Public v0.7.1（Apple Silicon）

家庭内LANのテレビに平文の録画TSと動画を配信します。視聴端末を認証しないため、信頼できるLANだけで使用してください。ルーターのポート開放は不要です。共有してよいフォルダーだけを登録してください。

## 導入

1. Mac用ZIPと同名の .sha256 を同じフォルダーに保存し、ターミナルでその場所へ移動します。対象の .sha256 が1つの状態で `shasum -a 256 -c *-macos-arm64.zip.sha256` を実行し、OKを確認してZIPを展開します。
2. [Homebrew](https://brew.sh/ja/) がある場合は `brew install ffmpeg-full molten-vk` を実行します。既存の依存パッケージが更新されることがあります。アプリはインストールや更新を自動実行しません。外部Node.jsは不要です。
3. 外付けディスクやNASを接続してから Start.command を開きます。未確認の開発元・未公証を理由にブロックされた場合は、下の「起動時にmacOSの警告が出る場合」を確認してください。必要に応じてローカルネットワーク、対象フォルダーへのアクセス、受信接続を許可します。
4. Mac上の http://localhost:19091/ を開き、録画・動画フォルダーを追加し、スキャンします。動画の解析中は再生できない項目があります。テレビのメディアサーバー一覧で「DLNA Video Server Public」を選び、録画番組から開きます。管理画面は同じMacからのみ利用できます。
5. 停止は起動したターミナルで Control+C。再起動前に終了を待ってください。二重起動時は先に起動したサーバーが継続します。

## 起動時にmacOSの警告が出る場合

Developer ID署名・公証は未実施です。信頼できる配布物であることを確認できれば、macOS標準の個別許可を利用でき、通常はソースから再ビルドする必要はありません。

1. 本リポジトリのGitHub Releaseから取得したZIPとSHA-256が一致していることを確認します。
2. 展開した Start.command の起動を一度試みます。
3. 未確認の開発元・未公証を理由に開けない場合は、Appleメニューから「システム設定」→「プライバシーとセキュリティ」を開き、セキュリティ欄に表示される対象を確認して「このまま開く（Open Anyway）」を選びます。
4. 再度警告が表示されたら、配布元を信頼できる場合に限り「開く」を承認します。

破損・マルウェアの警告が出る場合は起動せず、GitHubの配布元から再取得して確認してください。管理対象Macでは個別許可が利用できない場合があります。システム全体の保護設定を無効化する必要はありません。[Appleの公式案内](https://support.apple.com/ja-jp/102445)

## 別のFFmpegを使う場合

データの場所は `~/Library/Application Support/DLNA Video Server Public` です。Finderの「移動 → フォルダへ移動」で開けます。初回は必要に応じて作成してください。
この中の ffmpeg-dir.txt に、信頼できる arm64 の ffmpeg と ffprobe があるフォルダーの絶対パスを引用符なしの1行で保存します。空白を含められます。ファイルを外すと標準のHomebrew ffmpeg-full、通常版、/usr/local/bin の順に検出します。
同じビルドの7.1.2以上で、libx264、AAC、mpeg2video、HEVC、colorspaceなどが必要です。nonfree構成は受け付けません。推奨は9.1 full相当です。外部ツールの更新後はサーバーを再起動してください。

HLGからSDRへの変換はVideoToolbox、libx265、libplacebo、VulkanとMoltenVKを用いる起動時の階調検査に合格した場合に有効です。失敗時も通常のSDRと録画TSを利用できます。HDRは実時間で処理できない場合があります。PQ、Intel Macは対象外です。検証環境はM1 ProとmacOS 27.3.1です。外部ツールが要求するOSも確認してください。別のMacや旧OSでの動作は未確認です。

## 更新と復旧

停止してから上記データフォルダー全体を別の安全な場所にコピーし、旧版の展開フォルダーと外部ツールの版を保管します。動画本体は別途保全してください。新しいZIPを別の場所に展開して起動すると同じ設定、UDN、索引、ログを使います。異なるエディションのデータは移行しません。
復旧は停止後、更新後のデータを退避し、バックアップを元の場所へ戻して旧版を起動します。外部ツールも変更した場合は以前の構成へ戻します。ログや設定には個人情報が含まれ得るため公開しないでください。

## ライセンス

本体はMITです。LICENSEとNOTICE、Node.js 24.24.0の licenses/NODE-LICENSE、実行依存7件の third-party/ 内の原文と manifest.json を参照してください。
[FFmpegとffprobe](https://ffmpeg.org/legal.html)は構成によりLGPLまたはGPLです。[ffmpeg-full](https://formulae.brew.sh/formula/ffmpeg-full) はGPL-3.0以降で、[x264](https://formulae.brew.sh/formula/x264)、[libplacebo](https://formulae.brew.sh/formula/libplacebo)（LGPL-2.1以降）等を使用します。[MoltenVK](https://formulae.brew.sh/formula/molten-vk) はApache-2.0です。これらは同梱しません。個別に再配布する際は各配布元の条件を確認してください。
