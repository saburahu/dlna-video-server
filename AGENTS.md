# DLNA Video Server 開発指針

- HLG→SDRは CAMERA_HDR_SDR.md を参照。v2-A固定プレビューは実機色評価で良好、通常JITはlibplacebo BT.2446A/perceptualを色専用workerへ接続する。PTS付きNUT/pipe、native音声・エンコード、両worker回収と論理JIT上限1を維持し、ライブJITの実機成功は別途記録する。旧v1は実機の肌色評価により色品質採用保留、比較・再現用に保持。再生/時計検証を色の合格とせず、承認済みv2-Aの色設定を維持し、方式の再選定はしない。追加gammaや素材別色補正で済ませない。入力factsを保持し、既知HLG/DV8-CCID4 base layerだけを変換。clapは全画面・zero offsetの有理数完全一致だけを検証済みno-opとして扱う。96画像/4秒/3秒期限と実行中監査を維持する。PCの色計算・HTTP証拠とテレビ画面の成功は分ける。fps改善はgrid-v2で一区切り、未確認30p/60pは通常広告へ追加しない。


## 入力互換性とリリース前監査

- 互換性改善は対象ライブラリと配信経路全体を監査し、拒否理由、古いキャッシュ、実行時失敗を分類して進める。素材名や受信機の個体に結び付く例外を作らず、入力の特性と正規化の能力を基準にする。
- 音声正規化は視聴の成立、映像と音声の同期、元の再生速度・再生時間、聴感上の品質、元情報の保持の順に優先する。入力PTSの小さな空きや重複は、出力時計を保てる場合に無音補完や重複区間の切り詰めで正規化する。入力の記録と配信拒否は分け、解釈できないタイムラインや出力の不整合は引き続き検出する。
- リリース前は複製したカタログの監査と、処理経路別の通常DMP／実HTTP検証を行う。全編復号や全編時刻解析は製品の起動・配信経路から分離する。手順は [リリース前検証](docs/RELEASE-VERIFICATION-ja.md) を参照する。

## 汎用動画JITの設計原則

汎用動画のコンテナ・コーデック差はサーバー側で吸収し、放送・録画系に沿った少数の共通出力レシピへ正規化する。対象のテレビ・レコーダー全体での安定再生を、機種別の画質やフレームレートの最適化より優先する。以下は今後の設計目標であり、現在の全入力・全受信機での実装や実機確認を示すものではない。

### 映像と時間軸

- 撮影動画は元の表示時間軸と正確な有理数fpsを、受信機で受理できる範囲で最大限維持する。29.97pへの一律統一を新しい設計目標としない。既存の成功済み29.97pレシピは互換性基準として保持し、未検証の元fps出力へ自動的に置き換えない。CAMERA_FPS_PRESERVATION.mdを参照する。
- 50／59.94／60pは時間方向の滑らかさを優先する。真の100／119.88／120／240pでは表示PTSに基づく間引きを許容し、高fpsの共通出力は59.94pを基本目標とする。必要なら720pに下げて時間方向の品質を優先する。通常配信への採用にはDLNA実機検証が必要。50／59.94iはフィールドの時間情報を維持する。
- 適切な画像の複製・間引きは許容する。再生速度、A/V同期、画像順序を維持し、映像内容の不当な欠落を防ぐ。
- 特殊な入力fpsやコンテナも、再生中に得られるPTSによる逐次処理を基本とする。全編の将来の画像構成を知っていることを前提にしない。
- fpsの欠落・不正・矛盾、または復号PTS観測が不十分な場合は入力fpsを不明として保持する。ヘッダーが一致していても、低fpsの積極的な表示PTS証拠を得るまで共通29.97pへ進めない。不明時は利用可能な表示PTSを保持し、固定値で補完しない。PTSに基づく出力側の処理量上限と、入力fpsの分類を区別する。
- 公称fpsと復号した表示PTSの密度を区別する。119.88fpsのヘッダーだけで24p・30p・60pを決めない。高fpsを観測できなかったことは低fpsの証明ではない。局所観測は全編を保証しない。途中で高密度区間が現れた場合は固定の出力契約を保ち、時間方向の損失を診断する。

