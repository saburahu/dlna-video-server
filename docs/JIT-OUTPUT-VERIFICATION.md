# 汎用JITの出力検証

実HTTPから取得した短い完結区間を、素材の拡張子に依存せず検査する開発用ツールです。受信機との通信や運用設定の変更は行いません。

```text
npm run build
node --test tools/verify-jit-output.test.mjs
node tools/verify-jit-output.mjs capture.json body.bin
```

FFmpegとffprobeは既存の `PT3_FFMPEG`／`PT3_FFPROBE` かPATHから使用します。 `body.bin` はヘッダーとHTTPチャンク構文を除いた、Content Packetを含む完結したHTTP本文です。上限は32MiBです。途中切断の本文や元録画を入力には使えません。

`capture.json` の項目

| 項目 | 指定する証拠 |
| --- | --- |
| `mode` | 期待する `avc-cfr`、`avc-retained`、`mpeg2` のいずれか。本文を見て期待値を決めない |
| `audioTracks` | ソース選択と受信機許可から期待する音声本数 1 または2 |
| `protocolInfo` | Browseで返したres要素の値 |
| `headStatus`、`status`、`headBytes` | HEADとGETの実応答とHEAD本文長 |
| `head`、`get` | 実応答ヘッダー。名前は小文字、値は文字列 |
| `arrivals` | 任意。受信累積 `bytes` と最初の本文受信からの `seconds` の配列 |

Content Packet、32bit TTS、PCRと包みの関係、TS連続性、PAT／PMT、AAC PIDと時計、映像・音声のDTS、表示PTS、先頭のランダムアクセス、プロファイルと主要なヘッダーを検査します。AVCの29.97 CFRクラスでは3003tick間隔を要求します。保持経路の出力には一定間隔になる場合もあります。ffmpegの独立復号も実行します。到着記録がある場合は3秒以降の受信先行量を出力します。短い区間の先行量は未測定となります。

このツールで比較する単位は、受信機側の根拠、出力codecとprofile、実測cadence、ランダムアクセス、映像・音声・PCRの時計、TS/TTS/HTTP契約、通常開始とSeek後の挙動です。映像のハッシュや拡張子は出力互換性の判定キーにしません。失敗した入力やタイミングを把握できるよう、要求範囲と元ストリーム情報、FFmpeg引数、終了・キャンセル記録も採取側に保存します。

合格は選んだ区間でのPC構造適合です。全編の画素保持、受信機の実CPB占有量、ネットワーク上の実到着、映像表示は別に評価します。元フレームの保持は独立復号とエンコード前フレームの照合で確認します。既存機器での実機結果を他機種や異なる出力条件へ流用する場合は、根拠と未確認範囲を区別します。
