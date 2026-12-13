/**
 * シート（sheet.html）。ページとは別のオリジンから配る iframe で、下から出る画面。
 *
 * - 入力欄・註の表示・一覧をここに置く。コメントとタグはページの側に渡さない
 * - 註の保存もここ（vault の註ノートを WebDAV で読み書きする。手元の控えは IndexedDB。store.ts）
 * - 消す・書き換えるのは、ここの画面からだけ
 */
import {
  DEFAULT_STYLES,
  buildHighlightCss,
  buildWebKitHighlightCss,
  clampQuote,
  displayQuote,
  handleQuoteMoreClick,
  highlightName,
  obsidianThemeCss,
  quoteOf,
  styleIndicesForTags,
  type Selector,
  type TextPositionSelector,
} from '@a08/core';
import { DEFAULT_IGNORE_SELECTORS } from '@a08/core/anchoring';
import { iconHtml } from '../icons.ts';
import {
  HELLO,
  PROTOCOL_VERSION,
  type HighlightStyles,
  type Notice,
  type OpenResult,
  type PageAnnotation,
  type PageRef,
  type Reply,
  type Request,
  type RequestMap,
  type SheetMode,
  type SheetSize,
} from '../protocol.ts';
import { SHEET_CSS } from './css.ts';
import { Store, type Annotation } from './store.ts';

const QUOTE_LINES = 3;
const styles = () => store?.styles ?? DEFAULT_STYLES;
/** ページに渡したスタイルの CSS（変わったときだけ送り直す） */
let sentCss = '';

/** 編輯中の註。id が null なら新しい註 */
type Editing = {
  id: string | null;
  selector: Selector[];
  page: PageRef;
  /** どこから入ったか（確定・キャンセル・削除の後に戻る先を決める） */
  from: 'new' | 'view' | 'list';
  original: string;
  confirmDelete: boolean;
};

const state = {
  page: null as PageRef | null,
  items: [] as Annotation[],
  mode: 'closed' as SheetMode,
  size: 'small' as SheetSize,
  edit: null as Editing | null,
  /** 一部（view）で出している註 */
  viewIds: [] as string[],
  /** ページの中に見つからなかった註 */
  missing: new Set<string>(),
};

let port: MessagePort | null = null;
let store: Store | null = null;

function notify(n: Notice) {
  port?.postMessage(n);
}

// ---------------------------------------------------------------- ページの側に渡す形

function namesFor(a: Annotation): string[] {
  const idx = styleIndicesForTags(styles(), a.tags);
  return idx.length ? idx.map(i => highlightName(i)) : [highlightName('default')];
}

const toPage = (a: Annotation): PageAnnotation => ({ id: a.id, selector: a.selector, source: a.source, names: namesFor(a) });

/** ページに渡すスタイルの CSS と、UI の色（変わったかを比べるため、まとめて一つの文字列にもする） */
function currentLook() {
  const st = styles();
  const css = buildHighlightCss(st);
  const ui = obsidianThemeCss(':host', store?.theme);
  return { st, css, ui, key: `${css}\n${ui}` };
}

function stylesForPage(): HighlightStyles {
  const { st, css, ui, key } = currentLook();
  sentCss = key;
  themeStyle.textContent = obsidianThemeCss(':root', store?.theme);
  return { css, tagCount: st.tags.length, ui, cssWebKit: buildWebKitHighlightCss(st) };
}

async function reload() {
  state.items = state.page && store ? await store.forPage(state.page) : [];
  const restyle = currentLook().key !== sentCss;
  notify({ type: 'changed', annotations: state.items.map(toPage), ...(restyle ? { styles: stylesForPage() } : {}) });
  // 一部・全部を出しているなら、すぐ描き直す（編輯中は入力を消さないように触らない）
  if (state.mode === 'view' || state.mode === 'list') render();
}

// ---------------------------------------------------------------- 画面