### 音声

- 入力codecは可能な限り広く受け入れ、復号後のPCMと提示時刻を正しく扱い、48kHz AACなどの共通形式へ変換する。
- 入力が2音声なら可能な限り両方を独立して維持する。codecの組み合わせや映像fpsだけを理由に不要な制限を加えない。
- 入力PTSに根拠がある正規化を許容し、既存の64ms終端監査と出力音声時計の厳密性を維持する。監査値を合わせるためだけのサンプル操作は行わない。

### 互換性判定と解析の範囲

- 映像フレームレートの選択をモデル名に直接結び付けない。個体ID、素材名、ファイルパス、ObjectIDによる例外や、ユーザーが動画ごと・クライアントごとに補正を切り替える仕組みを新設しない。
- 入力特性と受信機能力によって技術的に必要な出力codecや配信経路を分けてよい。局所的な成功例を機種名の許可リストに転用しない。
- 通常の再生方式選択や適格性判定には、全編パケット走査、全編復号、全編のPTS／DTS分布解析を使わない。バックグラウンド実行やキャッシュ経由にも同じ制約を適用する。軽量メタデータ、範囲を限定したprobe、Seek時の局所処理は可。調査・自動テストの全編解析は製品の再生経路から分離する。
- 録画TSの専用処理は別の配信契約として維持する。EIT番組時間軸、シーンリスト、32bit TTSなどに汎用動画の方針を適用しない。DBR向けMPEG-2も独立した出力契約を維持する。

- 通常一覧のAVC／MPEG-2 JITは、未観測の動画へのHEAD／GETで対象1件を優先観測する。両経路は同一ソース版の結果と実行中の処理を共有する。BrowseDirectChildrenやBrowseMetadataから復号は開始しない。優先観測は時間と並列数を制限し、バックグラウンド解析より先に処理する。保存時に元の版を照合し、変更後は再観測する。
- MPEG-2 JITの新規入力は、復号能力、寸法・画素形式・色、ストリーム構成、時刻と音声の安全性で候補を絞る。コンテナや映像codecの組み合わせと公称fpsだけで除外しない。技術条件を満たす候補には観測前から同じMPEG-2契約のURLを広告し、配信前に復号PTSで低fps、または連続したprogressive PTSと範囲付きVFRの証拠を確認する。VFRはlowに読み替えず配信中も範囲を検証し、観測情報が不足する場合や高fpsの新規候補では配信を開始しない。既存のunknown観測の詳細化は該当素材のオンデマンドに限定する。既存の音声契約と成功レシピを維持する。MPEG-2出力は1440×1080の29.97フレーム／59.94フィールド毎秒で、入力のfps分類とは独立する。
- 音声ヘッダー上のduration差とPCM欠落を区別する。開始が揃う短い音声末尾を扱う場合は、独立した時間制限付き局所復号と既存の64ms監査で終端を検証する。無音追加、全編事前復号、音声時計の緩和は行わない。
- MPEG-2 JITの色判定は映像ストリームの画素形式・レンジ・原色・伝達特性・マトリクスから組み立て、音声本数やコンテナで切り替えない。変換に必要な色属性が揃う場合は画素を変換する。リミテッドレンジで出力に保持できる部分的なSDR情報は、未指定項目も含めて保持する。変換に必要な属性が不明・矛盾する場合は推定で埋めず、配信前の判定と復号時の監査で扱う。音声・走査方式・時計の安全条件と既存の出力契約を別途確認する。PC上の配信・復号確認と実機互換性は区別する。
- URLはソース版・受信機・音声条件と配信契約に結び付ける。Browseで取得したURLのままHEAD／GET／TimeSeekの共通出力を確定する。待機期限切れで観測結果が未確定の場合は一時エラーを返す。観測したが不明の場合は同じ版の結果を再利用する。観測失敗は冷却時間後に再生要求で1回だけ再試行し、確定後は入力fpsを推測しない。
- 管理画面で未処理、処理中、低fps、高fps、判定不能、失敗、タイムアウト、対象外の件数を確認できるようにする。ユーザーが素材別の互換設定を管理する方式は導入しない。

