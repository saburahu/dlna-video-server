# H.264映像コピー＋AAC変換（隔離実験）

## 接続範囲

通常のContentDirectory → ソース版付き `/library/jit/` URL → HEAD/GET → 共有JIT要求キューから、H.264コピー＋PCM→AACの実行器を利用する。既存の1080 AVC full-transcodeを置き換える既定機能ではない。Direct、全ストリームコピーRemux、video-only transcodeは未接続で、広告しない。

4K受信能力の実機証拠は未取得。登録済み受信機のアドレスとSinkハッシュはURLの識別情報として使い、4K対応の証明には使わない。ファイル名、カメラ名、モデル名、素材IDを適格性の根拠にしない。

## 隔離許可

次の全条件が必要。通常ランチャーの既定動作は変えない。

- 明示環境変数 `PT3_AVC_COPY_EXPERIMENT=isolated-only`。
- 明示 `PT3_DATA_DIR` と `PT3_EXPERIMENTAL_CATALOG_DIR`。後者は前者の `experimental-catalog`。
- 独立settingsのUUID形式UDN、19090/19190/19143以外のポート（テストでは0）。実ソケットの保護ポートでも拒否する。
- 通常の自動受信機選択を有効にしない。
- 隔離カタログのjit.jsonに次の許可と、一意な要求元capability snapshotを保存する。

```json
{"audioCopyTrial":{"version":"avc-copy-aac-ts-experiment-v1","enabled":true,"scope":"isolated-experiment"}}
```

UDNの重複がないこと、独立したDB/cache/logsであることは、起動前に運用者が確認する。解除は環境変数またはtrial許可を削除。試験許可と入力の適格性は別々に判定する。受信機実験のLAN公開は、対象・公開範囲を確認してから行う。

## 入力と出力契約

初期スコープはMP4中の単一progressive H.264 Main/High、level 5.1以下、8bit 4:2:0、最大3840×2160、約23〜30fps、明示SDR/tv/BT.709 matrix・primaries、BT.709またはIEC 61966-2-4 transfer、回転なし。単一PCM s16be/le・48kHz・stereoを要求する。補助data streamはmapしない。始点0、音声durationとコンテナdurationの64ms以内の整合、有限な平均bitrateも要求する。HDR、10bit、4:2:2、多音声、回転、入力時計が未確認なものには許可を広げない。

映像は `-c:v copy -bsf:v h264_mp4toannexb`。解像度、SPS/PPS、圧縮VCL、色信号は保持する。音声は明示indexで選択し、AAC MPEG-2 LC・48kHz stereoへ変換する。AAC encoder delayを含む開始差と64ms終端差を監査する。映像PTS/DTS、PCR、音声PTSは共通の1.4秒muxオフセットを持つ。平均bitrateをピーク・CPBの検証済み値とみなさない。

出力はMPEG-TS＋32bit/27MHzの192byte TTS、`video/vnd.dlna.mpeg-tts`。4Kへ1080用PNを流用しない。**PNなし、OP=10、CI=1、FLAGSなし**の実験契約。受信機がこれを受理するかは別試験で確認する。Video/PCR PID=256、AAC=257、PMT=4096。既存の録画TSやMPEG-2出力の独立PCR契約を変更しない。

## Seekと寿命

HEADとGETは同じ計画・source fingerprint・receiver bindingを使用する。Byte Rangeは400、未接続契約への暗黙のfallbackは行わない。GET前にソースstatと再probeの計画を照合する。古いbindingは拒否する。

TimeSeekは開始位置から元動画EOFまで。最大5秒のkeyframe pre-rollを許し、最初の24個のdemux packetから実開始PTSを求めて応答する。出力最初のPESでSPS/PPSとIDRを検証してから本文を開始する。要求位置そのものからの精密なframe cutは保証しない。

**途中の有限終了位置は未対応で406**。B-frameの終端が音声cutより後に残る問題を検出したため、64ms監査を緩めず配信前に拒否する。開始位置からEOFへの通常Seekを人工的に禁止する区間は設けない。HTTP200/chunked、Content-Lengthなし、Accept-Ranges none。HEAD/GETのContentFeatures/TimeSeekは同じ計画から生成する。

共有要求キューで新GETへの置換を直列化し、旧FFmpegの終了を待つ。HEADは再生中GETをキャンセルしない。異常、切断、自然EOFで子プロセスを回収する。入力全編の事前走査・変換は行わない。

## 実行時監査と制約

PAT/PMT CRC、continuity、PCR、音声時計、映像DTSの順序を監査する。H.264コピーに限りPTS-DTS並べ替え上限を1秒、startup上限を32MiBとする。既存MPEG-2の9009tick／8MiB既定値は維持する。初回1.2秒分を準備し、約1.1秒先行で実時間送出する。約30秒の無進行では停止する。初期AUは2MiB以下に限定して監査する。

短い区間の独立復号、映像のAU／画素一致、PCMの内容・時刻比較はPC検証。全編の時計、全受信機の4K再生、ネットワークピーク帯域／CPBの保証とは区別する。

## 次の実機確認

独立ポート・UDN、単一の実素材だけで、候補受信機のSink/公式仕様/過去ログを確認したうえで実施する。PNを偽装しない。DIDLに出るか→GETするか→4K映像とAACが出るか→約30秒Seek→継続再生を分けて記録する。REGZA/DBRの名称だけでこの経路を有効にしない。非対応なら既存1080 full-transcodeを独立した契約で使用する。