const style = document.createElement('style');
style.textContent = SHEET_CSS;
/** Obsidian のテーマの色（あとから上書きするので、別の style にする） */
const themeStyle = document.createElement('style');
document.head.append(style, themeStyle);
document.body.innerHTML = `
<div id="sheet">
  <header>
    <div class="grip-area"><div class="grip" aria-hidden="true"></div></div>
    <div class="bar">
      <button class="b-close icon" aria-label="閉じる">${iconHtml('x')}</button>
      <button class="b-back icon" aria-label="もどる">${iconHtml('arrow-left')}</button>
      <h1></h1>
      <button class="b-list icon" aria-label="このページの註">${iconHtml('list')}</button>
      <button class="b-menu icon" aria-label="メニュー">${iconHtml('menu')}</button>
    </div>
  </header>
  <main><div id="content"></div></main>
  <div class="dialog" role="alertdialog" aria-modal="true" hidden>
    <p>書きかけのコメントは保存されません。</p>
    <div class="row"><button class="b-keep" type="button">編輯を続ける</button><button class="b-discard danger" type="button">破棄する</button></div>
  </div>
</div>`;
const $ = <T extends Element>(sel: string) => document.querySelector(sel) as T;
const header = $<HTMLElement>('header');
const title = $<HTMLHeadingElement>('h1');
const main = $<HTMLElement>('main');
const content = $<HTMLDivElement>('#content');
const dialog = $<HTMLDivElement>('.dialog');

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(cls: string, label: string, iconName?: Parameters<typeof iconHtml>[0], text?: string): HTMLButtonElement {
  const b = el('button', cls);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  if (iconName) b.innerHTML = iconHtml(iconName);
  if (text) b.append(el('span', '', text));
  return b;
}

function quoteEl(selector: Selector[]): HTMLElement {
  const q = el('blockquote', 'obsidiannot-quote', displayQuote(quoteOf({ selector })));
  clampQuote(q, QUOTE_LINES);
  return q;
}

