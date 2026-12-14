/**
 * ログイン（login.html）。シートのメニューの「ログイン」から小さなウィンドウで開く（docs/sync.md「ログイン」）。
 *
 * - 鍵（vault の WebDAV の場所・利用者・パスワード）は、ここを直接開いたときの保存領域（ファーストパーティ）に置く
 * - 場所は Remotely Save と同じく「同期の先の URL」と「vault 名」で聞く（vault は「同期の先 / vault 名 /」）
 * - 鍵があれば聞かずに、開いたシート（同じオリジン）へ postMessage で渡して閉じる
 * - なければ聞いて、試しに一覧を取り、通れば保存して渡す
 * - 直接開いたときは、ログアウト（鍵を消す）ができる
 */
import { uiThemeCss } from '@a08/core';
import { list, vaultBase, type Credentials } from '../sheet/dav.ts';

const KEY = 'obsidiannot-cred';
const LOGIN_MESSAGE = 'obsidiannot-login';

function load(): Credentials | null {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Credentials | null;
    return c && typeof c.base === 'string' && typeof c.user === 'string' && typeof c.pass === 'string' ? c : null;
  } catch {
    return null;
  }
}

function save(c: Credentials) {
  localStorage.setItem(KEY, JSON.stringify(c));
}

/** 開いたシートへ鍵を渡す。渡せたら true */
function hand(c: Credentials): boolean {
  const o = window.opener as Window | null;
  if (!o) return false;
  o.postMessage({ type: LOGIN_MESSAGE, cred: c }, location.origin);
  return true;
}

const style = document.createElement('style');
style.textContent = `
${uiThemeCss(':root')}
* { box-sizing: border-box; }
body { margin: 0; padding: 20px 16px; font: 16px/1.6 var(--on-font); color: var(--on-fg); background: var(--on-bg); }
h1 { font-size: 18px; margin: 0 0 12px; }
label { display: block; margin: 12px 0 4px; font-size: 14px; color: var(--on-muted); }
input { width: 100%; font: inherit; padding: 8px 10px; color: inherit; background: var(--on-bg2); border: 1px solid var(--on-border); border-radius: 8px; }
button { font: inherit; margin-top: 16px; padding: 10px 16px; border: none; border-radius: 10px; background: var(--on-accent); color: var(--on-accent-fg); cursor: pointer; }
button.plain { background: transparent; color: var(--on-fg); border: 1px solid var(--on-border); }
p { color: var(--on-muted); font-size: 14px; }
.error { color: var(--on-danger); }
`;
document.head.append(style);

function done(text: string) {
  document.body.innerHTML = `<h1>黒曜伝</h1><p></p>`;
  document.querySelector('p')!.textContent = text;
  setTimeout(() => window.close(), 400);
}

function showLoggedIn(c: Credentials) {
  document.body.innerHTML = `<h1>黒曜伝</h1><p class="who"></p><button class="plain" type="button">ログアウト</button>`;
  document.querySelector('.who')!.textContent = `${c.user} として ${c.base} にログインしています。`;
  document.querySelector('button')!.addEventListener('click', () => {
    localStorage.removeItem(KEY);
    showForm();
  });
}

function showForm() {
  document.body.innerHTML = `
<h1>黒曜伝にログイン</h1>
<p>Remotely Save と同じ「同期の先の URL」と「vault 名」、モバイル版用の利用者名・パスワードを入れてください。初めの一回だけです。</p>
<form>
  <label for="server">同期の先の URL（WebDAV）</label><input id="server" name="server" type="url" required autocomplete="url" placeholder="https://….ts.net/dav/vaults/">
  <label for="vault">vault 名</label><input id="vault" name="vault" required autocapitalize="off">
  <label for="user">利用者名</label><input id="user" name="user" required autocomplete="username" autocapitalize="off">
  <label for="pass">パスワード</label><input id="pass" name="pass" type="password" required autocomplete="current-password">
  <button type="submit">ログイン</button>
  <p class="error" hidden></p>
</form>`;
  const form = document.querySelector('form')!;
  const err = document.querySelector<HTMLParagraphElement>('.error')!;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    err.hidden = true;
    const fd = new FormData(form);
    let c: Credentials;
    try {
      c = { base: vaultBase(String(fd.get('server')), String(fd.get('vault'))), user: String(fd.get('user')), pass: String(fd.get('pass')) };
      // 試しに vault の根の一覧を取ってみる
      await list(c, '');
    } catch (ex) {
      err.textContent = ex instanceof Error ? ex.message : String(ex);
      err.hidden = false;
      return;
    }
    save(c);
    if (hand(c)) done('ログインしました。この画面は閉じます。');
    else showLoggedIn(c);
  });
}

const cred = load();
if (cred && hand(cred)) done('ログインしています。この画面は閉じます。');
else if (cred) showLoggedIn(cred);
else showForm();
