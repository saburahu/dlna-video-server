# SDR MOVの回転と1080 AVC TSへの接続

受け入れ条件はREGZAの「録画番組」からの一覧表示・正しい向き/縦横比・映像音声である。PC復号だけや別UIの成功では代替しない。代表的なH.264 SDR縦MOVで、X9900Rの録画番組UIからの再生・Seek成功をユーザーが報告した。ユーザーの追加明示により、一覧表示、映像音声、正しい縦向き/左右黒帯、約60秒の正常再生、30秒付近Seek後の映像音声の5項目すべてを成功として記録する。自然EOFは未確認のまま。

## 入力と幾何

- MOVの実display matrixを解析し、0/±90/180度の直交回転だけを扱う。反射、透視、拡大縮小、任意移動/crop、回転タグとの矛盾、情報不足は拒否する。
- coded width/height、SAR/DAR、回転後の表示幅/高さを分離する。SARがffprobeにない場合、1:1と補完しない。MOVのmoovを最大8MiB・top-level最大256箱の範囲で読み、movie matrix、単一video track、tkhd寸法/matrix、visual sample entry、pasp、apertureの整合を確認する。mdatや全sample/timestampは走査しない。
- taptがある場合はclean/production/encoded apertureがtrack寸法と一致する場合だけ扱い、異なるcrop/aspect指定は保留する。明示SARがある場合はtrack寸法からの比と照合する。
- 元の未指定SARをprobeの確定値へ書き換えない。独立したsource-version付き`movDisplayHeader`へ観測・導出根拠を保持する。旧キャッシュはdisplay matrix付きMOVで不足するヘッダー情報だけを既存の低優先度probeキューへ戻す。保存cadence・ID・source keyは維持し、取得済みの成功/拒否結果は繰り返し失効しない。

## 実行と許可範囲

通常のcatalog admissionとGETで同じ幾何計画を使う。既存AVC full-transcodeへ`-noautorotate`、明示SAR、transposeまたはhflip/vflipを接続し、自動回転を併用しない。回転確定後の出力に古いrotate metadataを残さない。

回転後DARでfit/padを決め、全画像を含む1920×1080/SAR1:1へ配置する。縦9:16の例は608×1080の画像と左右656pxの黒帯で、active幅は4:2:0に必要な偶数pixelへ最近丸めする（理想607.5pxとの差0.5px）。既存の非MOV/幾何計画なしの引数は変更しない。エンコーダー・AAC48k・TS/PN/PCR/TTS・GOP/VBV・ペーシング・TimeSeekは維持する。

初期の回転許可はH.264/HEVC、8bit420、明示BT.709/limited、progressive（HEVCでは既存のSPS frame-sequence証拠も可）に限定。実行器/音声/保護/受信機の既存ゲートも通す。HDR/10bit/反射/未知色/full-rangeはこの変更で許可しない。

公称30fps以下、平均値は終端丸めを考慮した上限内で候補化するが、それで低fpsと確定しない。初回HEAD/GETの共有限定PTS観測でlowの積極的な証拠と共通29.97 AVC経路を確認して初めて実行する。unknown/high/失敗や240fpsは推定で許可しない。途中のPTS監査を維持する。今回の回転はAVC出力へ接続し、MPEG-2向け回転を未検証のまま許可しない。

## 検証と限界

matrix/タグ/SAR/DAR/track cropの肯定・否定テスト、通常の非回転引数との比較、FFmpegの標準表示との画素一致、圧縮後の向き/黒帯/色、H.264/HEVCの代表素材をPC検証する。通常Browse→HEAD/GET→JITで冒頭、30秒Seek、元EOF付近、キャンセルと回収を照合する。AAC PCM比較は非可逆AACのため相関/時刻で評価し、元サンプル削除や音声監査緩和はしない。

局所PTSは全編の保証ではなく、回転処理だけでedit listや特殊な高fps編集を対応済みとしない。HDR/Log、反射、複雑なaperture、AVCHDの汎用JIT接続、4Kコピーの実機受理は別工程。Private/Publicの公開文書へ個人素材名・撮影日時・場所・パス・画像を載せない。

PCでは実H.264/HEVCの90度とH.264の180度、合成±90/180度で標準表示との画素一致を確認した。H.264/HEVCの通常HTTP冒頭・30秒Seek・元EOF付近・キャンセルとAAC/TS監査を確認したが、代表H.264 MOVの録画番組UIでの再生・Seekはユーザー報告済み。H.264の音声/幾何/約60秒再生もユーザーが明示確認済み。その後、代表HEVC SDR MOVも録画番組UIで再生・Seek成功のユーザー報告を得た。HEVCの最後までの再生は留保付き報告で、サーバー側はSeek後に元終端まで送出完了・FFmpeg正常終了を確認した。他素材全体の成功は未確認。

実機GET4件はHTTP200、各接続のアンダーラン0。全接続で明示90度回転とfit/padを使用し、Seek後も同じ出力契約を維持した。接続終了はクライアント切断/置換であり、これを自然EOF成功とは数えない。

上記5項目はユーザーの明示的な画面/音声確認に基づく。HTTP200・回転フィルター・アンダーラン0は別のサーバーログ証拠として保持し、ログだけで表示品質を判断したものではない。以前の個別評価未報告という記録は、この追加明示で訂正した。

HEVC実機GET3件は全HTTP200・アンダーラン0。明示回転/fit/padと同じ1080 AVC TS契約を維持し、Seek後の64ms音声終端監査を通過、実行器は回収済み。ユーザーの画面観測とサーバー側EOFを別々に保存する。H.264の実機自然EOFは引き続き未確認である。今回の結果追加では実行コードを変更していない。