/** コメントを、タグに色を付けて出す（HTML としては読まない） */
function commentEl(text: string): HTMLElement {
  const d = el('div', 'comment');
  let last = 0;
  for (const m of text.matchAll(/(^|\s)(#[\p{L}\p{N}\p{M}_\-/]+)/gu)) {
    const start = m.index! + m[1].length;
    d.append(text.slice(last, start), el('span', 'tag', m[2]));
    last = start + m[2].length;
  }
  d.append(text.slice(last));
  return d;
}

function position(a: Annotation): number {
  const p = a.selector.find((s): s is TextPositionSelector => s.type === 'TextPositionSelector');
  return p?.start ?? Number.MAX_SAFE_INTEGER;
}

/** 註文。押すと参照、二度押すと編輯 */
function card(a: Annotation): HTMLElement {
  const c = el('article', 'card');
  c.dataset.id = a.id;
  const meta = el('div', 'meta');
  meta.append(el('span', 'date', a.created.slice(0, 10)));
  if (state.missing.has(a.id)) {
    c.classList.add('missing');
    meta.append(el('span', 'missing-note', 'ページの中に見つかりません'));
  }
  c.append(meta, quoteEl(a.selector));
  if (a.comment) c.append(commentEl(a.comment));
  return c;
}

function renderEdit() {
  const e = state.edit!;
  title.textContent = '';
  // form にしない（Chrome がキーボードの上に自動入力のバーを出さないように）
  const form = el('div', 'editor');
  form.append(quoteEl(e.selector));
  const ta = el('textarea');
  ta.placeholder = 'コメント（#タグ）';
  ta.value = e.original;
  ta.rows = 3;
  ta.enterKeyHint = 'enter';
  form.append(ta);
  // 確定はキーボードに近い下に置く
  const row = el('div', 'row');
  if (e.confirmDelete) {
    row.append(el('span', 'ask', 'この註を削除しますか'), el('span', 'spacer'), button('b-delete-no', 'やめる', undefined, 'やめる'), button('b-delete-yes danger', '削除する', 'trash-2', '削除する'));
  } else {
    if (e.id) row.append(button('b-delete icon', '削除', 'trash-2'));
    row.append(el('span', 'spacer'));
    const save = button('b-save icon primary', '保存', 'check');
    row.append(save);
  }
  form.append(row);
  content.append(form);
}

function render() {
  content.replaceChildren();
  document.body.dataset.mode = state.mode;
  document.body.dataset.size = state.size;
  const byId = new Map(state.items.map(a => [a.id, a]));
  switch (state.mode) {
    case 'edit': {
      renderEdit();
      // 外の操作に続けてのフォーカスでは、iOS はキーボードを出さない。そのときは入力欄を押してもらう
      if (!state.edit?.confirmDelete) content.querySelector('textarea')?.focus({ preventScroll: true });
      break;
    }
    case 'view': {
      const list = state.viewIds.map(id => byId.get(id)).filter((a): a is Annotation => Boolean(a));
      if (!list.length) {
        go('closed');
        return;
      }
      title.textContent = list.length > 1 ? `${list.length} 件` : '';
      for (const a of list) content.append(card(a));
      break;
    }
    case 'list': {
      const found = state.items.filter(a => !state.missing.has(a.id)).sort((a, b) => position(a) - position(b));
      const missing = state.items.filter(a => state.missing.has(a.id));
      title.textContent = `このページの註 ${state.items.length} 件`;
      if (store && !store.status().loggedIn) {
        // ログインしていなければ、vault の註は読めない。この端末のこのサイトで付けた註だけが出る
        const box = el('div', 'notice');
        box.append(
          el('p', '', 'ログインしていないので、vault の註を読めません。ここで付けた註は、ログインすると vault に送ります。'),
          button('b-login item', 'ログイン', 'log-in', 'ログイン'),
        );
        content.append(box);
      } else if (!state.items.length) content.append(el('p', 'empty', '文字列を選んで「註」か「照」を押すと、ここに並びます。'));
      for (const a of [...found, ...missing]) content.append(card(a));
      break;
    }
    case 'menu': {
      title.textContent = 'メニュー';
      const st = store?.status();
      if (st?.loggedIn) {
        const line = st.error
          ? `同期できません: ${st.error}`
          : st.syncing
            ? '同期しています…'
            : st.pending
              ? `送っていない操作が ${st.pending} 件あります`
              : '同期済み';
        content.append(
          el('p', st.error ? 'status error' : 'status', line),
          button('b-sync item', '今すぐ同期', 'refresh-cw', '今すぐ同期'),
          button('b-logout item', 'ログアウト', 'cloud-off', 'ログアウト'),
        );
      } else {
        content.append(
          el('p', 'status', st?.pending ? `ログインしていません。送っていない操作が ${st.pending} 件あります` : 'ログインしていません。註はこの端末のこのサイトにだけ残ります'),
          button('b-login item', 'ログイン', 'log-in', 'ログイン'),
        );
      }
      content.append(button('b-quit item', '黒曜伝を終了', 'log-out', '黒曜伝を終了'));
      break;
    }
    case 'closed':
      break;
  }
  reportSize();
}

/**
 * 小表示の高さの上限（iframe の高さに対する割合）。
 * 編輯には上限を設けない（キーボードが出て iframe が低くなっても、保存の行まで見えるように）
 */
const SMALL_MAX = 0.45;
const sheetEl = $<HTMLDivElement>('#sheet');

/**
 * 見せる高さを決めて、ページの側に知らせる。
 * iframe の高さは変えない（大表示の高さのまま）。ページの側は iframe を下へずらして、上からこの高さだけを見せる
 */
function reportSize() {
  let height = 0;
  if (state.mode !== 'closed') {
    const full = innerHeight;
    if (state.size === 'full') {
      height = full;
    } else {
      // 上端の線（border）の分も足す
      const border = sheetEl.offsetHeight - sheetEl.clientHeight;
      const natural = Math.ceil(header.offsetHeight + content.offsetHeight + border);
      height = Math.min(natural, state.mode === 'edit' ? full : Math.floor(full * SMALL_MAX));
    }
  }
  // 閉じるときは、下へ引っ込みきるまで今の高さのまま見せておく
  if (height) sheetEl.style.height = `${height}px`;
  notify({ type: 'sheet', mode: state.mode, height });
}
new ResizeObserver(() => reportSize()).observe(content);
addEventListener('resize', () => reportSize());

// ---------------------------------------------------------------- 状態の移り変わり

/** 状態を変える。一部（view）は大表示にしない */
function go(mode: SheetMode, size: SheetSize = 'small') {
  const leavingNew = state.mode === 'edit' && state.edit?.id === null && mode !== 'edit';
  if (leavingNew) notify({ type: 'draft', selector: null });
  if (mode !== 'edit') state.edit = null;
  // 閉じていたのを開くときは、サーバー側の変更がないか見る
  if (state.mode === 'closed' && (mode === 'list' || mode === 'view')) void poll();
  state.mode = mode;
  state.size = mode === 'view' || mode === 'closed' ? 'small' : size;
  hideDialog();
  main.scrollTop = 0;
  render();
}

function setSize(size: SheetSize) {
  if (state.size === size || state.mode === 'view' || state.mode === 'closed') return;
  state.size = size;
  document.body.dataset.size = size;
  reportSize();
}

function editText(): string {
  return content.querySelector('textarea')?.value ?? '';
}

function dirty(): boolean {
  return state.mode === 'edit' && !!state.edit && editText().trim() !== state.edit.original.trim();
}

let pending: (() => void) | null = null;
/** 書きかけが失われる移り変わりの前に確かめる（明示的なキャンセルは除く） */
function guard(action: () => void) {
  if (!dirty()) return action();
  pending = action;
  dialog.hidden = false;
  if (state.size === 'small') reportSize();
}
function hideDialog() {
  dialog.hidden = true;
  pending = null;
}
dialog.addEventListener('click', e => {
  const b = (e.target as Element).closest('button');
  if (!b) return;
  const action = pending;
  hideDialog();
  if (b.classList.contains('b-discard')) action?.();
});

function startEdit(a: Annotation, from: 'view' | 'list') {
  if (!state.page) return;
  const size = state.size;
  state.edit = { id: a.id, selector: a.selector, page: state.page, from, original: a.comment, confirmDelete: false };
  go('edit', from === 'list' ? size : 'small');
}

/** 編輯を終える。戻る先は、入った所と今の大きさで決まる */
function leaveEdit(how: 'save' | 'cancel' | 'delete', savedId?: string) {
  const e = state.edit;
  if (!e) return go('closed');
  if (state.size === 'full') return go('list', 'full');
  if (e.from === 'list') return go('list', 'small');
  if (how === 'delete' || (how === 'cancel' && e.from === 'new')) return go('closed');
  if (e.from === 'new' && savedId) state.viewIds = [savedId];
  go('view');
}

async function save() {
  const e = state.edit;
  if (!store || !e) return;
  const text = editText();
  try {
    if (e.id) {
      const a = state.items.find(x => x.id === e.id);
      if (!a) throw new Error('註が見つかりません');
      await store.update(a, text);
      await reload();
      leaveEdit('save');
    } else {
      const a = await store.create(e.page, e.selector, text);
      await reload();
      notify({ type: 'toast', text: '註を保存しました' });
      leaveEdit('save', a.id);
    }
  } catch (err) {
    notify({ type: 'toast', text: `保存できません: ${err instanceof Error ? err.message : String(err)}`, error: true });
  }
}

async function remove() {
  const e = state.edit;
  const a = state.items.find(x => x.id === e?.id);
  if (!store || !e?.id || !a) return;
  await store.remove(a);
  state.viewIds = state.viewIds.filter(x => x !== e.id);
  await reload();
  notify({ type: 'toast', text: '註を削除しました' });
  leaveEdit('delete');
}

function swipeUp() {
  if (state.mode === 'view') go('list', 'full');
  else setSize('full');
}

function swipeDown() {
  if (state.size === 'full') setSize('small');
  else guard(() => go('closed'));
}

// ---------------------------------------------------------------- 操作


content.addEventListener('keydown', e => {
  if (!(e.target instanceof HTMLTextAreaElement)) return;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    void save();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    leaveEdit('cancel');
  }
});

/** 註文を一度押したら参照、二度押したら編輯。全部の大表示で一度だけなら、少し待ってから小表示に */
const DOUBLE_TAP_MS = 250;
let lastTap: { id: string; t: number } | null = null;
let shrinkTimer: ReturnType<typeof setTimeout> | undefined;

content.addEventListener('click', e => {
  if (handleQuoteMoreClick(e.target)) {
    reportSize();
    return;
  }
  const t = e.target as Element;
  const b = t.closest('button');
  if (b) {
    if (b.classList.contains('b-quit')) return notify({ type: 'quit' });
    if (b.classList.contains('b-login')) return startLogin();
    if (b.classList.contains('b-logout')) {
      void store?.logout();
      notify({ type: 'toast', text: 'このサイトからログアウトしました' });
      return;
    }
    if (b.classList.contains('b-sync')) return void store?.sync(true);
    if (b.classList.contains('b-save')) return void save();
    if (b.classList.contains('b-delete') && state.edit) {
      state.edit.original = editText();
      state.edit.confirmDelete = true;
      return render();
    }
    if (b.classList.contains('b-delete-no') && state.edit) {
      state.edit.confirmDelete = false;
      return render();
    }
    if (b.classList.contains('b-delete-yes')) return void remove();
    return;
  }
  const c = t.closest<HTMLElement>('.card');
  const id = c?.dataset.id;
  const a = id ? state.items.find(x => x.id === id) : undefined;
  if (!a || (state.mode !== 'view' && state.mode !== 'list')) return;
  const now = e.timeStamp;
  if (lastTap && lastTap.id === a.id && now - lastTap.t < DOUBLE_TAP_MS) {
    lastTap = null;
    clearTimeout(shrinkTimer);
    startEdit(a, state.mode === 'view' ? 'view' : 'list');
    return;
  }
  lastTap = { id: a.id, t: now };
  if (!state.missing.has(a.id)) notify({ type: 'focus', id: a.id });
  if (state.mode === 'list' && state.size === 'full') {
    clearTimeout(shrinkTimer);
    shrinkTimer = setTimeout(() => {
      if (state.mode === 'list') setSize('small');
    }, DOUBLE_TAP_MS);
  }
});

header.addEventListener('click', e => {
  const b = (e.target as Element).closest('button');
  if (!b) return;
  if (b.classList.contains('b-close')) {
    if (state.mode === 'edit') leaveEdit('cancel');
    else go('closed');
  } else if (b.classList.contains('b-list')) {
    go('list', 'small');
  } else if (b.classList.contains('b-menu')) {
    go('menu', state.size);
  } else if (b.classList.contains('b-back')) {
    go('list', state.size);
  }
});

// 上端を上へ払うと大表示（一部なら全部の大表示）、下へ払うと小表示（小表示なら最小）
let drag: { y: number; t: number; grip: boolean } | null = null;
header.addEventListener('pointerdown', e => {
  if ((e.target as Element).closest('button')) return;
  drag = { y: e.clientY, t: e.timeStamp, grip: Boolean((e.target as Element).closest('.grip-area')) };
  header.setPointerCapture(e.pointerId);
});
// 指が iframe の外へ出ても動くように、離すのを待たず、一定より動いた所で決める
header.addEventListener('pointermove', e => {
  if (!drag) return;
  const dy = e.clientY - drag.y;
  if (Math.abs(dy) < 30) return;
  drag = null;
  if (dy < 0) swipeUp();
  else swipeDown();
});
header.addEventListener('pointerup', () => (drag = null));
header.addEventListener('pointercancel', () => (drag = null));

// シートの中で、もう動かせない向きへ指を動かしたとき、ページがスクロールしないように
let touchY = 0;
document.addEventListener('touchstart', e => (touchY = e.touches[0]?.clientY ?? 0), { passive: true });
document.addEventListener(
  'touchmove',
  e => {
    const y = e.touches[0]?.clientY ?? touchY;
    const dy = y - touchY;
    touchY = y;
    if (e.touches.length > 1) return;
    for (let n = e.target as Element | null; n && n !== document.body; n = n.parentElement) {
      if (!(n instanceof HTMLElement) || n.scrollHeight <= n.clientHeight + 1) continue;
      const style = getComputedStyle(n).overflowY;
      if (style !== 'auto' && style !== 'scroll' && !(n instanceof HTMLTextAreaElement)) continue;
      if (dy > 0 && n.scrollTop > 0) return;
      if (dy < 0 && n.scrollTop + n.clientHeight < n.scrollHeight - 1) return;
    }
    if (e.cancelable) e.preventDefault();
  },
  { passive: false },
);

// ---------------------------------------------------------------- 要求の処理

type Params<T extends keyof RequestMap> = RequestMap[T]['params'];

async function handle(r: Request): Promise<unknown> {
  if (!store) throw new Error('つながっていません');
  switch (r.type) {
    case 'open': {
      const { page } = r.params as Params<'open'>;
      store.check(page);
      const moved = state.page?.url !== page.url;
      state.page = page;
      await store.whenReady();
      state.items = await store.forPage(page);
      void store.sync();
      // 編輯中なら、そのまま続けられるようにする（保存先は編輯を始めたページ）
      if (moved && state.mode !== 'closed' && state.mode !== 'edit') go('closed');
      return {
        annotations: state.items.map(toPage),
        styles: stylesForPage(),
        ignoreSelectors: DEFAULT_IGNORE_SELECTORS,
      } satisfies OpenResult;
    }
    case 'annotate': {
      const { page, selector } = r.params as Params<'annotate'>;
      store.check(page);
      if (!Array.isArray(selector) || !selector.length) throw new Error('selector が必要です');
      guard(() => {
        state.page = page;
        state.edit = { id: null, selector, page, from: 'new', original: '', confirmDelete: false };
        notify({ type: 'draft', selector });
        go('edit', 'small');
      });
      return null;
    }
    case 'shou': {
      const { page, selector } = r.params as Params<'shou'>;
      store.check(page);
      state.page = page;
      const a = await store.create(page, selector, '');
      await reload();
      return { id: a.id };
    }
    case 'show': {
      const { ids } = r.params as Params<'show'>;
      const valid = (Array.isArray(ids) ? ids : []).filter(id => state.items.some(a => a.id === id));
      if (!valid.length) return null;
      guard(() => {
        state.viewIds = valid;
        go('view');
      });
      return null;
    }
    case 'list': {
      guard(() => go('list', 'small'));
      return null;
    }
    case 'dismiss': {
      if (state.mode === 'view' || state.mode === 'list' || state.mode === 'menu') go('closed');
      return null;
    }
    case 'missing': {
      const { ids } = r.params as Params<'missing'>;
      state.missing = new Set(Array.isArray(ids) ? ids : []);
      if (state.mode === 'list') render();
      return null;
    }
    default:
      throw new Error(`知らない要求です: ${String((r as { type: unknown }).type)}`);
  }
}

addEventListener('message', (e: MessageEvent) => {
  // 親ウィンドウからの、最初の hello だけを受ける
  if (port || e.source !== parent || (e.data as { type?: unknown })?.type !== HELLO) return;
  const p = e.ports[0];
  if (!p || e.origin === 'null') return;
  port = p;
  store = new Store(e.origin);
  store.onChange = () => void reload();
  store.onStatus = st => {
    notify({ type: 'sync', pending: st.pending, loggedIn: st.loggedIn });
    if (state.mode === 'menu') render();
  };
  void store.whenReady().then(() => store && store.onStatus(store.status()));
  p.onmessage = async (m: MessageEvent<Request>) => {
    const r = m.data;
    if (!r || typeof r.id !== 'number') return;
    let reply: Reply;
    try {
      reply = { id: r.id, ok: true, result: await handle(r) };
    } catch (err) {
      reply = { id: r.id, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    p.postMessage(reply);
  };
  notify({ type: 'ready', v: PROTOCOL_VERSION });
});

// ---------------------------------------------------------------- サーバー側の変更の取り込み

/** 開いているあいだ、このページのノートの版を確かめる間隔 */
const POLL_MS = 15_000;
let polling = false;

/** このページのノートが変わっていれば読み直し、一覧の取り直し（間隔つき）もする */
async function poll(force = false) {
  if (!store || !state.page || polling || document.visibilityState !== 'visible') return;
  polling = true;
  try {
    if (await store.refreshPage(state.page)) await reload();
    await store.sync(force);
  } finally {
    polling = false;
  }
}
setInterval(() => void poll(), POLL_MS);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void poll(true);
});

// ---------------------------------------------------------------- ログイン（docs/sync.md「ログイン」）

/**
 * login.html を小さなウィンドウで開く。そこ（直接開いたときの保存領域）に鍵があれば、聞かずにこちらへ渡してくれる。
 * 鍵は postMessage で、このシートと同じオリジンからだけ受け取る
 */
let loginWin: Window | null = null;
const LOGIN_MESSAGE = 'obsidiannot-login';

function startLogin() {
  loginWin = window.open(new URL('login.html', location.href).href, 'obsidiannot-login', 'popup,width=440,height=600');
  if (!loginWin) notify({ type: 'toast', text: 'ログインの画面を開けませんでした（ポップアップを許してください）', error: true });
}

addEventListener('message', (e: MessageEvent) => {
  if (!loginWin || e.source !== loginWin || e.origin !== location.origin) return;
  const d = e.data as { type?: unknown; cred?: { base?: unknown; user?: unknown; pass?: unknown } };
  if (d?.type !== LOGIN_MESSAGE || !d.cred) return;
  const { base, user, pass } = d.cred;
  if (typeof base !== 'string' || typeof user !== 'string' || typeof pass !== 'string') return;
  loginWin = null;
  void store
    ?.login({ base, user, pass })
    .then(() => {
      const st = store?.status();
      notify({ type: 'toast', text: st?.error ? `同期できません: ${st.error}` : 'ログインしました', error: !!st?.error });
      return reload();
    });
});
