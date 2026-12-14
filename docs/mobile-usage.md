# モバイル版を使う（PC を置き場所にした試用）

モバイル版（bookmarklet）は、この PC（niiinonno-blue）の vault `~/Documents` の註ノート（`obsidiannot/*.md`）を、WebDAV で直接読み書きします。iPhone の Obsidian の Remotely Save と同じ入口を使います。
仕組みは [sync.md](sync.md)、画面の動きは [mobile.md](mobile.md) を見てください。

（2026-12-13 から試用。ラズパイに移すまでの仮の形）

## 全体

```
https://niiinonno.github.io/a08/   … GitHub Pages（bookmarklet の登録ページ・page.js・シート・ログイン）
        │ 読み書き（CORS）
スマホ（Tailscale につなぐ）
  └ https://niiinonno-blue.<tailnet>.ts.net/dav/vaults/Documents/   … tailscale serve → Apache の WebDAV → ~/Documents
      ├ モバイル版（ログインで「同期の先の URL」と「vault 名」を入れる）
      └ iPhone の Obsidian の Remotely Save（同じ URL と vault 名）
PC の Obsidian … ~/Documents をそのまま開く（同期は要らない）
```

- 届くのは tailnet の中だけです。スマホでは Tailscale をつないでおきます。
- PC が眠っている・切れているあいだも、モバイル版は手元の控えで表示し、操作はためておきます。つながったら送ります（右下のボタンに小さな印が出ているあいだは、送っていない操作があります）。

## 使い方（スマホ）

1. Tailscale をつなぐ。
2. スマホのブラウザで `https://niiinonno.github.io/a08/` を開き、bookmarklet を登録する（ページの説明どおり）。
   - iPhone の Safari は、アドレスバーからではなく、ブックマークの一覧から開く（アドレスバーから開くと「JavaScript はこの方法で使用することが許されていません」になる）。
3. 註をつけたいページで bookmarklet を開く。もう一度開くと終わる。
4. 初めて使うときは、右下のボタン → 一覧の「ログイン」（またはメニューの「ログイン」）。
   - 小さなウィンドウが開く。Remotely Save と同じく、同期の先の URL `https://niiinonno-blue.<tailnet>.ts.net/dav/vaults/` と vault 名 `Documents`、利用者名 `mobile`、そのパスワードを入れる。
   - 入力するのは初めの一回だけ。ほかのサイトでは「ログイン」を押すだけで済む（ウィンドウが開いてすぐ閉じる）。
   - Safari がサイトの保存領域を消したときも、「ログイン」を押せば戻る。
5. 一覧・メニュー・註の表示は [mobile.md](mobile.md) のとおり。メニューには同期の様子（同期済み・送っていない操作の数・失敗）と「今すぐ同期」「ログアウト」がある。

### 気をつけること

- Android の Chrome では、サイトごとに初めの一回、「ローカルネットワーク上のデバイスへのアクセス」を許すか聞かれます。許してください（Tailscale の住所は Chrome から見ると家の中の住所なので）。許さないと「同期できません: Failed to fetch」になります。許したあとで取り消すには、そのサイトの設定（アドレスバーの左のボタン）から。
- モバイル版で付けた註は、本体（拡張版・プラグイン）の註と区別なく、同じ註ノートに入ります。プロパティなどの手入れは Obsidian で。
- 開いているあいだ、15 秒ごとにこのページのノートの変化を確かめます。ほかのページのノートや新しく作られたノートは、60 秒おきの一覧の取り直しで見つけます。
- タグ別のスタイル・註ノートのフォルダはプラグインの設定から、テーマの色はプラグインが書く `.obsidian/plugins/niiinonno-a08/theme.json` から読みます。Obsidian で明るい・暗いのテーマをそれぞれ一度使うと、両方の色がそろいます。
- iPhone のブラウザ（と Safari）は、ハイライトの下線・波線・打ち消し線を描きません（WebKit の既知の問題）。直るまでは、線の代わりに、線の色を淡くした背景色で塗ります。線の種類（波線か直線か）は見分けられませんが、タグの違いは色でわかります。
- ページの URL のうち、そのページと同じサイトのものだけで註ノートを探します（ほかのサイトの註の引用を読ませないため）。canonical が別のサイトを指すページでは、見つからないことがあります。

## PC の側

### 動かしているもの