### 現行実装に残る技術的負債

通常のAVC JITはカタログに記録した限定的な冒頭観測で低fpsの根拠が得られた場合に29.97pを選択する。未観測の旧カタログは既存の補完キューでも順次観測する。59.94pは設計目標で、現行の通常配信は高fps判定後も従来経路を使用する。個体・素材別の旧CFR設定は通常再生から切り離した。旧設定を含むファイルはそのまま読み込める。歴史的な検証用コードと、入力のdemux／decode・2音声・高fpsに関する適格性の制約が残る。過去の試験記録や既存の例外を、新規実装の設計根拠として継承しない。

### 実機証拠と変更判断

- X9900Rでは代表AVIとWMVの29.97fps AVC出力で正常表示を確認した。同じ代表AVIの約23.976／24fps出力では映像乱れの報告がある。ZP2では代表AVIの元cadence出力で正常再生実績がある。
- ZP2とX9900Rの両方に通用する59.94p AVCのDLNA互換性は未確認。DBR-T1010のMPEG-2 JITには別の配信契約として実機成功実績がある。
- DBR-T1010では共通1080p29.97 AVCの一覧・GET・HTTP送出まで確認したが、映像PID上のPCRと独立PCRの両条件で黒画面だった。AVC一般の非対応を示す結果ではない。MPEG-2の新規入力範囲はPC上の配信・復号確認と実機互換性を分けて扱う。
- PS3版MP4のAAC冒頭PTS重複は修正済み。X9900Rで映像乱れが残ると報告されている。PCでの構造検証、配信・復号成功、実機での映像・音声成功をそれぞれ区別する。
- 不具合時は共通の入力処理、時間軸、出力レシピ、配信契約を先に調査する。原則の範囲で修正できない場合は、例外を追加せず設計上の制約と代替案を報告する。テスト合格だけで原則に反する変更を採用しない。

## 開発・安全・公開情報

実機操作と稼働中サーバーへの変更は指示された範囲に限る。元録画・元動画は読み取り専用とし、運用設定・DB・キャッシュから開発検証を分離する。公開側に私的な素材、ログ、パス、機器識別子、認証情報を含めず、既存の公開監査を維持する。製品コードは型チェックと関連する回帰検証を行い、許可された範囲でローカルコミットする。

### MPEG-2 JITのフィールド時間軸

- 29.97フレーム／59.94フィールド、TFFという信号から、毎秒59.94個の異なる入力時刻が保持されるとは判断しない。従来のA方式は29.97Hzで画像を選び、1枚の画像から両フィールドを作る。確認済み約59.94pに用いるB方式は隣接する異時点画像からTFFの両フィールドを作る。
- 復号画像の局所PTS間隔から、公称fps、持続する高密度、局所的な高密度、混合cadence、時刻異常、証拠不足を区別する。保存済みの分類を保持し、追加証拠のために全件再解析しない。局所観測で全編の構成を保証しない。
- 異なる入力時点を各フィールドへ割り当てる方式は、既存の低fps経路を維持しながら隔離環境で検証する。50／59.94／120pについて、画素で入力時刻とフィールド順を照合し、縦方向の画質、Seek、A/V同期、TS時計と処理負荷を確認する。隔離試験ではDBR実機で自動BのSeekと自然EOFを確認済み。製品の通常LAN入口への統合後は、その入口でも同じ実機条件を照合してから運用で有効にする。

