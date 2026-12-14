# 同期（モバイル版が、ラズパイに置いた vault の註ノートを直接読み書きする）設計

（2026-12-13 設計。シートの側は作った。ラズパイにはまだ手をつけておらず、PC（niiinonno-blue）で試している。下の「試作」）

## ねらい

- ラズパイは、ふつうのクラウドストレージと同じ「ファイルの置き場所」として使う。アプリのサーバーは置かない。
  - 置くのは WebDAV（ファイルの読み書き）と、その入口だけ。Dropbox や Nextcloud などに置き換えても、同じ仕組みで動くようにする。
- vault の正本をラズパイに置き、PC と iPhone の Obsidian はそこと同期する（Remotely Save）。
- モバイル版は、vault の註ノート（`obsidiannot/*.md`）を直接読み書きする。
  - モバイル版専用のフォルダやファイルは作らない。モバイル版で付けた註と本体（拡張版）の註を区別しない。
  - 註（```obsidiannot ブロック）とそのコメントの区切りは、本体と同じ規則（core の `parseNote`）に従う。
  - ノートの註以外の部分（本文・プロパティなど）は読み飛ばし、書くときも一字も変えない。
  - プロパティなどの手入れは、モバイルの Obsidian アプリで行う。モバイル版ではしない。
- モバイル版の機能は増やさない。今の機能（註・照・表示・編輯・削除）の保存先を、vault の註ノートにするだけ。

## 全体

```
ラズパイ（外づけ SSD /mnt/nonnon10/）
  /mnt/nonnon10/Documents/          … vault の正本
    obsidiannot/*.md                … 註ノート（本体と共通）
  WebDAV（vault 全体。利用者は二つ：Obsidian 用・モバイル版用）
  入口（CORS を足す）＋ tailscale serve（https）
  restic（1 時間ごとの控え。差分・圧縮・古いものは消す）

PC の Obsidian     ── Remotely Save ── WebDAV（Obsidian 用の利用者）
iPhone の Obsidian ── Remotely Save ── WebDAV（Obsidian 用の利用者）

スマホのブラウザ
  任意のページ（bookmarklet の page.js）
    └ シートの iframe（GitHub Pages などの静的な置き場所から配る）
         ├ IndexedDB（手元の控え・送っていない操作・ノートの索引）
         └ WebDAV（モバイル版用の利用者）で註ノートを読み書きする
```

## ラズパイ

### 置くもの

| もの | 役目 |
|---|---|
| `/mnt/nonnon10/Documents/` | vault の正本（外づけ SSD） |
| WebDAV（Apache の mod_dav） | vault 全体。利用者を二つ（Obsidian 用・モバイル版用）作り、パスワードを別にする（htpasswd） |
| 入口（Apache の mod_headers） | ブラウザ（シート）から届くための CORS の返事を足す |
| tailscale serve | https の入口。証明書は Tailscale が出す |
| restic | 1 時間ごとの控え |

- ラズパイに置くのは、どれもでき合いのソフトだけ。黒曜伝のコードは置かない。
- WebDAV のサーバーは、条件付きの書き込み（`If-Match`・`If-None-Match: *`）を守るものでなければならない。
  - rclone の `serve webdav` は条件を無視して書く（412 を返さない）ので使えない（2026-12-13 に確かめた）。
  - Apache の mod_dav は守る。`FileETag Digest` にすると、ETag が中身から作った強いものになる（既定の、大きさと時刻の ETag は、書いた直後の 1 秒は弱い印 `W/` が付き、`If-Match` が通らない）。
  - Apache は root でなくても動く（設定を一つ書いて、systemd のユーザー単位で動かす）。
- 範囲は vault 全体で一つ（2026-12-13、ユーザー了承）。モバイル版はスタイルの設定も読む。利用者を分けるのは、モバイル版に渡した鍵だけを取り消せるようにするため。
- CORS：シートはラズパイとは別の所（GitHub Pages など）から配るので、WebDAV はそのオリジンからの読み書き（`GET`・`PUT`・`PROPFIND`、`Authorization`・`If-Match` などのヘッダ）を許す返事をする必要がある。Apache の mod_headers で足せる（`OPTIONS` には認証なしで答える）。
- 届くのは tailnet の中だけ。スマホでは Tailscale をつないでおく（iPhone は「オンデマンド」で常につなげる）。
  - つながっていないあいだも、モバイル版は手元の控えで表示し、操作はためておく。つながったら送る。

### 控え（restic）

- 1 時間ごとに、`/mnt/nonnon10/Documents/` を restic で控える。
  - 中身が同じ部分は一度しか持たない（差分）。圧縮もする。変わっていなければ、ほとんど場所を取らない。
  - 古い控えは消す：1 時間ごとを 24、日ごとを 7、週ごとを 4、月ごとを 6 残す（`restic forget --prune`）。
  - 1 日に一度でなく 1 時間ごとにするのは、数分のうちに上書きされた註も、なるべく拾えるようにするため（下の「Remotely Save とのぶつかり」）。
- 控えの置き場所は `/mnt/nonnon10/backup/`。
  - 同期の取り違えで消えたファイルは戻せる。SSD そのものが壊れたときは戻せないので、気になるなら、あとで別の所（PC など）にも写す。
- systemd のタイマーで動かす。

### はじめの手順

1. 外づけ SSD を `/mnt/nonnon10/` につなぎ、起動のたびに自動でつながるようにする（`/etc/fstab`）。
2. Tailscale の HTTPS 証明書を使えるようにする（管理画面で MagicDNS と HTTPS を有効に）。
3. PC の vault（`~/Documents`）を `/mnt/nonnon10/Documents/` に一度まるごと写す（`rsync`）。
4. WebDAV（Apache の mod_dav、Obsidian 用の利用者）を立て、`tailscale serve` で `https://niiinonno-raspberry.<tailnet>.ts.net/dav/` に出す。
5. PC の Obsidian に Remotely Save を入れて同期する。最初の同期で何も消えないことを確かめる。
6. iPhone の Obsidian に Remotely Save を入れ、新しく同期を始める。
7. restic の控えを動かす。
8. しばらく使って、iPhone の同期が安定していることを確かめる。ここまではコードを書かない。
9. モバイル版用の利用者と入口（CORS）を足す。

### Remotely Save の設定

- 同期の先：`https://niiinonno-raspberry.<tailnet>.ts.net/dav/`（Obsidian 用の利用者）。
- 同期のとき：Obsidian を開いたとき、一定の間隔（1 分）、保存したあと少ししてから（その設定がある版なら）。
- ぶつかったとき：入れる版で選べる方法を確かめる（下の「ぶつかったとき」）。

## シートの側

### 註ノートを探す（索引）

ページの URI から、それを `uris:` に持つ註ノートを探す必要がある。
ノートのファイル名はタイトルから付くので、URI からは直接わからない。

- `obsidiannot/` の一覧を `PROPFIND`（Depth: 1。下のフォルダは一つずつ）で取る。一度の要求で、全部のノートの名前と版（ETag）がわかる。
- 版が変わったノートだけを `GET` し、frontmatter の `uris:` を読んで索引（URI → ノートのパス）を直す。
- 索引は、サイトの保存領域の IndexedDB に置く（ノートのパス・版・URI の一覧）。
- ページを開いたときに一覧を取り直す。続けて開いたときは 30 秒ほど使い回す。
- **共有の索引ファイル** `obsidiannot/.obsidiannot-index.json` も置く。
  - 中身はサイトの索引と同じ（パス・版・URI）。新しいサイトでは、まずこれを読む。版が合うノートは読み直さずに済むので、初めてのサイトでも全部のノートを落とさずに済む。
  - ただの控えで、正しいのはいつも md のほう。消してもよく、なければ作り直す。ドットで始まるので、Obsidian には出ない。
  - 書くときは `If-Match` を付ける。断られたら書かない（次の機会でよい）。

### スタイル

- タグ別のスタイルは、プラグインの設定 `.obsidian/plugins/niiinonno-a08/data.json` の `stylesYaml` から読む。
- 版（ETag）が変わったときだけ読み直し、IndexedDB に控える。読めないときは既定のスタイル。
- テーマの色：プラグインが、Obsidian のテーマの色（今の明るい・暗いのほう）を `.obsidian/plugins/niiinonno-a08/theme.json` に書く（変わったときだけ）。シートはそれを読み、背景・文字・アクセント・タグの色を合わせる。テーマの CSS 一式までは持ってこない。
- 下線・打ち消し線：iOS のブラウザ・Safari（WebKit）は `::highlight()` の `text-decoration` を描かない（WebKit の既知の問題。Android の Chrome では描く）。WebKit が直るまで、WebKit では線を、線の色を淡くした背景色（`color-mix(in srgb, 線の色 22%, transparent)`。もとから背景色があればそれ）に置き換える（core の `buildWebKitHighlightCss`）。線を重ねた要素で自前で描く方法も試したが、スクロールに遅れて付いていくので見づらく、やめた。`text-shadow` も WebKit の `::highlight()` では描かれない。

### 読む

- ページの URI のうち、http(s) はページと同じオリジンのものだけを使う（ほかのサイトの註の引用を、別のサイトに読ませないように）。DOI などの URL でない識別子は使う。
- 索引で見つかったノートを `GET` し、`parseNote` で註とコメントを取り出す。
- ノートの中身（版つき）は IndexedDB にも控え、つながらないときはそれを表示する。
- ページの側に渡すのは、今までどおり id・selector・ハイライト名だけ。

### 開いているあいだの取り込み

- 15 秒ごと（画面が見えているときだけ）に、このページのノートの版を確かめる（`If-None-Match` を付けた `GET`。変わっていなければ 304 で中身は来ない）。変わっていれば読み直して描き直す。
- 一覧（`PROPFIND`）の取り直しは 60 秒おき。このページの新しいノート（PC で作られたものなど）は、これで見つける。
- 画面に戻ったとき、シートを開いたときにも確かめる。

### 書く

操作（作る・コメントを書き換える・消す）は、ノートの文字列への変換として行う。本体と同じ関数を使う。

| 操作 | 変換（core） |
|---|---|
| 註を作る（既にノートがある） | `insertAnnotation`。URI が `uris:` になければ frontmatter に足す（本体と同じ） |
| 註を作る（ノートがない） | `createNoteContent` で新しいノートを作り、`insertAnnotation` |
| コメントを書き換える | `replaceComment` |
| 消す | `removeAnnotation` |

- この四つは core にあり、本体の `NoteService` も同じものを呼ぶ（本体とモバイル版で同じ結果になる）。
- 照は、コメントが空の註として作る（本体と同じブロック）。ブロック ID（`^xxxx`）は、本体と同じく全部の註に付ける（あとからリンクで参照できるように。core の `insertAnnotation`）。
- 新しいノートのファイル名は、本体と同じく `fileNameFromTitle`。同じ名前があれば、本体と同じ規則で番号を付ける。

### ぶつかったとき

WebDAV の条件付きの書き込みで、ほかの端末の書き込みを消さないようにする。

1. 書く前に、そのノートを読み、版（ETag）を覚える。
2. 変換した文字列を `PUT` する。`If-Match: <ETag>` を付ける（新しいノートは `If-None-Match: *`）。
3. その間にほかが書いていれば、断られる（412）。そのときは読み直して、同じ操作をもう一度変換して書く。
   - 操作は「この id の註を足す／このコメントにする／この id を消す」なので、読み直した文字列にそのまま当て直せる。
   - 当て直す先に、その id がもうない（ほかで消された）ときは、その操作は捨てる。
4. 新しいノートの名前が既にあるとき（412）は、そのノートの `uris:` を見て、同じページなら足し込み、別のページなら番号を付けた名前にする。

モバイル版どうし（別のサイト・別の端末のシート）は、これで消し合わない。

### Remotely Save とのぶつかり

Remotely Save はラズパイに条件付きで書かない。前の同期のあとで、手元とラズパイの両方で同じファイルが変わっていると、ファイルごとにどちらか一方を残す（設定による。新しいほうを残すのが普通）。残らなかったほうの変更は、その端末からもラズパイからも消える。

起こりうる場面（想定：空いた時間にモバイル版、落ちついてから PC。同時には触らないが、数分のうちに同じノートを触ることはある）：

| 場面 | 何が消えるか |
|---|---|
| モバイル版で註を足した数分後、まだ同期していない PC で、同じページに註を足す（拡張版）・同じノートを編輯する | 新しいほうを残すと、モバイル版の註が消える |
| 逆に、PC で書いてまだ上げていないうちに、モバイル版で同じノートに書く | PC の同期がそのあとなら、モバイル版の註が消える。PC 側が古いと見なされれば、PC の変更が消える |
| iPhone の Obsidian アプリを、しばらく閉じていたあとで開き、同期が済む前にそのノートのプロパティを直す | アプリの手元が古いので、モバイル版の註かプロパティの直しのどちらかが消える。iPhone のアプリは開いているあいだしか同期しないので、いちばん起こりやすい |
| 同じページの註ノートが、まだどこにもないとき、モバイル版と PC の両方で作る | 同じ名前なら上と同じ（一方が消える）。タイトルが違えば、同じ URI のノートが二つできる |
| PC でノートを消した・名前を変えたのを上げる前に、モバイル版がそのノートに書く | 消したノートが戻る、または古い名前のノートが残る |

- 消えるのはファイルの中の一部ではなく、片方の端末での変更のまとまり（そのノートの、前の同期からあとの変更）。
- 気づきにくい。消えた側に知らせが出ない。

減らし方：

- **同期の設定**：開いたとき・1 分ごと・保存のあとに同期する。ぶつかったときの扱いは入れる版で確かめ、md を混ぜる方法があればそれを選ぶ。
- **習慣**：モバイル版を使ったあとで PC・iPhone の Obsidian で註ノートを触るときは、先に手で同期する（Remotely Save のボタン）。iPhone のアプリは、開いてすぐに直さない。
- **控え**：restic を 1 時間ごとにする。消えた註は、そこから戻せる（1 時間のうちに書かれ、上書きされたものは拾えないことがある）。

### つながらないとき

- 操作は IndexedDB に「送っていない操作」としてため、手元の控え（ノートの中身）にも当てて、すぐ表示に反映する。
- 次にページを開いたときか、シートを開いたときに、たまった操作を順に送る（上の手順）。
- 送っていない操作があるときは、右下のボタンと選単に小さな印を出す。

### ログイン（Hypothesis 式）

vault の WebDAV の場所と、モバイル版用の利用者・パスワードを、シートのオリジンの**直接開いたときの保存領域**（ファーストパーティ）に一度だけ入れ、各サイトのシートにはボタンで渡す。

1. まだ鍵がないサイトのシートでは、選単に「ログイン」を出す（送っていない操作がたまっているときは、一部・全部の画面にも小さく出す）。
2. 押すと、シートの置き場所の `login.html` を小さなウィンドウで開く（`window.open`）。
3. `login.html` は、ファーストパーティの保存領域に鍵があるか見る。
   - あれば、聞かずに次へ。
   - なければ、Remotely Save と同じ「同期の先の URL」と「vault 名」、利用者・パスワードを聞き、試しに一覧を取ってみて、通れば保存する。vault は Remotely Save と同じく「同期の先 / vault 名 /」（入口を Remotely Save と一つにするため）。
4. `login.html` が、開いたシートへ `postMessage` で鍵を渡し（宛先は自分のオリジンに限る）、閉じる。
5. シートは鍵を IndexedDB にしまい、同期を始める。

- 入力するのは初めの一回だけ。新しいサイトでは、ボタンを押すだけで済む。
- Safari がサイトの保存領域を消しても、ボタンを押せば戻る。
- ページの側（page.js）は鍵に触れない。
- `login.html` には「ログアウト」（ファーストパーティの鍵を消す）も置く。各サイトのシートの選単にも「ログアウト」を置く。
- 鍵はモバイル版用の利用者なので、漏れたらその利用者だけを消せばよい。ただし触れる範囲は vault 全体。

### 置き場所（シートの配信）

- シートと bookmarklet の登録ページ（と `login.html`）は、静的なファイルの置き場所から配る。GitHub Pages を使う（リポジトリは公開されている）。
  - GitHub Actions で `packages/mobile/dist/` を上げる。
  - `https://niiinonno.github.io/a08/`。`.github/workflows/pages.yml` が、`main` の `packages/mobile`・`packages/core` が変わるたびに上げる。
  - 置き場所には鍵も vault の場所も入れない（ログインで聞く）。
- シートのオリジン（github.io）と WebDAV のオリジンが違うので、WebDAV は CORS の返事をする（「試作」を見る）。
- オリジンが変わると、前のオリジンにためた「送っていない操作」と鍵は引き継がれない。移る前に同期を済ませておく。

## 本体の側の変更

- `NoteService` の註を作る・コメントの書き換え・削除の文字列の変換を core に移した（`insertAnnotation`・`replaceComment`・`removeAnnotation`。振る舞いは変えない）。`dedupeUris` も core へ。
- それ以外はなし。Obsidian プラグインも拡張版も、今までどおり手元の vault に書き、Remotely Save がラズパイへ上げる。

## 試作（PC の niiinonno-blue で）

ラズパイの前に、この PC を置き場所にして試す。

- vault は本物の `~/Documents`（初めは写し `~/obsidiannot-test/` で確かめた）。
- WebDAV：Apache を利用者の権限で動かす。
  - 設定は `~/.config/obsidiannot-dav/httpd.conf`（`127.0.0.1:8091`）。
  - vault は `/dav/vaults/Documents/` の一つだけ。Remotely Save（同期の先 `/dav/vaults/`・vault 名 `Documents`）もモバイル版も、ここを読み書きする。`/dav/vaults/` の一覧に出すため、空のフォルダを置き、Alias で vault に向けている。
  - ETag は、ふつうは大きさと時刻（Remotely Save が一覧を取るたびに vault 全体を読まないように）。モバイル版が条件付きで読み書きする `obsidiannot/` とプラグインのフォルダだけ、中身から作る `FileETag Digest`（書いた直後でも弱い ETag にならないように）。
  - `ServerName` を外から見える名前にする（`tailscale serve` の後ろで、MOVE・COPY の Destination を自分のものと認めるため）。
  - CORS：`/dav/vaults` に mod_headers で `Access-Control-Allow-Origin: https://niiinonno.github.io` などを足し、ETag を読ませる。下見（`OPTIONS`）は認証なしで通す（`Require method OPTIONS`）。
  - 利用者は `~/.config/obsidiannot-dav/htpasswd`。
  - systemd のユーザー単位 `obsidiannot-dav.service` で動かす。
- 入口：`tailscale serve` で `https://niiinonno-blue.<tailnet>.ts.net/dav` を Apache へ。
  - 初めはシートなども同じ ts.net の `/` から配っていた（同じオリジンなので CORS が要らなかった）。今は GitHub Pages から配る。
- PC の Obsidian は、vault を手元に持っているので Remotely Save は要らない。
- 確かめたこと（Playwright。2524 個の註ノートの写しで）：
  - ログイン（ポップアップ）。
  - 註を作る（新しいノート）。PUT の途中でほかが書いても、読み直して当て直す（412）。註以外の部分は残る。
  - つながらないときの操作をためて、あとで送る。編輯・削除。
  - 初めてのサイトでの同期は、共有の索引があれば 0.6 秒ほど。

## 段階

1. **ラズパイの土台**：外づけ SSD、vault、WebDAV（Obsidian 用の利用者）、Remotely Save（PC・iPhone）、restic。コードは書かない。
2. **モバイル版の入口**：モバイル版用の利用者、CORS。
3. **core の整理**：コメントの書き換え・削除の文字列の変換を core に移す。テストはそのまま通ること。
4. **シート**：索引・スタイル・読む・書く（条件付きの書き込みと当て直し）・送っていない操作。`login.html` とログインのボタン。
5. **配信**：GitHub Pages に上げる。bookmarklet をそこに向ける。

## 決めておくこと・確かめること

- **Android の Chrome の Local Network Access**：公開のオリジン（github.io）から tailnet の内の住所（100.x、`100.64.0.0/10` は「ローカル」）への読み書きは、許しがないと止まる（「Failed to fetch」）。シートの iframe に `allow="local-network-access; local-network"` で許しを渡し、サイトごとに初めの一回、Chrome に聞かせる。サイトが Permissions-Policy でこれを禁じていると使えない。だめなら、シートを WebDAV と同じ所（ts.net）から配るのに戻す。
- **Remotely Save のぶつかったときの扱い**：md を混ぜる方法があるか、入れる版で確かめる。
- **SSD のつなぎ方**：ファイルシステム（ext4 がよい）と、起動のたびに自動でつながるか。
