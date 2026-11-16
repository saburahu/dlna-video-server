# HLG撮影動画のSDR正規化

> v2-A固定プレビューはユーザーの実機比較でv1より自然と評価された。v1の色品質保留は維持し、通常JITはv2-Aへ接続する。固定プレビューの成功と通常ライブJITの実機成功を区別する。

## 採用範囲

入力事実を保持したまま、HEVC Main10・4:2:0・limited・BT.2020 NCL・HLGのprogressive映像を、既存の1080 AVC＋AAC TS共通出力へ接続する。初期範囲は公称30p以下かつ限定復号でlow cadenceが確認できるもの。平均fpsだけでは許可しない。実行中も既存のPTS・走査・音声時計監査を維持する。

Dolby Visionはprofile 8、compatibility ID 4、BLあり／ELなしのHLG互換ベースレイヤーのみ扱う。RPU動的メタデータは適用しない。未知のDV、PQ、未知色、4:2:2、高fpsを同時に許可しない。初期HDR経路は単一AAC LC stereoに限定し、未知の補助音声は黙って破棄せず保留する。既存の独立2音声経路は変更しない。

## v1の画素処理（比較・再現用に保持）

`hlg1000-sdr100-mobius-v1`は、1000nitのHLG基準ディスプレイと100nitのSDRを設計基準にする。これは素材の実測ピーク値ではない。

1. 既存の表示行列検証と明示回転を一度だけ適用する。
2. PTS監査後、共通29.97p格子で画像を選択する。
3. zscaleの`agamma=0`でHLG逆変換と輝度依存OOTFを適用し、線形BT.709へ色域変換・fit縮小する。
4. float RGB上でMobius（transition 0.3、peak 10）を適用する。中立色を変えないようdesatは0とする。広色域の強い色はSDR範囲へのクリップがあり得る。
5. BT.709 limitedへ変換し、error-diffusionで8bit化する。fit/pad・SAR・出力色タグを整合させ、不要な入力side dataを除去する。

中立グレーと色付きパッチについて、独立したHLG式・BT.2020 NCL式・BT.709行列の計算と比較する。タグの付替えだけではない。FFmpegの既定approximate gammaは色付き画素の基準計算と差があるため使わない。

## 配信とキャッシュ

既存のAVC TS PN、AAC48k、GOP/VBV、PCR、32bit TTS、TimeSeek、ペーシング、64ms音声終端監査を維持する。HDRのMPEG-2出力とHDR無変換Directを新たに広告しない。入力factsの10bit/HDRをSDRと書き換えず、実行計画に色変換を明記する。

MOVの表示寸法が不足する場合だけbounded moov probeを追加する。旧キャッシュは該当HLG／回転MOVだけ追加probe対象とし、ID・source key・保存cadenceを全件無効化しない。限定観測は96画像・最大4秒・3秒プロセス期限を維持する。復号は4 threads、showinfo前に巨大なside dataを取り除き、ログ容量を制限する。

FFmpegの音声・映像ログは行途中で交錯し得る。監査は映像レコードと4つの色フィールドを組み立ててから照合し、欠落・不一致はEOF時にも拒否する。

## 検証の区別と制約

合成パッチの色計算、実素材の独立復号、通常HTTP完走はPC証拠であり、テレビでの輝度・肌色・ハイライトの成功を保証しない。実機画面の結果は人の確認後に追記する。4K Main10の長尺・多重JIT性能保証は行わない。JIT同時実行上限は変更しない。

fpsの厳密化・60p PN探索は別課題として保存する。今回の主目的は既存の録画番組UIで再生できる入力を増やすこととし、通常広告へ未確認30p／60p契約を追加しない。

## 全画面clean apertureと実機結果の追記

MOVのclapが1個・32byteで、幅/高さがsample寸法と有理数で完全一致し、両offsetが0かつ全分母が正の場合だけ、切り抜きなしと検証する。非零offset、実crop、欠落分母、重複、破損は許可しない。旧clean-aperture-unverifiedの該当キャッシュだけを追加probeし、ID/source key/保存cadenceを保持する。

代表HLG素材と既存SDR対照のテレビ再生はユーザー報告で成功。HLGの色はユーザーが判断できないと報告しており、色の正しさ・今回のSeek/EOF成功までは主張しない。次の異なる撮影条件で確認を続ける。