- MPEG-2自動選択は、同一ソース版の限定復号PTSで持続的な約59.94pを確認した場合だけBを候補とする。公称fpsや保存high単独では判定しない。従来の低fps・範囲付きVFRと互換性経路はAを維持する。古いhighの詳細は配信要求時に必要に応じて補完する。jit.jsonのキー省略と "observed-5994-v1" は有効、"disabled" と未認識値は無効とし、診断に理由を記録する。受信機照合と出力・音声監査は同じ。手動の旧フィールド試験はループバック専用。
- 局所観測は全編を保証しない。Seekでも同じソース版・出力契約・方式を維持し、実際の入力PTSでフィールドを選択する。正常な低fpsへの遷移では必要な画像複製を行う。重複・逆行・大きな不連続は入力監査で扱う。通常運用への採用には実機、自然EOF、長尺の実時間性能と既存経路の回帰を確認する。

### 撮影動画の入力認識

- MOVは通常動画として認識し、InputFacts v1に実container/brand・stream・回転・色/HDR・音声・未知情報を保持する。認識と実行可否は分離し、既存受信機/出力ゲートを維持する。未検証の回転/HDR/bit depth等をタグ書き換えで許可しない。edit listの完全解析や実機成功をprobe済みと扱わない。
- 新規TSだけ先頭256KiBのPAT/PMT/実SDTとCRC・service対応、AVCHD配置/streamを照合する。カメラ候補・分類不明は管理記録と理由を保持し、放送録画用res/HTTP/PCR処理を許可しない。既登録TSのID/契約は引き継ぎ、全件再分類しない。分類済みソースの版変更時だけ再評価する。
- InputFactsは既存cadence/cacheに追加し、全件失効・全編解析をしない。Direct/Remux/音声のみ変換は実行器と契約検証が接続されるまで広告しない。詳細はCAMERA_INPUT_RECOGNITION.mdを参照。

## 撮影動画対応 第2工程

- H.264コピー＋PCM→AACは通常ContentDirectory/HTTP入口へ接続した隔離実験。通常既定では無効。`CAMERA_AUDIO_COPY_TRIAL.md`を参照し、明示環境・独立data/catalog・非保護ポート・trial許可を同時に要求する。
- 4K出力に1080向けPNを付けない。受信機snapshotは識別bindingであり、4K互換性の証明ではない。映像の圧縮AU・色・寸法を保持し、補助trackをmapしない。
- 開始Seekはkeyframe pre-rollの実PTSを広告し、元EOFまで配信する。途中有限終了位置はB-frameと音声終端の整合が未確立のため406。64ms監査を緩和しない。
- 既存1080 full-transcode、MPEG-2の並べ替え／startup既定値、2音声、録画契約は維持する。PCでの映像コピー・独立復号を実機4K成功と記録しない。

## 撮影動画の受け入れ条件（最新）

撮影動画の正式な受け入れ条件は、REGZAの「録画番組」から同じDLNA一覧で選択し、実機で映像・音声を確認できること。別UIや手動モードで代替しない。CAMERA_RECORDING_UI_ROADMAP.mdを最新方針とし、成功済み1080 AVC/MPEG-2 TS契約への接続を優先する。4KコピーとMP4解析は独立研究として保持するが、未受理の4K/MP4を通常候補へ昇格させず、HD PNの4K流用をしない。新規カメラTSの汎用JIT接続と、HDR/回転/音声/日時の正規化を別の検証単位で進める。既存録画のID・契約・観測cacheを一括変更しない。

### SDR MOVの幾何正規化

MOV_DISPLAY_NORMALIZATION.mdを参照。実matrixの直交回転と明示track寸法/SARを照合し、FFmpeg自動回転を止めて一度だけ回転・fit/padする。HDR/未知色/反射/不明geometryを許可しない。幾何の確認と低fpsの限定PTS証拠、音声時計、受信機契約は別判定で維持する。回転の新規接続は既存1080 AVC TSだけとし、録画TSとMPEG-2の未検証回転を混同しない。実機受け入れは必ず「録画番組」で行う。

