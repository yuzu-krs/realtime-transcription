# リアルタイム筆談

日本語の対面会話を大きな字幕で表示する、家族用の1画面アプリです。React と TypeScript で画面を構成し、ASP.NET Core が静的ファイルの配信と一時トークンの発行を行います。

## Windows で起動

Node.js 24 と .NET 10 SDK を用意し、プロジェクトのフォルダで PowerShell を開きます。

```powershell
npm.cmd ci
npm.cmd start
```

[http://localhost:5000](http://localhost:5000) を開きます。ポートが異なる場合はコンソールの Listening on に表示された URL を使います。停止は Ctrl+C です。左の鉛筆で筆談・訂正し、チェックマークで編集を終えます。右のゴミ箱は停止中に字幕を消去します。再読み込みで会話が消え、文字サイズだけが残ります。

### 字幕の拡大・縮小

字幕の上でホイールを上に回すと文字が大きくなり、下に回すと小さくなります。字幕が画面に収まらないときは、ホイールで履歴を読み返し、Ctrl＋ホイールで文字サイズを変えられます。スマホやタブレットでは字幕の上で2本の指を広げたり閉じたりしてください。

## 音声認識を使う前に

1. [Speechmatics ポータル](https://portal.speechmatics.com/) で利用枠と料金を確認します。Manage workspace で Model training（data logging）をオフにしてから利用してください。この設定はワークスペース管理者が行い、以降の利用分に適用されます。[公式の設定説明](https://docs.speechmatics.com/administration/plans)
2. すでに起動している場合は、そのターミナルで Ctrl+C を押して停止します。プロジェクトのフォルダで次のコマンドを実行します。通常の PowerShell で動きます。

```powershell
npm.cmd run voice
```

Windows で保存済みのキーがある場合は「Family password」に家族用パスワードを入力して Enter を押します。未保存の場合はその前に「Speechmatics API key」が表示されます。入力は伏せ字になります。起動中はこのウィンドウを開いたままにします。

キーを保存・更新するにはサーバーを停止し、次のコマンドで新しいキーを入力します。Windows の現在のユーザー用に暗号化し、`%LOCALAPPDATA%\FamilyCaptions\speechmatics.bin` に保存します。次の `npm.cmd run voice` から反映されます。

```powershell
dotnet run --project server --no-launch-profile -- --save-key true
```

3. [http://localhost:5000](http://localhost:5000) で中央の緑のマイクを押し、家族用パスワードを入力してマイクを許可します。聞き取り中は音声を Speechmatics に直接送ります。緑の下線が付く文字は認識途中です。赤いボタンの四角を押してマイクを止め、最後の字幕が確定するまで待ちます。上にスクロールすると読み返せます。下端に戻ると最新の字幕に追従します。
4. 終了後は Ctrl+C で停止し、PowerShell を閉じてください。

認証には有効期限8時間のセッション Cookie を使います。POST /api/speech-token は同一オリジンの要求に限定し、失敗も含めサーバー全体で毎分10回まで受け付けます。長期キーはサーバーで保持し、接続ごとに60秒有効な一時キーを発行します。音声や字幕をアプリのサーバーに送りません。[認証方式](https://docs.speechmatics.com/get-started/authentication)

スマホやタブレットからは端末が信頼する証明書を使い、HTTPS で配信してください。開発用の HTTP は同じ端末の localhost で使えます。

## 動作確認

Chrome をインストールして、次の順に実行します。

```powershell
npm.cmd run build
dotnet build server
npm.cmd test
```

自動テストはブラウザの疑似マイクと模擬 WebSocket を使用します。実機では「今日は行くで」「今日は行かへんで」「17日やなくて27日やで」を読み上げ、否定や日付の精度、途中表示と確定までの時間を確認してください。読む方と一緒に文字サイズと追従の速さを確認し、端末の回転やマイクの停止も試してください。
