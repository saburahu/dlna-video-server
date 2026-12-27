# v0.7.0

- 動画一覧の優先解析、P3 SDR MOVの表示、59.94pの再生開始と映像の連続性を改善。[変更内容と更新手順](packaging/release-notes/0.7.0.md)

# v0.6.5

- 放送録画の一部が一覧に表示されない問題を修正。[変更内容と更新手順](packaging/release-notes/0.6.5.md)

# v0.6.4

- 旧全編PCR索引のディスク保存を廃止し、録画一覧の解析画面を整理。[変更内容と更新手順](packaging/release-notes/0.6.4.md)

# v0.6.3

- 録画一覧の高速化・シーク・連続再生の改善。[正式版の変更内容と既知の制限](packaging/release-notes/0.6.3.md)

# v0.6.3-rc.4

- 録画一覧の並び替えに対応し、放送情報が遅れて届く録画TSの未公開問題を改善。[変更内容と既知の制限](packaging/release-notes/0.6.3-rc.4.md)

# v0.6.3-rc.3

- 受信機情報の期限切れに伴う一覧の再生URL消失を修正。[変更内容と既知の制限](packaging/release-notes/0.6.3-rc.3.md)

# v0.6.2

## v0.6.1からの主な変更

- HDRのVulkan直接復号とAMF高速化は維持しました。色変換・符号化に同じFFmpegを使い、起動時にVulkan能力を確認できた場合は、HDRの互換処理も1プロセスで実行します。中間映像の転送と原本音声の再オープンを省き、処理負荷を削減します。分離FFmpegを使う単独起動と明示比較では旧経路を利用できます。
- AVC Main Level 4の対象出力を12.0Mbpsで多重化します。映像の符号化設定は維持し、同一の映像・音声データを用いた比較で、従来の12.5Mbpsで発生したトランスポートバッファ超過を解消しました。
- 入力タイムスタンプの精度を考慮して、規則的なフレーム間隔を可変と扱う誤判定や、PTS保持時の過剰なフレーム間引きを減らしました。根拠が揃うMP4の単一等速編集では、編集が指定した提示範囲と最終画像を保持します。
- 複数の入力音声から1本を出力する配信契約で、音声本数だけを理由に高フレームレートを制限しなくなりました。音声を省略できるAVC契約では、音声なしの入力をMP4系以外にも広げました。
- TimeSeekは準備時の入力時計と処理計画を再利用し、重複処理を削減しました。
- 明示選択した対象SDR GPU経路で初期化に失敗したときは、HTTP本文を送る前に限り、同じ出力契約でCPU処理へ一度復旧できます。SDRの既定はCPU復号・縮小とlibx264です。
- 映像経路の選択を共通化し、通常配信から使われなくなった旧24pの入力判定を回帰試験に移しました。受信機の出力契約、MOVの表示領域検査、放送録画とDBR向けMPEG-2の処理は維持しました。

## 動作環境と導入

- Windows 10／11 x64。公開ZIPにはNode.jsが含まれます。FFmpeg／FFprobeは8.1.2 full buildを別途用意し、Setup.cmdでbinフォルダを指定してください。
- ZIPを専用フォルダに展開してSetup.cmdを実行します。起動はStart.cmd、停止はStop.cmdです。
- 更新時は旧版を停止し、Backup.cmdでデータを退避してから、新版を別フォルダに展開し、既存のデータフォルダを指定します。復旧に備えて旧版とバックアップを保管してください。

## 既知の制限

- 一部の59.94p AVCで映像が飛ぶ現象と、ZP2での再生末尾エラーは未解決です。PCでの受信完了や独立復号と、受信機での表示・終了動作は別に確認しています。
- 実験用NVENCは一部の実写素材で映像の乱れを確認しているため、明示選択に留めています。AVCHDのフィールド単位59.94pも明示選択です。
- Vulkan Video／AMF高速化の対象外では、CPU復号とVulkan色変換が4K高fpsの実時間供給に届かないことがあります。MP4の複数edit・非等速editなどでは従来の終端処理を維持します。

# v0.6.1

## v0.6.0からの主な変更