### 共通AVCの固定格子サンプリング

共通29.97pはgrid-v2を用い、元PTS監査→Seek開始境界→fpsによる一度の時間サンプリング→拡大縮小とする。固定格子がMBPS最小間隔を満たすことを確認し、CFR前のgreedyによる二重間引きをしない。元PTS/VFRの選択器と旧実験レシピ、MPEG-2 A/Bは保持する。Seekの索引/pre-roll/firstVideoTicksと音声・64ms監査を緩和しない。30/1・60pの通常適格性は未拡張。CAMERA_FPS_PRESERVATION.md参照。


- HDR補助音声はMOVの有効フラグ・代替group・track ID・明示fallback参照とAAC/APACのstream factsが一致した場合だけ、enabled AAC stereoを明示indexで選ぶ。未知trackや別言語2音声は捨てない。入力facts/元streamsを保存し、実行projectionだけを使う。HDR highは保存highだけでなく90画像以上の約59.94/60Hz限定PTS証拠が必要。共通29.97p互換出力では時間サンプルが約半減することを記録し、未確認60p PNへ置換しない。色設定・速度・音声時計・64ms監査・JIT上限1は維持する。

## HDR release candidate 0.6.0-rc.1
Eight HDR playback successes and SDR28 evidence retained. Colour v2-A fixed; high HDR three use 29.97p. Two long high HDR TV EOFs unconfirmed. Native 8.1.2 AAC and external pinned 7.1.1 colour worker remain separate. 60p experiments must use an independent branch/output and must not modify this candidate. No publication or operational deployment authorized.

RC clean-install finding: compactCatalogProbe must preserve ffprobe stream id for moov alternate-audio proof. Old multi-audio MOV caches missing IDs receive a selective bounded reprobe; source keys/cadence retained. Normal scan/probe plus packaged HTTP must be tested, not only frozen trial inventories.

1080p59.94 experiment: reuse common JIT with injected output rate, Main4.2 and rational TS grid audit. Loopback only with actual bounded HDR high cadence; no normal advertisement/receiver model rule. Fixed RC remains separate. See AVC_HIGH_GRID_TRIAL.md.

Explicit legacy-jp-lan injection may reuse the historical unconfirmed JP declaration for a bound receiver in an isolated trial. Complete profile conformance is not claimed; default high-grid mode remains loopback-only with PN omitted. No normal policy/UI toggle or model/source exception is introduced.

- 1080p59.94の互換性実績はAVC_HIGH_GRID_TRIAL.md参照。共通ContentDirectory JITの明示DI avc5994Compatibilityは隔離deploymentのみ、通常launcher既定無効。モデル名・個体IDのfps許可や他受信機への自動展開は禁止。HEAD/GET/Seekの格子、binding、64ms監査を共有し、60/1入力の速度を変えず60000/1001へPTSサンプリングする。固定RCを変更しない。

- 最新指示により、既存のクライアント画面から受信機単位の最小限のAVC出力設定を許可した。AVC_FRAME_RATE_SETTINGS.md参照。通常factoryは保存済み設定と現在のpeer bindingを照合し、既定は従来契約。モデル名の自動許可や素材別補正を追加しない。旧avc5994Compatibility DIは再現専用として保持し、通常利用はDI不要。HDR入力範囲と色・音声監査を広げない。

- v0.6.0-rc.2は通常UIの受信機出力設定と共通1080p59.94を含む実機受け入れ候補。rc.1固定コミット/ZIPは保持し、実ZIPクリーン展開から検証する。新規変換方式や正式公開・運用更新は行わない。

- rc.3 unifies packaged HDR/native processing on validated FFmpeg 8.1.2 full. Old separate colour paths are ignored; dashboard readiness is required in clean/update verification. Preserve v2-A settings and existing two-process timestamp/cancellation contracts. No operational deployment or publication authorized.