## v2-Aの通常ライブJIT

`hlg1000-sdr203-bt2446a-v2a`を既知HLG入力の通常計画とする。libplacebo BT.2446A＋perceptual gamut mapping、動的peak検出なし、RPU適用なし、contrast recoveryなしを固定する。評価したlibplacebo 7.350.0の参照条件はHLG peak1000nit / SDR white203nit / SDR black0.203nit。素材の実測ピークや校正したテレビ輝度ではない。ライブラリ更新時は既定値・出力一致を再確認し、色を暗黙に再調整しない。追加gammaや素材別補正は行わない。

製品FFmpegは音声・libx264・TS生成に維持する。色変換専用のlibplacebo/Vulkan対応FFmpegを`PT3_HDR_FFMPEG`で指定できる。未指定時は製品FFmpeg自身を検査する。利用可能なlibplaceboがなければ理由を記録して失敗し、v1へ黙って戻さない。既存の対応ビルド7.1.1は色変換のみで使用し、AACには使わない。依存バイナリを自動ダウンロード・交換しない。

色workerは入力PTS監査→既存の回転・表示幾何→固定出力格子→色変換→fit/padを行う。8bit SDR rawvideoをNUTへ格納し、1/90000のPTSとともにpipeで渡す。rawvideoフレーム番号から時刻を再構築せず、全編事前変換や一時完成動画を作らない。NUTで欠ける色属性は変換済み画素へBT.709 limitedとして明示的に再付与する。native workerは同じSeek anchorで原本音声を別入力し、既存のtrim/PCM時計/AAC priming・64ms終端監査を維持する。

pipeのbackpressureを使い、再生停止・置換・片側失敗時には両workerのstdioを閉じて終了を待つ。論理JIT枠は従来どおり1。worker2個を並行JIT2枠とは扱わず、前workerの終了前に次の論理JITを開始しない。Vulkan初期化は再生要求時に行い、失敗を黙ってCPUの異なる色方式へ置換しない。

入力範囲は変更しない。HDRの高fps・未知DV・未知/補助音声は保留し、既存SDR・MPEG-2・録画TS・独立2音声を変更しない。通常JITの実機評価、長尺・Seek・cold-start・資源回収は固定プレビューとは別に記録する。


## 代替音声と高fps HDRの対応拡大

MOVのenabled AAC stereoとdisabled APACが同じ非零alternate groupに属し、APACのfall参照がAACのtrack IDを指す場合、同じ録音の互換音声としてAACを選択する。stream ID/fourcc/defaultフラグ、sample rate、言語、開始/終了時刻も照合する。4ch APAC自体の復号・空間レンダリングを実装したわけではない。未知trackや独立した2音声を破棄する一般許可にはしない。原streams/InputFactsを維持し、JITのみ明示stream indexによるprojectionを使う。順番やhandler名だけでは選択しない。

根拠：Apple TN3177 https://developer.apple.com/documentation/technotes/tn3177-understanding-alternate-audio-track-groups-in-movie-files 。既存cacheのうちMOVの追加音声関係が不足するものだけ、bounded moov情報を追加取得する。ID/source版/cadenceを全件失効しない。

59.94/60p HDRでは、従来の色条件と走査条件を満たし、限定復号90～96画像・1～4秒の約60Hz優勢/連続区間が証明された場合に、共通29.97p AVC互換出力を使える。保存high分類・平均fpsだけでは許可しない。50p/120p/異常PTS/不足証拠/未知HDRは今回の新規許可対象外。冒頭だけの証拠を全編CFR保証とは扱わず、再生中も元PTSを逐次監査する。

fpsフィルター1段でPTSをサンプリングし、greedy selectを重ねず、速度・音声pitch・全体の時間長を維持する。60pからの互換出力では保持する時間サンプル数は約半分になる。元fps維持を断念した最終設計ではなく、既存の録画番組UIで先に再生対象を増やす互換経路である。60p/別解像度のPC実験や受信機試験は通常PNの適格性と区別し、未確認PNや1080p60へ不適合なlevel4.0契約を流用しない。v2-Aのトーン/色域設定自体は変更しない。