- HDR→SDR変換は、起動時に確認した機能に応じて、Vulkan Videoからlibplaceboへ直接渡す1プロセス経路、またはAMFによるHEVC復号・P010先行縮小を選択します。既存の対象素材では1080p59.94出力とlibx264を維持します。従来経路も互換用に利用できます。
- HDRの入力色監査では、分割・混在したFFmpeg診断ログと、確認できた色信号の異常を区別します。AVC出力がBT.709 Limitedであることは、配信TS内のSPSから確認します。
- 明示的なBT.709 SDRの10bit 4:2:0と、対象のFull Range高fps入力に対応しました。Full RangeはLimitedに変換し、条件を満たす場合は59.94pで出力します。
- 単一映像トラックのMOV／MP4でTimeSeek準備時の重複プローブを削減しました。映像・音声の時刻とSeekの契約を引き継ぎます。
- MPEG Program Streamは実体コンテナに基づいて判定します。HDRの診断にはホストの準備状態を表示します。

## 動作環境と導入

- Windows 10／11 x64。配布ZIPにはNode.jsが含まれます。Public版ではFFmpegとffprobeの8.1.2 full buildを別途用意し、Setupでbinフォルダを指定してください。
- HDR変換には対応するGPUドライバーとVulkanが必要です。HDRの高速化経路は起動時の実行能力で選択します。
- ZIPをすべて展開してから `Setup.cmd` を実行してください。既存環境から更新する際は、設定・データをバックアップし、サーバーを停止してから、同じ版の配布手順に従って更新してください。詳しくは [初回導入](https://github.com/saburahu/dlna-video-server/blob/v0.6.1/docs/SETUP.md)、[更新と復旧](https://github.com/saburahu/dlna-video-server/blob/v0.6.1/docs/UPDATE.md)、[HDR環境](https://github.com/saburahu/dlna-video-server/blob/v0.6.1/packaging/HDR-INSTALL.md) を参照してください。

## 確認範囲と既知の制限

- 代表的な4K HLG撮影素材の約15分の全編を、Vulkan直接経路とAMF経路の両方で59.94p出力し、テレビで完走を確認しました。受信機や素材の組み合わせによって挙動は異なります。
- HDR性能は入力、GPUドライバー、ホスト、並行負荷に依存します。従来の2プロセス経路では長尺PQで供給不足が観測されています。
- 高fpsでのまれな途中停止、一部受信機での再生終了後の表示、極短尺動画の表示、高fps出力のDLNAプロファイル規範適合性については、従来の制限を引き継ぎます。前版で一度記録されたPublic版TimeSeekの単発エラーは原因未確定です。
- 全ファイルの再生互換性は確認していません。字幕、音声、時刻情報などの入力条件については [既知の問題](https://github.com/saburahu/dlna-video-server/blob/v0.6.1/docs/KNOWN-ISSUES.md) を参照してください。

Windows用の配布物はAssetsの `DLNA-Video-Server-Public` ZIPです。SHA-256は同梱のチェックサムアセットで照合できます。

# v0.6.1-rc.5

- FFmpegの診断ログが分割・混在した場合に、HDRの入力色の異常と区別します。起動確認と時間制限付きの再確認を行い、真正な色信号違反を引き続き検出します。
- HDR出力がBT.709 Limitedであることを配信するAVCのSPSから確認します。Vulkan直接、AMF、互換経路で既存の映像処理を使用します。
- HDR診断は実出力フレームレートを表示します。
- rc.4までの入力互換性、TimeSeek、既知の受信機制限を引き継ぎます。

# v0.6.1-rc.4

## 変更点

- rc.3のVulkan直接経路とAMFによるHDR高速化を維持します。Vulkan直接経路はLanczosを使用し、AMF経路はP010の先行縮小とbilinearを使用します。
- 明示的なBT.709 SDRの10bit 4:2:0を共通AVC JITで扱います。受信機側で59.94p出力が有効で、対象素材のcadenceを確認できた場合は、Full Range入力もLimitedへ正規化して59.94pで出力します。
- 単一映像トラックのMOV／MP4ではTimeSeek準備に既存のタイムベースを再利用します。提示時刻とプリロールの契約を維持します。
- 旧Mobiusレシピを整理しました。利用中のHDR色変換と互換経路を維持します。

## 既知の制限

- HDRのリアルタイム性能はGPUドライバー、入力素材、ホストと並行負荷に依存します。従来の2プロセス経路では長尺PQで供給不足が観測されています。
- TVでまれに発生する高fpsの途中停止、全編再生後の一部受信機の終了表示、極短尺動画の表示に関する従来の制限を引き継ぎます。高fpsのDLNAプロファイルの規範適合性は未確認です。
- このビルドでは、rc.4の受信機での確認が残っています。

# v0.6.1-rc.3

## HDR処理

- 起動時の機能確認で、HEVC Main 10のVulkan Video復号面をlibplaceboに渡せる場合は、同一FFmpegプロセスでHDR→SDR、libx264、AAC、TS多重化を行います。Lanczos補間と既存の出力条件を維持します。
- Vulkan Video復号が利用できない環境では、検証済みのAMF復号・縮小を既存の適用範囲で使用します。起動診断に選択結果を表示します。
- AMFの適用外や幅3840を超える未検証の入力では、条件に応じて従来の2プロセス経路を使います。色・時刻・音声監査は継続します。
- 既存の59.94p出力と素材ごとの時刻処理を維持します。処理負荷に応じた30pへの切り替えはありません。

## 既知の制限

- HDRの実時間性能はGPUドライバー、入力素材、ホストと並行負荷に依存します。従来の2プロセス経路では長尺PQで供給不足が観測されています。
- 正式公開前に代表受信機での確認が必要です。従来の受信機の終了表示や極短尺動画の表示に関する制限も引き継ぎます。

# v0.6.1-rc.2

## rc.1からの修正

- AMFを使うHDR 59.94p配信で、FFmpegの進捗表示が色情報の診断行に割り込むと再生が止まる問題を修正しました。
- 配信中の進捗表示を抑止し、既知の形式で混入した表示を色情報から取り除きます。色範囲や転送特性の不一致、必要な情報の欠落は引き続き検出します。
- AMF復号・縮小、libplaceboの色変換、libx264、59.94pの出力条件はrc.1から引き継ぎます。

# v0.6.1-rc.1

## 主な変更

- Windowsで起動時にHDR変換能力を確認します。従来のVulkan HEVCハードウェア復号が利用できる環境では、既存の変換を継続します。
- 条件を満たす4K HLG／PQ HEVC Main 10の59.94／60p入力を、AMF復号・P010縮小、libplaceboのbilinear補間、libx264で一貫して処理します。既存の1080p59.94 AVC／AAC出力とTS多重化を維持します。回転付き映像などは適格な既存の変換経路を使います。
- 拡張子と実体が異なる入力でも、実体が対応するMPEG Program Streamと確認できれば、共通AVC JITで扱います。
- HDR変換が使えないホストでは、HDR変換が必要な入力の配信候補をカタログから除外し、診断で理由を確認できます。ドライバーの復旧後は次回起動の能力判定が反映されます。

## 確認範囲と既知の制限

- 対応する内蔵GPUの隔離PC検証で、HLGの59.94p／60p入力とPQの120秒HTTP完送、中間・末尾付近のTimeSeek、独立復号を確認しました。PQ長尺の検証素材は短い映像を繰り返したものです。今回の経路のテレビ受け入れはこれからです。
- 持続速度と起動時間は入力特性や並行負荷に左右されます。Vulkanドライバーと対応FFmpegが必要です。速度不足時の30p自動切り替えやCPU色変換の自動選択はありません。
- WMAの入力許可範囲と旧試験設定の扱いを継続します。従来の[既知の制限](0.6.0.md)も適用されます。

## 導入と更新

- Windows x64用です。新しいディレクトリに展開してSetupを実行します。Public版は対応するFFmpeg 8.1.2 fullのbinを指定します。
- v0.6.0から更新する際は、旧版を停止して設定・データをバックアップし、新版のSetupで引き継ぎます。元に戻すときは新版を停止し、旧版と更新前のバックアップを使います。

# v0.6.0

## 主な変更

- 対象のSDR・HDR 59.94／60p入力を1080p59.94の共通AVC JITで配信します。高fpsの経路ではB画像と先読みを使い、符号化順DTSと表示順PTSを別々に管理します。既存の29.97p選択と録画TSなどの配信経路を引き継ぎます。
- 回転付きMOV、高密度・混在cadence、フルレンジ、音声なしのスマートフォン動画への対応を広げました。対象のHLG変換とAAC-LCメタデータ補完も含みます。
- 10bit 4:2:2 HEVCやIMA ADPCM付きMOVなどの入力を既存の共通出力へ変換します。音声PTSの小さな空きや重複は共通AVC JITで正規化します。同期と再生時間を維持し、固定フレームレートの対象でTimeSeekを改善しました。
- 冷間のcadence取得を再生要求内で時間を限定して再計測します。Windows異常終了後の残存起動ロックとPID再利用に対応し、同時起動の排他を改善しました。

## 検証と既知の制限

rc.8で検証した実装とエンコード設定を採用しました。rc.8の実機確認では、10bit 4:2:2 HEVC、IMA ADPCM付きMOV、音声の空きのあるHLG MP4、44.1kHz AACに重複のあるMP4の代表4素材で再生良好と報告されました。

- 登録ライブラリのPC監査では30,875本中30,861本がメタデータ上の配信候補でした。実HTTPは新規対応素材と処理経路別の代表素材を検証しました。全件の実機再生は未確認です。
- 解析に必要な構造が見つからないMKV 3本と、DVD構造または時刻軸の再構成が必要なVOB 11本は対応対象外です。
- 単発で250msを超える音声時刻の飛びや、解釈できないタイムラインは引き続き拒否します。出力の音声時計と終端の検査は維持します。
- 継続的な高負荷では、再計測してもcadenceを取得できない場合があります。

## 従来からの既知の制限

- 極短尺動画は受信機の再生開始処理の影響で映像が表示されない場合があります。
- 映像のみのAVC_TS_JP_AAC_TはZP2で再生実績があり、規範適合性は未確認です。
- 高密度入力とHDRの実時間処理はホストの処理能力と並行負荷に依存します。
- 59.94pのまれな途中停止の完全解消は未確認です。HDR 60pの単独実時間処理はPCで確認しましたが、CPUなどの並行負荷に対する余裕は小さく、フレームレートによらない突発的な供給不足も既知です。
- 一部受信機では全編再生後に終了エラーが出ます。既存課題として扱い、今回の60p再生の判定から除外しています。
- AVC_TS_JP_AAC_Tの高fps出力への規範適合性は未確認です。製品版TimeSeekはPC検証済みで、代表4素材の実機報告ではTimeSeekの個別結果は未確認です。
- カタログワーカーの回帰試験に、前の候補でも再現する停滞があります。

# v0.6.0-rc.8

- 既存の共通AVC出力を利用できる入力の範囲を広げました。対象には10bit 4:2:2 HEVCやIMA ADPCM付きMOVが含まれます。
- 共通AVC JITは入力PTSを基準に小さな音声の空きや重複を補正し、48kHz AACの連続した出力時計へ変換します。正常な再生、映像との同期、元の再生速度と時間を優先します。
- 音声時計を補正する対象では、固定フレームレートと整合する範囲でTimeSeekを改善しました。
- 冷間のcadence取得がタイムアウトした場合、同じ再生要求内で時間を限定して再計測します。
- 開発・リリース前の入力適格性監査と隔離HTTP検証に使うツールを追加しました。

## 確認範囲と追加の制限

- 登録ライブラリのPC監査では30,875本中30,861本がメタデータ上の配信候補でした。実HTTPは新規対応素材と処理経路別の代表素材を検証しました。全件の実機再生は未確認です。
- 解析に必要な構造が見つからないMKV 3本と、DVD構造または時刻軸の再構成が必要なVOB 11本は対応対象外です。
- 単発で250msを超える音声時刻の飛びや、解釈できないタイムラインは引き続き拒否します。出力の音声時計と終端の検査は維持します。
- 継続的な高負荷では、再計測してもcadenceを取得できない場合があります。

## rc.7から継続する既知の制限

- 極短尺動画は受信機の再生開始処理の影響で映像が表示されない場合があります。
- 映像のみのAVC_TS_JP_AAC_TはZP2で再生実績があり、規範適合性は未確認です。
- 高密度入力とHDRの実時間処理はホストの処理能力と並行負荷に依存します。
- 59.94pのまれな途中停止の完全解消は未確認です。HDR 60pの単独実時間処理はPCで確認しましたが、CPUなどの並行負荷に対する余裕は小さく、フレームレートによらない突発的な供給不足も既知です。
- 一部受信機では全編再生後に終了エラーが出ます。既存課題として扱い、今回の60p再生の判定から除外しています。
- AVC_TS_JP_AAC_Tの高fps出力への規範適合性は未確認です。製品版TimeSeekはPC検証済みで、今回の実機では個別の画面結果は未確認です。
- カタログワーカーの回帰試験に、前の候補でも再現する停滞があります。

# v0.6.0-rc.7

- スマートフォンで撮影されたMOVの対応範囲を広げました。確認できた表示行列に基づいて縦向きと180度回転を補正し、表示縦横比を保ちます。
- 240fps入力や混在cadenceは保存された提示時刻を使って変換します。適格な高fps入力は59.94p、低fpsや対象の混在入力は29.97pの共通AVC出力を用います。
- 対象のSDRフルレンジ映像をLimitedへ変換します。音声トラックのない対象動画は映像のみで配信し、映像時刻でSeekと終端を管理します。
- 混在cadenceのHLGを既存のHLG→SDR変換で扱い、音声プロファイルの記載がない対象素材ではAAC-LCを構成情報から確認します。

## 確認済みの範囲

従来配信不可だった34本をPCで全編・TimeSeek検証しました。ZP2の通常DMPで試した代表7本のうち6本は試聴範囲で問題の報告がなく、音声を加えない映像のみの配信も成立しました。SDR混在cadenceの代表素材は実機で試聴した範囲が対象で、全編完送はPCで確認しています。0.867秒の動画は全26画像を3回完送しましたが、ZP2では映像が表示されませんでした。

## 既知の制限

- 極短尺動画は受信機の再生開始処理の影響で映像が表示されない場合があります。
- 映像のみのAVC_TS_JP_AAC_TはZP2で再生実績があり、規範適合性は未確認です。
- 高密度入力とHDRの実時間処理はホストの処理能力と並行負荷に依存します。
- 59.94pのまれな途中停止の完全解消は未確認です。HDR 60pの単独実時間処理はPCで確認しましたが、CPUなどの並行負荷に対する余裕は小さく、フレームレートによらない突発的な供給不足も既知です。
- 一部受信機では全編再生後に終了エラーが出ます。既存課題として扱い、今回の60p再生の判定から除外しています。
- AVC_TS_JP_AAC_Tの高fps出力への規範適合性は未確認です。製品版TimeSeekはPC検証済みで、今回の実機では個別の画面結果は未確認です。
- カタログワーカーの回帰試験に、前の候補でも再現する停滞があります。

# v0.6.0-rc.6

- 1080p59.94 CFRの共通AVC JITをHigh L4.2・参照2・固定B1・先読み12へ更新し、周期的な映像停止を改善しました。先読みによる画質改善をPCで確認しました。
- 符号化順のDTSと表示順のPTSを個別に監査し、B画像の並べ替え、映像終端、音声同期、TimeSeekを扱います。高fps経路のTS多重化は12.0Mbpsです。
- Windows異常終了後の残存ロックはPID・開始時刻・実行元を照合します。同時起動を排他し、所有者を確認できないときは起動・停止を拒否します。

## 確認済みの範囲

SDR 59.94p、HDR HLG 59.94pと60.000p入力の全編実HTTP、TimeSeek、独立復号をPCで検証しました。代表受信機の通常DMPでは製品版のSDRとHDRの全編再生が良好で、サーバーではアンダーラン0でした。

## 既知の制限

- 59.94pのまれな途中停止の完全解消は未確認です。HDR 60pの単独実時間処理はPCで確認しましたが、CPUなどの並行負荷に対する余裕は小さく、フレームレートによらない突発的な供給不足も既知です。
- 一部受信機では全編再生後に終了エラーが出ます。既存課題として扱い、今回の60p再生の判定から除外しています。
- AVC_TS_JP_AAC_Tの高fps出力への規範適合性は未確認です。製品版TimeSeekはPC検証済みで、今回の実機では個別の画面結果は未確認です。
- カタログワーカーの回帰試験に、前の候補でも再現する停滞があります。

# v0.6.0-rc.5

- Select the common AVC output cadence from eligible input PTS by default. Use 1080p59.94 for eligible high-rate HDR and SDR, and keep the established 29.97p output for ordinary 30p sources.
- Retain the existing Clients setting as an override and preserve source/receiver binding across Browse, HEAD, GET and TimeSeek.

# v0.6.0-rc.4

- Route verified AVCHD camera transport streams through the existing AVC/AAC JIT. Preserve registered IDs and use the same source and receiver binding across Browse, HEAD, GET and TimeSeek.

# v0.6.0-rc.3

- Use one validated FFmpeg 8.1.2 full runtime for HDR and native encoding; ignore stale separate HDR paths.
- Expose startup HDR readiness and actionable errors in the existing browser dashboard. Preserve colour recipe, timestamps and existing playback contracts.

## 0.6.0-rc.2（実機受け入れ用RC）

- 共通1080p59.94出力と通常クライアント管理UIの受信機出力設定を統合。既定は従来契約。
- HDR v2-A、SDR、MPEG-2、録画TS、Direct Playを維持。JPの詳細規範適合性は未確認。
- Private/Publicのクリーン配布ZIPから実機受け入れを行う候補。正式公開なし。

# 0.6.0-rc.1 — local release candidate

Not a formal release; no automatic deployment.

Since v0.5.0: common camera InputFacts, MOV recognition, safe camera/recording TS classification, SDR rotation/fit/pad, improved single CFR sampling, HLG-compatible HDR v2-A live two-worker JIT, proven AAC alternate selection for APAC, and high-fps HDR 29.97p compatibility conversion. Existing recording, MPEG-2 and independent dual-audio paths remain protected. 4K copy and 60p experiments are not normal playback promises.

See HDR-INSTALL.md for external colour-worker installation, GPU requirements, tested scope, known limits and rollback. HDR colour quality and eight HDR playback cases were accepted by the user; two long high-fps TV natural EOFs remain unconfirmed. Repeated rapid DBR skips may freeze playback; stop and reopen the programme.

# 変更履歴

## 0.5.0（2026-11-07）

- MPEG-2 JITの入力判定・色正規化、24／32kHz音声、短い音声終端、bounded-VFRを改善。
- 局所復号PTSで確認した約59.94pの時間情報を上下フィールドへ保持する方式を既定有効化。明示disabledは従来方式を維持。
- 動画解析の優先処理と進捗表示、共通AVC cadence、AVI開始境界、MP4 AAC開始時計、対応するMKV二音声を改善。
- DBRで連続スキップ後に停止する場合の回避方法を既知制限として記載。

## 0.4.5（2026-11-01）

起動時のメタデータ照会を最大8件へ制限して並列化し、同一照会内の重複statを削減。PCRキャッシュ管理表の起動時照合を一括コミットへ変更します。既定ONの番組時間軸と解析証拠補完の設定判定を整合させました。既存のソース版・SHA検証、キャッシュ形式、旧URLと再生経路は維持。測定条件と制約は[起動性能の検証記録](docs/CACHE-STARTUP-045.md)を参照。Windowsの一時的なEPERM/EBUSYに限定したatomic置換再試行を追加し、ソース版・保存先の再検証、旧キャッシュ保持と後始末を維持。正式配布物は検証済みRC1と実行ファイルの同等性を照合しています。

## 0.4.4（2026-10-31）

EIT／SDT／NIT／TOT/PCRメタデータの自動取得とJST表示を追加。適格な単一完全番組には番組開始NPT=0の時間軸を既定適用し、素材ごとの前余白を内部で計算。既存の一覧構成は1録画1項目のまま、旧ID／URLは録画全体として保持します。X9900Rのシーン表示・ジャンプ・通常Seekと、DBR-T1010の通常再生・一覧情報はユーザー確認済み。全機種・実機全編EOFは未保証。境界復号警告、既存起動性能とv0.4.3の既知制限を維持します。詳細はpackaging/release-notes/0.4.4.md。

## 0.4.3

DBR向け技術条件付き色正規化を通常一覧のMPEG-2 JITへ統合し、AVI/WMV互換性、受信機の役割/endpoint判定、メタデータ補完、継続監査/後処理を改善。隔離試験UI/APIは撤去。特殊色MP4の実機再生・切替・Seekと代表全編のPC配信を確認しました。DBRのWMV Seek復帰、AVI開始直後Seek、WMA終端、Vorbis副音声等は未解決です。詳細と保証しない範囲はpackaging/release-notes/0.4.3.md。

## 0.4.2

1000件を超えるBrowseに仮想範囲フォルダーを追加。既存ObjectID・再生・設定を保持。代表受信機でのユーザー動作確認済み。詳細と検証範囲はRelease Notesを参照。

## 0.4.1

観測互換性プロファイルによるCFR／VFR・AAC 2音声の自動選択、適格WMV3 MKV／1080p H.264 MP4のCFR、技術条件付きWMA Pro自動入力、既存例外・安全監査の保護を統合。自然EOFの追加修正は含みません。詳細はpackaging/release-notes/0.4.1.md。

## v0.3.0

- 個体別許可と入力条件を維持した限定2音声JIT、AAC pairの独立時計監査と映像継続を移植。
- 既存TimeSeekの400／416／503区別、限定WMA入力policyを反映。配布既定の許可・入力範囲は拡大しない。
- 対応実績・複数音声・既知問題を整理。WMA自然EOFと一部のREGZAレコーダーと動画の組み合わせでの復帰不能は未解決。
- 極末尾Seekの新しい索引・事前判定は未採用。バージョン・ZIP・Releaseは最終確認待ち。


## dlna-v0.2.3（製品バージョン0.2.3）

- 製品名・リポジトリ名をDLNA Video Serverへ変更。過去のReleaseとタグは維持します。
- 動画フォルダー未登録でSetupを完了し、Web設定から追加できます。
- Diagnose.cmd／Setup完了時に読み取り専用Windowsファイアウォール診断と日本語案内を追加。規則の自動変更はありません。
- REGZA受信機での既存の動作実績と、新Public ZIPそのものの実機未検証を区別します。


## v0.2.3

- 一時的な端末探索失敗後に5→15→30→60秒のバックオフで自動再探索。成功時の5分キャッシュとは分離しました。
- SSDP無応答でも保持した既知URLから現在のDescription/UDN/ConnectionManager/Sink/fingerprintを再検証。古いcapabilityだけでは許可しません。
- Browseはネットワーク探索を待たず、重複要求の統合と探索の直列化を維持します。
- SSDP/Description/ConnectionManager/identity不一致/再試行待機を診断ログで区別します。
- 統合スキャン、JITの変換条件、2本同時JIT、TimeSeek、VLC Direct Play、個体別設定は維持。runtimeの変更はありません。

対応するREGZA受信機での再生実績があります。探索失敗後の自動復旧は模擬テストでの検証であり、実機での障害再現試験ではありません。v0.2.3 Public ZIPそのもののテレビ実機確認は未実施です。

復旧時間には通信・キュー待ちが加わります。テレビが保持した一覧は復旧後に再取得が必要な場合があります。保存済みスキャン間隔・UDN・catalog・PCR・個体設定は保持します。


## v0.2.2

- 起動・手動・定期・保存先変更時の全メディアスキャンを統一。
- 管理画面に総数/内訳・探索・codec解析待ち/処理中/失敗を表示。
- 新規導入の自動間隔は30分。既存の保存済み間隔は変更しません。
- 未変更ファイルの再解析を抑制し、アクセス不能な保存先の登録を保護。
- Node同梱・FFmpeg別配置・localhost管理制限を維持。再生方式/runtimeは変更しません。

## v0.2.1

- Setup.cmdが失敗時にも終了コード0を返す問題を修正。PowerShell直後の終了コードを保持し、pause後に呼出元へ返します。成功は0、失敗は非0です。
- セットアップで選択した自動起動登録の失敗も検出します。対話・Setup後の起動・既存データの引き継ぎは維持します。
- DLNA再生、JIT、Seek、PCR索引、クライアント判定の変更はありません。Node.js 24.22.0同梱、FFmpeg／ffprobe別配置（確認版8.1.2）の構成も維持します。
- 実CMDの成功／失敗、日本語・空白パス、合成素材での配布版・更新検証を実施。実機全機種の再検証ではありません。クリーンWindows VM、Firewall対話、NAS、自動ログオン登録の実操作は未検証です。

更新時は旧版の再生を終え、Stop.cmd→Backup.cmd→新版を別フォルダへ展開→Setupで同じdataと外部FFmpeg binを指定します。UDN・catalog・PCR索引を初期化する必要はありません。同じdataの旧新版を同時起動しないでください。[詳細手順](docs/UPDATE.md)

Start／Stop／Backup等の他CMD終了コードは今回の修正対象外です。表示された結果も確認してください。

## v0.2.0

最初の一般公開版。通常TS、AVC／独立PCR MPEG-2 JIT、VLC Direct Play、2本同時JIT、PCR索引管理、Windowsポータブル版を提供。その後、Web導入ガイドとIssueテンプレートを改善しました。