| もの | 場所 | 起動 |
|---|---|---|
| WebDAV（Apache mod_dav、利用者の権限）。`/dav/vaults/Documents/` が vault（モバイル版と Remotely Save の両方が使う）。GitHub Pages からの読み書きを許す（CORS） | 設定 `~/.config/obsidiannot-dav/httpd.conf`、利用者 `~/.config/obsidiannot-dav/htpasswd`、記録 `~/.config/obsidiannot-dav/logs/error.log` | systemd のユーザー単位 `obsidiannot-dav.service`（ログインすると動く） |
| 入口 | `tailscale serve`（`/dav`） | Tailscale が覚えていて、起動のたびに戻る |
| シートなどの静的なファイル | GitHub Pages（`main` に push すると、Actions がビルドして上げる） | — |

### よく使うコマンド

様子を見る：

```bash
systemctl --user status obsidiannot-dav
```

```bash
tailscale serve status
```

止める・動かす・設定を変えたあと読み直す：

```bash
systemctl --user stop obsidiannot-dav
```

```bash
systemctl --user start obsidiannot-dav
```

```bash
systemctl --user restart obsidiannot-dav
```

PC にログインしていなくても動かす（起動したらすぐ動く）：

```bash
sudo loginctl enable-linger niiinonno
```

### コードを変えたとき

モバイル版のコードを変えたときは、`main` に push すると GitHub Pages に上がります（Actions の「Pages」）。スマホではページを読み込み直してから bookmarklet を開きます。

プラグインを変えたときは、ビルドして vault に入れ、Obsidian でプラグインを一度オフ・オンにします。

```bash
cd ~/Source/repos/a08 && . .tools/env.sh && npm run build -w @a08/obsidian-plugin && npm run install-plugin -- ~/Documents
```

### 利用者（パスワード）

- 今の利用者は `mobile` だけです。
- パスワードを変える・作り直す：

```bash
htpasswd -B ~/.config/obsidiannot-dav/htpasswd mobile
```

- スマホを無くしたときなどは消します（各サイトのシートは、次の同期から「ログインできません」になる）：

```bash
htpasswd -D ~/.config/obsidiannot-dav/htpasswd mobile
```

- 鍵が漏れると、vault 全体を読み書きされます（届くのは tailnet の中だけ）。

### 控え

- 試用を始める前の註ノートとプラグインの設定の控え：`~/.local/share/obsidiannot-backup/obsidiannot-20261213-2233.tar.gz`
- 戻すとき（今の `obsidiannot/` を上書きするので、先に今のものも控える）：

```bash
tar xzf ~/.local/share/obsidiannot-backup/obsidiannot-20261213-2233.tar.gz -C ~/Documents
```

- 定期の控え（restic）は、ラズパイに移すときに用意します（[sync.md](sync.md)「控え」）。

### 困ったとき

| 様子 | 見るところ |
|---|---|
| メニューに「同期できません: ログインできません」 | パスワードが違う・利用者が消えている。メニューの「ログアウト」→「ログイン」。それでもだめなら、ログインのウィンドウを直接開いて（`https://…/login.html`）「ログアウト」してから入れ直す |
| 「同期できません: WebDAV 502」「Failed to fetch」など | Tailscale がつながっていない・PC が眠っている・`obsidiannot-dav` が止まっている。`systemctl --user status obsidiannot-dav` と記録（`logs/error.log`） |
| 「同期できません: WebDAV 404」 | ログインの vault 名が違う。メニューの「ログアウト」→「ログイン」で入れ直す |
| 「シートを読み込めません」 | そのサイトが iframe を禁止している（使えないサイト） |
| 「スクリプトを読み込めません」 | そのサイトが外のスクリプトを禁止している（使えないサイト） |
| 黒曜伝のエラーが出る | PC のブラウザなら、開発者ツールのコンソールの `[黒曜伝]` で始まる行に、どこで起きたかが出る |

### iPhone の Obsidian の同期（Remotely Save）

iPhone の Obsidian は、Remotely Save でこの WebDAV と同期できます（PC が動いているあいだだけ）。

- Remotely Save は、同期の先の URL の下の **vault の名前のフォルダ** に同期します。同期の先は **`https://niiinonno-blue.<tailnet>.ts.net/dav/vaults/`**、vault 名は `Documents` にします。`/dav/vaults/Documents/` が vault そのものです（Apache の設定で、そう見せています）。モバイル版のログインも、同じ二つを入れます。
- 利用者は、モバイル版（`mobile`）とは別のものを使います。
- 一覧の取り方（深さ）は「1」にします（Apache は一度に全部をたどる一覧を断ります）。
- 初めて同期するときは、先に vault の控えを取り、小さく試してから広げます。

### 試しに使った物の片づけ（任意）

- 試し用の vault の写し `~/obsidiannot-test/` は、もう使っていません。消してかまいません。
- rclone も使っていません（条件付きの書き込みを守らないので使えなかった）。
