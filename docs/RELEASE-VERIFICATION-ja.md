# リリース前の互換性・配布検証

1. 検証済みの基準コミットを固定する。PrivateとPublicを隔離し、配布版に引き継ぐFFmpeg設定、ビルド時の機能設定、依存バイナリを照合する。既存のタグ、ZIP、運用サービスとデータは保全する。
2. コピーしたカタログと匿名化した受信条件を使い、`node --import tsx tools/library-admission-audit.mts --snapshot SNAPSHOT --receiver RECEIVER_JSON --out NEW_OUTPUT --previous BASELINE_JSON` で入力適格性を比較する。必要に応じて `--refresh` と `--inventory` を使用し、拒否理由、古いキャッシュ、同じ素材における経路変更を調べる。
3. 新しく対応した入力と既存の処理経路を代表する入力で通常DMPのBrowse、HEAD、GET、TimeSeekと独立復号を確認する。 `node tools/library-http-audit.mjs --cases CASES_JSON --out NEW_OUTPUT --build DIST_SRC --runtime FFMPEG_DIRECTORY` で実行する。入力は絶対パスの `path` と必要に応じた `seek`、`full` を持つオブジェクトの配列。監査JSONへ実HTTP結果を加える場合は、適格性監査の `--http-results` を使用する。実ファイルへのアクセスは読み取りに限定する。候補数、実HTTP／独立復号、実機の成功範囲を別々に記録する。隔離監査では `--host-status STATUS_JSON` に各ホストの保存済み起動時診断を指定し、入力適格性、受信機の出力契約、HDR実行能力を別々に集計する。
4. 両版で型チェック、全回帰、ビルドを実行する。ZIPを再展開し、隔離したループバック環境で初回Setup、起動、停止、旧版からの上書き更新、退避したデータと旧版による復旧を確認する。設定、UDN、カタログ行、キャッシュを照合する。
5. Publicのソース、公開基準以降の履歴とZIPの内容を監査する。実素材のパス、タイトル、受信機識別情報、個人情報を共有物に含めない。Private／Publicの共通配信契約、manifestのコミットと全ファイルのハッシュ、ZIPのSHA-256を照合する。
6. 正式版のローカル作成と、タグ作成、push、外部公開、現用環境への適用は別工程とする。RCからメタデータのみ変更する場合は、展開した実行ファイルと配信設定の同一性を確認して完了済みの実機・長時間検証を引き継ぐ。
