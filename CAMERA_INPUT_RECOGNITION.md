# 撮影動画の入力認識（第1工程）

入力事実と再生許可は別である。MOVを通常動画スキャンに追加し、既存のMP4等と同じObjectID・ソース版生成を使う。MOVだからDirect/Remuxを許可する処理はない。既存の受信機・codec・音声・時刻・出力契約の判定を通る場合にだけ既存JITを利用する。

## InputFacts v1

`input-facts.ts`がbounded probeから実container/brand、codec/tag/profile/level、bit depth/chroma、coded geometryと表示SAR/DAR、display matrix/rotation、field order/fps/time base/start PTS、色、HDR/DOVI side data、音声sample_fmt/rate/layout、dispositionと補助trackを保存する。未知値を推定で埋めない。edit listの構造・全編PTS・受信機成功は未観測として明示する。ffprobeのdemux後時刻をedit listの完全解析と同一視しない。

compact probeは追加フィールドを保持し、既存cadenceとソースキーを維持する。旧MP4等のキャッシュを全件失効しない。MOVの旧キャッシュにInputFactsがない場合だけ、再生準備の必要時にbounded header probeを更新する。カタログに旧データがあることだけで全件再probeしない。

MOVの10bit/422/HDR/フルレンジ/Display Matrix（反転等も未検証）・非零回転、不明pixel/色/主stream構成は現段階の正規化未検証理由を返す。InputFactsからdefault trackを識別しても、既存executorのmapを黙って変更しない。補助映像を含む多videoや非対応音声には既存ゲートも適用する。Display Matrixの欠落情報をゼロ回転と断定しない。

## 新規TSの分類

`ts-source-classification.ts`は先頭256KiBだけを読み、既存inspectTs/SectionAssembler/sectionCrcを再利用する。PAT/PMTのCRC・current・service対応と実SDTのserviceを照合してbroadcast-tsを判断する。AVCHD/BDMV/STREAM配置とAVC＋AC3/PCMのprogram evidenceが揃う場合だけavchd-candidate。矛盾・欠落・CRC不良・一般的なTSだけの場合はunknown-ts。カメラ機種やファイル名を許可リストにしない。先頭にSIがない放送TSもunknownとなり得る。全編SI走査で穴埋めしない。

初回認識時は管理用Program記録へ分類・理由を保持する。サービス表からbroadcast-tsと推定しても、映像MPEG-2/音声AACという既存録画プロファイルのcodec条件が未確認ならplaybackIssueを残して未公開にする。カメラ候補とunknownはpublished=falseで、放送録画用DIDL/HTTP/PCR inventoryへ渡さない。カメラ用再生executorへの接続は次工程であり、AVCHD実機再生を実装済みとしない。未公開項目がフォルダーにタイトルだけ見える場合も再生resは付かない。

既登録で分類フィールドのないTSは従来の登録・ID・配信契約を引き継ぐ。大量の既存TS再分類はしない。新方式で分類済みのファイルはサイズ/mtime変更時に再分類する。未変更なら保存結果を再利用する。既存のPCR・録画時刻・ペーシングを変更しない。

## 次工程

4K XAVCの映像copy＋音声AAC変換には、現在not-connectedのaudio-transcode/remux実行器、受信機能力・PN/codec適合、B-frameと開始/Seek/EOFのPTS/DTS/PCR整合、LPCM16/24のPCM比較、4K帯域とペーシング、URL/DIDL/HEAD/GET一致を実装・検証する必要がある。現段階のInputFactsやbrandだけではこれらを広告しない。HDR tone mapping・Log・10bit422・回転正規化・AVCHD分割クリップ結合も未実装。
