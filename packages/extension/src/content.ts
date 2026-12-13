/**
 * content script。ページ内のハイライト・註の作成・クリック判定を担当する。
 *
 * ページの DOM は書き換えない:
 * - ハイライトは CSS Custom Highlight API（CSS.highlights）
 * - UI（註ボタン・入力欄・余白マーカー）は <html> 直下の Shadow DOM
 */
import {
  HighlightPainter,
  TextModel,
  anchor,
  describe,
  groupRanges,
  hitTest,
  ignoreSelectors,
  pageCandidates,
  scrollToRange,
  scrollableAncestor,
  type IgnoreFn,
} from '@a08/core/anchoring';
import {
  DEFAULT_LINK_KIND,
  DEFAULT_STYLES,
  draftAnnotationBlock,
  DEFAULT_HOST_OPTIONS,
  accentColor,
  buildHighlightCss,
  highlightName,
  isLinkKind,
  normalizeUri,
  displayQuote,
  quoteOf,
  styleIndicesForTags,
  webDirectLink,
  type AnnotationView,
  type HostOptions,
  type LinkKind,
  type NoteView,
  type Selector,
  type StyleConfig,
} from '@a08/core';
import { loadSettings, rpc, type ConnectionStatus, type ContentMessage, type PageInfo, type PanelMessage } from './messages.ts';
import { UI_CSS } from './content-ui.ts';
import { annotationClip, writeClipboard } from './copy.ts';
import { iconHtml } from './icons.ts';

/**
 * 同じページに 2 回入った場合（拡張の再読み込み後に注入し直したときなど）は、
 * 前のインスタンスを片付けてから動く。
 */
const g = globalThis as typeof globalThis & { __obsidiannotTeardown?: () => void };
try {
  g.__obsidiannotTeardown?.();
} catch {
  /* 前のインスタンスの文脈が無効 */
}
const lifetime = new AbortController();
const on = { signal: lifetime.signal };
const timers: ReturnType<typeof setInterval>[] = [];
let observer: MutationObserver | null = null;
g.__obsidiannotTeardown = () => {
  lifetime.abort();
  for (const t of timers) clearInterval(t);
  observer?.disconnect();
  host.remove();
  // 自分が登録したハイライトだけを消す（入れ直した新しいインスタンスも同じ名前を使うため）
  painter.clear();
  try {
    chrome.runtime.onMessage.removeListener(onMessage);
    chrome.storage.onChanged.removeListener(onStorage);
  } catch {
    /* ignore */
  }
};
/** 拡張が再読み込みされると、古い content script からは chrome.runtime が使えなくなる */
function contextAlive(): boolean {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

type Anchored = { a: AnnotationView; ranges: Range[] };

const state = {
  ignore: (() => false) as IgnoreFn,
  styles: DEFAULT_STYLES as StyleConfig,
  note: null as NoteView | null,
  anchors: new Map<string, Anchored>(),
  orphans: [] as string[],
  url: '',
  uris: [] as string[],
  title: '',
  hoverId: null as string | null,
  focusId: null as string | null,
  pendingScroll: null as string | null,
  connected: false,
  copyLink: true,
  linkKind: DEFAULT_LINK_KIND as LinkKind,
};

// ---------------------------------------------------------------- ページ情報

function pageInfo(): PageInfo {
  return {
    url: state.url,
    uris: state.uris,
    title: state.title,
    notePath: state.note?.path ?? null,
    anchored: state.anchors.size,
    total: state.note?.annotations.length ?? 0,
    orphans: state.orphans,
  };
}

function toPanel(msg: PanelMessage) {
  chrome.runtime.sendMessage(msg).catch(() => undefined);
}

// ---------------------------------------------------------------- ハイライト

const sheet = new CSSStyleSheet();
function applyStyles(cfg: StyleConfig) {
  state.styles = cfg;
  sheet.replaceSync(buildHighlightCss(cfg));
  if (!document.adoptedStyleSheets.includes(sheet)) {
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
}

const painter = new HighlightPainter();

function namesFor(a: AnnotationView): string[] {
  const idx = styleIndicesForTags(state.styles, a.tags);
  return idx.length ? idx.map(i => highlightName(i)) : [highlightName('default')];
}

function paint() {
  painter.paint(
    groupRanges([...state.anchors.values()].map(({ a, ranges }) => ({ names: namesFor(a), ranges }))),
    state.styles.tags.length,
  );
  paintTransient();
  updateMarkers();
}

function paintTransient() {
  // 余白マーカーも、ホバー中の註（ページ上・サイドパネルのカードのどちらから来ても）を強める
  for (const m of markers.querySelectorAll<HTMLElement>('.marker')) {
    m.classList.toggle('hover', m.dataset.annotationId === state.hoverId);
  }
  painter.setTransient('hover', (state.hoverId && state.anchors.get(state.hoverId)?.ranges) || null);
  painter.setTransient('focus', (state.focusId && state.anchors.get(state.focusId)?.ranges) || null);
}

function anchorAll() {
  state.anchors.clear();
  state.orphans = [];
  const note = state.note;
  if (note?.annotations.length && document.body) {
    const model = new TextModel(document.body, state.ignore);
    const here = new Set(state.uris.map(normalizeUri));
    for (const a of note.annotations) {
      // 註をつけたのと同じ文書なら位置情報も使う。別 URI なら引用だけで探す
      const usePosition = !a.source || here.has(normalizeUri(a.source));
      let res = null;
      try {
        res = anchor(model, a.selector, { usePosition });
      } catch (e) {
        console.debug('[obsidiannot] anchor failed', a.id, e);
      }
      const ranges = res ? model.rangesFor(res.start, res.end) : [];
      if (ranges.length) state.anchors.set(a.id, { a, ranges });
      else state.orphans.push(a.id);
    }
  }
  paint();
  toPanel({ kind: 'pageChanged', info: pageInfo() });
  if (state.pendingScroll && state.anchors.has(state.pendingScroll)) {
    const id = state.pendingScroll;
    state.pendingScroll = null;
    scrollToAnnotation(id, true);
  }
}

function setNote(note: NoteView | null) {
  state.note = note;
  anchorAll();
}

async function refreshNote() {
  const c = pageCandidates();
  state.url = c.url;
  state.uris = c.uris;
  state.title = c.title;
  try {
    setNote(await rpc('lookup', { uris: c.uris }));
    state.connected = true;
  } catch (e) {
    state.connected = false;
    console.debug('[obsidiannot] lookup failed', e);
    setNote(state.note);
  }
}

// ---------------------------------------------------------------- ヒットテスト

/** 座標にある註（重なっていれば短いものを優先） */
function hitAt(x: number, y: number): string | null {
  if (!state.anchors.size) return null;
  return hitTest([...state.anchors].map(([id, { ranges }]) => [id, ranges] as [string, Range[]]), x, y)[0] ?? null;
}

// ---------------------------------------------------------------- UI（Shadow DOM）

const host = document.createElement('obsidiannot-ui');
host.style.cssText = 'all: initial; position: absolute; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;';
// open にしておくと自動テストから操作できる（ページ側からも見えるが、秘密情報は置かない）
const shadow = host.attachShadow({ mode: 'open' });
shadow.innerHTML = `<style>${UI_CSS}</style>
<div class="adder" hidden>
  <button class="b-annotate icon" data-tip="註（コメントをつける）">${iconHtml('message-square-quote', 18)}</button>
  <button class="b-shou icon" data-tip="照（ハイライトしてリンクをコピー）">${iconHtml('star', 18)}</button>
</div>
<div class="editor" hidden>
  <div class="quote"></div>
  <textarea placeholder="#tag  —  Ctrl+Enter ✓  /  Esc ✕"></textarea>
  <div class="row"><span class="hint"></span><button class="b-delete icon" data-tip="削除" hidden>${iconHtml('trash-2', 16)}</button><button class="b-cancel icon" data-tip="取消（Esc）">${iconHtml('x', 16)}</button><button class="b-save icon primary" data-tip="保存（Ctrl+Enter）">${iconHtml('check', 16)}</button></div>
</div>
<div class="markers"></div>
<div class="toast" hidden></div>
<div class="tip" hidden></div>`;
const $ = <T extends Element>(sel: string) => shadow.querySelector(sel) as T;
const adder = $<HTMLDivElement>('.adder');
const editor = $<HTMLDivElement>('.editor');
const textarea = $<HTMLTextAreaElement>('textarea');
const markers = $<HTMLDivElement>('.markers');
const toast = $<HTMLDivElement>('.toast');
const tip = $<HTMLDivElement>('.tip');

function mountHost() {
  if (!host.isConnected) document.documentElement.appendChild(host);
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(text: string, error = false, detail?: string) {
  toast.textContent = text;
  if (detail) {
    const d = document.createElement('code');
    d.textContent = detail;
    toast.append(d);
  }
  toast.classList.toggle('error', error);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), error ? 6000 : 2500);
}

/** 選択中の範囲（ページ本文内で、テキストを含むもの） */
function currentSelection(): Range | null {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!document.body?.contains(r.commonAncestorContainer)) return null;
  const el = r.commonAncestorContainer instanceof Element ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement;
  if (el?.closest('input, textarea, [contenteditable=""], [contenteditable="true"]')) return null;
  if (!r.toString().trim()) return null;
  return r;
}

function placeNear(el: HTMLElement, range: Range) {
  const rects = range.getClientRects();
  const last = rects[rects.length - 1] ?? range.getBoundingClientRect();
  el.hidden = false;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  let left = last.right + scrollX - w / 2;
  let top = last.bottom + scrollY + 8;
  if (last.bottom + 8 + h > innerHeight) top = last.top + scrollY - h - 8;
  left = Math.max(scrollX + 8, Math.min(left, scrollX + document.documentElement.clientWidth - w - 8));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

let draft: { selector: Selector[]; quote: string } | null = null;
/** 既にある註のコメントを編集しているとき（サイドパネルで註文をダブルクリックして開く） */
let editing: { id: string; path: string; confirmDelete: boolean } | null = null;
const deleteBtn = $<HTMLButtonElement>('.b-delete');

function hideAdder() {
  adder.hidden = true;
}

function captureSelection(): { selector: Selector[]; quote: string; range: Range } | null {
  const range = currentSelection();
  if (!range) return null;
  const model = new TextModel(document.body, state.ignore);
  const selector = describe(model, range);
  if (!selector) return null;
  return { selector, quote: quoteOf({ selector }), range };
}

function openEditor() {
  const cap = captureSelection();
  if (!cap) {
    showToast('註をつける文字列を選択してください', true);
    return;
  }
  closeEditor();
  draft = { selector: cap.selector, quote: cap.quote };
  mountHost();
  hideAdder();
  const q = displayQuote(cap.quote);
  $<HTMLDivElement>('.quote').textContent = q.length > 160 ? `${q.slice(0, 160)}…` : q;
  $<HTMLSpanElement>('.hint').textContent = state.note ? state.note.path.split('/').pop()!.replace(/\.md$/, '') : '新しいノート';
  textarea.value = '';
  placeNear(editor, cap.range);
  textarea.focus();
}

function closeEditor() {
  editor.hidden = true;
  draft = null;
  editing = null;
  deleteBtn.hidden = true;
  deleteBtn.classList.remove('confirm');
}

function noteName(path: string): string {
  return path.split('/').pop()!.replace(/\.md$/, '');
}

/**
 * 既にある註のコメントを、新しく註をつけるときと同じ入力欄で編集する。
 * 註のハイライトまでスクロールし、そのそばに出す（ページで見つからない註は画面の上のほうに出す）
 */
function openEditFor(id: string): boolean {
  const note = state.note;
  const a = note?.annotations.find(x => x.id === id);
  if (!note || !a) {
    showToast('註が見つかりません', true);
    return false;
  }
  closeEditor();
  editing = { id, path: note.path, confirmDelete: false };
  mountHost();
  hideAdder();
  const q = displayQuote(quoteOf(a));
  $<HTMLDivElement>('.quote').textContent = q.length > 160 ? `${q.slice(0, 160)}…` : q;
  $<HTMLSpanElement>('.hint').textContent = noteName(note.path);
  deleteBtn.hidden = false;
  textarea.value = a.comment;
  const range = state.anchors.get(id)?.ranges[0];
  const place = () => {
    if (editing?.id !== id) return;
    if (range && range.startContainer.isConnected) placeNear(editor, range);
    else placeTop(editor);
  };
  if (range) {
    scrollToRange(range);
    focusAnnotation(id, false);
  }
  place();
  // スクロールし終えた所で置き直す（内側のスクロール領域で動いたときも合うように）
  setTimeout(place, 450);
  textarea.focus({ preventScroll: true });
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  return true;
}

/** 範囲のない註の入力欄は、画面の上のほうの真ん中に出す */
function placeTop(el: HTMLElement) {
  el.hidden = false;
  const w = el.offsetWidth;
  el.style.left = `${scrollX + Math.max(8, (document.documentElement.clientWidth - w) / 2)}px`;
  el.style.top = `${scrollY + 80}px`;
}

async function saveEdit(comment: string): Promise<boolean> {
  const e = editing;
  if (!e) return false;
  try {
    const { note } = await rpc('updateComment', { path: e.path, id: e.id, comment });
    setNote(note);
    showToast('保存しました');
    return true;
  } catch (err) {
    showToast(`保存できません: ${err instanceof Error ? err.message : err}`, true);
    return false;
  }
}

/** 削除は、二度押しで確かめる */
async function deleteEditing() {
  const e = editing;
  if (!e) return;
  if (!e.confirmDelete) {
    e.confirmDelete = true;
    deleteBtn.classList.add('confirm');
    $<HTMLSpanElement>('.hint').textContent = 'もう一度押すと削除します';
    return;
  }
  try {
    const { note } = await rpc('deleteAnnotation', { path: e.path, id: e.id });
    closeEditor();
    setNote(note);
    showToast('削除しました');
  } catch (err) {
    showToast(`削除できません: ${err instanceof Error ? err.message : err}`, true);
  }
}

async function save(selector: Selector[], comment: string, shou = false) {
  // 追跡用パラメータなどは除いて記録する
  const source = /^https?:/i.test(state.url) ? normalizeUri(state.url) : state.url;
  // 照でコピーするのが間接のリンクでなければ、註（ハイライト）は作らずにコピーだけする
  if (shou && state.copyLink && state.linkKind !== 'indirect') {
    const yaml = state.linkKind === 'yaml';
    const text = yaml ? draftAnnotationBlock(source, selector) : webDirectLink(source, selector);
    const message = yaml ? '註ブロックをコピーしました（YAML）' : 'リンクをコピーしました（直接）';
    if (await writeClipboard(text)) showToast(message, false, text);
    else showToast('クリップボードに書けません', true, text);
    return true;
  }
  try {
    const { note, id, link } = await rpc('createAnnotation', {
      uris: state.uris,
      title: state.title,
      source,
      selector,
      comment,
      path: state.note?.path,
      // 間接のリンクは、作るときにブロック ID を付けてもらって受け取る
      blockId: shou && state.copyLink && state.linkKind === 'indirect',
    });
    setNote(note);
    state.focusId = id;
    paintTransient();
    setTimeout(() => {
      if (state.focusId === id) {
        state.focusId = null;
        paintTransient();
      }
    }, 1200);
    toPanel({ kind: 'focusAnnotation', id, path: note.path });
    if (shou && state.copyLink) await copyAnnotation(note, id, link);
    else showToast('保存しました');
    return true;
  } catch (e) {
    showToast(`保存できません: ${e instanceof Error ? e.message : e}`, true);
    return false;
  }
}

// ---------------------------------------------------------------- 照（リンクのコピー）

/** 註をコピーする（種類は Obsidian 側の設定に従う）。link は照で受け取った間接のリンク */
async function copyAnnotation(note: NoteView, id: string, link?: string) {
  try {
    const clip = await annotationClip(note, id, state.linkKind, link);
    if (clip.note.version !== state.note?.version && clip.note.path === state.note?.path) setNote(clip.note);
    const ok = await writeClipboard(clip.text, clip.data);
    if (ok) showToast(clip.message, false, clip.text);
    else showToast('クリップボードに書けません', true, clip.text);
  } catch (e) {
    showToast(`コピーできません: ${e instanceof Error ? e.message : e}`, true);
  }
}

/** 既存の註のハイライトをクリックしたとき */
async function copyLinkFor(id: string) {
  if (state.note) await copyAnnotation(state.note, id);
}

adder.addEventListener('mousedown', e => e.preventDefault());
$<HTMLButtonElement>('.b-annotate').addEventListener('click', () => openEditor());
$<HTMLButtonElement>('.b-shou').addEventListener('click', async () => {
  const cap = captureSelection();
  hideAdder();
  if (cap) {
    getSelection()?.removeAllRanges();
    await save(cap.selector, '', true);
  }
});
$<HTMLButtonElement>('.b-cancel').addEventListener('click', () => closeEditor());
deleteBtn.addEventListener('click', () => void deleteEditing());
$<HTMLButtonElement>('.b-save').addEventListener('click', async () => {
  if (editing) {
    if (await saveEdit(textarea.value)) closeEditor();
    return;
  }
  if (!draft) return;
  const d = draft;
  if (await save(d.selector, textarea.value)) {
    closeEditor();
    getSelection()?.removeAllRanges();
  }
});
textarea.addEventListener('keydown', e => {
  e.stopPropagation(); // ページのショートカットに渡さない
  if (e.key === 'Escape') closeEditor();
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    $<HTMLButtonElement>('.b-save').click();
  }
});
for (const ev of ['keyup', 'keypress', 'input'] as const) textarea.addEventListener(ev, e => e.stopPropagation());

function onSelectionEnd() {
  setTimeout(() => {
    if (!editor.hidden) return;
    const r = currentSelection();
    if (!r) {
      hideAdder();
      return;
    }
    mountHost();
    placeNear(adder, r);
  }, 0);
}

document.addEventListener('mouseup', e => {
  if (!contextAlive()) return g.__obsidiannotTeardown?.();
  if (e.composedPath().includes(host)) return;
  onSelectionEnd();
}, on);
document.addEventListener('keyup', e => {
  if (e.shiftKey || e.key === 'Shift') onSelectionEnd();
}, on);
document.addEventListener('mousedown', e => {
  if (e.composedPath().includes(host)) return;
  hideAdder();
}, on);

// ---------------------------------------------------------------- マーカー

/** 範囲の最初の矩形が、スクロール領域に隠れず画面内に見えているか */
function visibleRect(range: Range): DOMRect | null {
  const rect = [...range.getClientRects()].find(r => r.width > 0 || r.height > 0);
  if (!rect) return null;
  if (rect.bottom < 0 || rect.top > innerHeight) return null;
  const sc = scrollableAncestor(range.startContainer);
  if (sc) {
    const b = sc.getBoundingClientRect();
    if (rect.bottom < b.top || rect.top > b.bottom) return null;
  }
  return rect;
}

/**
 * 余白マーカー（右端の短いバー）。画面に見えている註だけを、画面上の位置に出す。
 * スクロールのたびに描き直すので、ウィンドウでも内側のスクロール領域でも追従する。
 */
function updateMarkers() {
  markers.replaceChildren();
  if (!state.anchors.size) return;
  mountHost();
  const right = document.documentElement.clientWidth - 10;
  const seen = new Set<number>();
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  for (const [id, { a, ranges }] of state.anchors) {
    const rect = ranges[0] && visibleRect(ranges[0]);
    if (!rect) continue;
    const top = Math.round(rect.top);
    if (seen.has(top)) continue;
    seen.add(top);
    const m = document.createElement('div');
    m.className = 'marker';
    const idx = styleIndicesForTags(state.styles, a.tags);
    const st = idx.length ? state.styles.tags[idx[0]].style : state.styles.default;
    m.style.setProperty('--c', accentColor(st, dark));
    m.style.top = `${top}px`;
    m.style.left = `${right}px`;
    m.style.height = `${Math.max(12, Math.round(rect.height))}px`;
    m.dataset.annotationId = id;
    if (id === state.hoverId) m.classList.add('hover');
    // ハイライトと同じ動き: ホバーで本文のハイライトを強めてツールチップ、クリックで強調とリンクのコピー
    m.addEventListener('mouseenter', e => setPointerHover(id, e.clientX, e.clientY));
    m.addEventListener('mouseleave', () => setPointerHover(null, 0, 0));
    m.addEventListener('click', () => activateAnnotation(id));
    markers.appendChild(m);
  }
}

let markerFrame = 0;
function scheduleMarkers() {
  if (markerFrame) return;
  markerFrame = requestAnimationFrame(() => {
    markerFrame = 0;
    updateMarkers();
  });
}
// 内側のスクロール領域のスクロールも拾うため、捕捉段階で受ける
document.addEventListener(
  'scroll',
  () => {
    scheduleMarkers();
    hideTip();
  },
  { capture: true, passive: true, signal: lifetime.signal },
);

// ---------------------------------------------------------------- ツールチップ（ハイライトと余白マーカー共通）

const TIP_DELAY = 500;
let tipTimer: ReturnType<typeof setTimeout> | undefined;
/** ツールチップを出す（出そうとしている）註 */
let tipId: string | null = null;

function tipText(id: string): string | null {
  const anc = state.anchors.get(id);
  if (!anc) return null;
  const text = (anc.a.comment.trim() || quoteOf(anc.a)).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

function showTip(id: string, x: number, y: number) {
  const text = tipText(id);
  if (text) placeTip(text, x, y);
}

/** ツールチップを、(x, y) の右下（入りきらなければ上）に出す */
function placeTip(text: string, x: number, y: number) {
  mountHost();
  tip.textContent = text;
  tip.hidden = false;
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const left = Math.max(8, Math.min(x + 12, innerWidth - w - 8));
  let top = y + 18;
  if (top + h > innerHeight - 8) top = y - h - 10;
  tip.style.left = `${left}px`;
  tip.style.top = `${Math.max(8, top)}px`;
}

function hideTip() {
  clearTimeout(tipTimer);
  tip.hidden = true;
  tipId = null;
}

// ボタンも同じツールチップにする（ブラウザ標準の title は見た目が違うので使わない）
for (const b of shadow.querySelectorAll<HTMLElement>('[data-tip]')) {
  // アイコンだけのボタンなので、読み上げ用の名前は aria-label に
  b.setAttribute('aria-label', b.dataset.tip!);
  b.addEventListener('mouseenter', () => {
    hideTip();
    const r = b.getBoundingClientRect();
    tipTimer = setTimeout(() => b.dataset.tip && placeTip(b.dataset.tip, r.left - 12, r.bottom - 12), TIP_DELAY);
  });
  b.addEventListener('mouseleave', hideTip);
  b.addEventListener('click', hideTip);
}

/** マウスが註（ハイライトか余白マーカー）に乗った・外れた */
function setPointerHover(id: string | null, x: number, y: number) {
  if (id !== state.hoverId) {
    state.hoverId = id;
    paintTransient();
  }
  if (id === tipId) return;
  hideTip();
  if (!id) return;
  tipId = id;
  tipTimer = setTimeout(() => showTip(id, x, y), TIP_DELAY);
}

/** 註をクリックした（ハイライトか余白マーカー）: 強調してサイドパネルのカードへ、設定によりリンクをコピー */
function activateAnnotation(id: string) {
  hideTip();
  focusAnnotation(id, true);
  if (state.copyLink) void copyLinkFor(id);
}

// ---------------------------------------------------------------- スクロール・フォーカス

let focusTimer: ReturnType<typeof setTimeout> | undefined;
function focusAnnotation(id: string, notifyPanel: boolean) {
  state.focusId = id;
  paintTransient();
  clearTimeout(focusTimer);
  focusTimer = setTimeout(() => {
    state.focusId = null;
    paintTransient();
  }, 2000);
  if (notifyPanel && state.note) toPanel({ kind: 'focusAnnotation', id, path: state.note.path });
}

function scrollToAnnotation(id: string, flash: boolean): boolean {
  const anc = state.anchors.get(id);
  if (!anc) {
    state.pendingScroll = id;
    return false;
  }
  scrollToRange(anc.ranges[0]);
  if (flash) focusAnnotation(id, false);
  return true;
}

// ---------------------------------------------------------------- クリック・ホバー

document.addEventListener('click', e => {
  if (!contextAlive()) return g.__obsidiannotTeardown?.();
  if (e.composedPath().includes(host)) return;
  if (getSelection()?.isCollapsed === false) return;
  const id = hitAt(e.clientX, e.clientY);
  if (!id) return;
  activateAnnotation(id);
}, on);

let hoverPending = false;
document.addEventListener(
  'mousemove',
  e => {
    if (hoverPending || !state.anchors.size) return;
    if (!contextAlive()) return g.__obsidiannotTeardown?.();
    // 余白マーカーなど自分の UI の上では、マーカー側の mouseenter / mouseleave に任せる
    if (e.composedPath().includes(host)) return;
    hoverPending = true;
    const { clientX, clientY } = e;
    requestAnimationFrame(() => {
      hoverPending = false;
      setPointerHover(hitAt(clientX, clientY), clientX, clientY);
    });
  },
  { passive: true, signal: lifetime.signal },
);

// ---------------------------------------------------------------- DOM の変化・URL の変化

let mutationTimer: ReturnType<typeof setTimeout> | undefined;
function onMutations(records: MutationRecord[]) {
  if (records.every(r => host.contains(r.target))) return;
  clearTimeout(mutationTimer);
  mutationTimer = setTimeout(() => {
    if (!state.note?.annotations.length) return;
    const broken = [...state.anchors.values()].some(({ ranges }) =>
      ranges.every(r => r.collapsed || !r.startContainer.isConnected),
    );
    if (broken || state.orphans.length) anchorAll();
    else updateMarkers();
  }, 500);
}

let resizeTimer: ReturnType<typeof setTimeout> | undefined;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(scheduleMarkers, 200);
}, on);

let lastUrl = '';
timers.push(setInterval(() => {
  if (!contextAlive()) {
    g.__obsidiannotTeardown?.();
    return;
  }
  const u = location.href.replace(/#.*$/, '');
  if (u !== lastUrl) {
    lastUrl = u;
    void refreshNote();
  }
}, 1000));

// ---------------------------------------------------------------- メッセージ

function onMessage(msg: ContentMessage, _sender: chrome.runtime.MessageSender, sendResponse: (r?: unknown) => void): boolean {
  switch (msg?.kind) {
    case 'pageInfo':
      sendResponse(pageInfo());
      return false;
    case 'scrollTo':
      sendResponse(scrollToAnnotation(msg.id, msg.flash ?? true));
      return false;
    case 'annotateSelection':
      openEditor();
      return false;
    case 'editAnnotation':
      sendResponse(openEditFor(msg.id));
      return false;
    case 'hoverAnnotation':
      // ハイライトを強めるだけで、スクロールはしない（スクロールはカードのクリックで）
      state.hoverId = msg.id;
      paintTransient();
      return false;
    case 'statusChanged': {
      const st = msg.status as ConnectionStatus;
      if (st.styles) applyStyles(st.styles);
      applyOptions(st.options);
      const was = state.connected;
      state.connected = st.state === 'connected';
      if (state.connected && !was) void refreshNote();
      paint();
      return false;
    }
    case 'event': {
      if (msg.event === 'stylesChanged') {
        applyStyles((msg.data as { styles: StyleConfig }).styles);
        paint();
      } else if (msg.event === 'optionsChanged') {
        applyOptions((msg.data as { options: HostOptions }).options);
      } else if (msg.event === 'noteChanged') {
        const { path, note } = msg.data as { path: string; note: NoteView | null };
        if (state.note?.path === path) {
          if (!note) void refreshNote();
          else if (note.version !== state.note.version) setNote(note);
        } else if (note) {
          const here = new Set(state.uris.map(normalizeUri));
          if (note.uris.some(u => here.has(normalizeUri(u)))) setNote(note);
        }
      }
      return false;
    }
  }
  return false;
}
chrome.runtime.onMessage.addListener(onMessage);

// ---------------------------------------------------------------- 起動

async function init() {
  // 旧版（a08）の残りを片付ける
  document.querySelectorAll('a08-annotator').forEach(e => e.remove());
  for (const k of [...(CSS.highlights?.keys() ?? [])]) if (String(k).startsWith('a08-')) CSS.highlights.delete(k);
  const settings = await loadSettings();
  state.ignore = ignoreSelectors(settings.ignoreSelectors);
  updateAdderTitles();
  applyStyles(DEFAULT_STYLES);
  try {
    const st = (await chrome.runtime.sendMessage({ kind: 'status' })) as ConnectionStatus;
    if (st?.styles) applyStyles(st.styles);
    applyOptions(st?.options);
  } catch {
    /* background 起動前 */
  }
  lastUrl = location.href.replace(/#.*$/, '');
  await refreshNote();
  if (document.body) {
    observer = new MutationObserver(onMutations);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  try {
    const r = (await chrome.runtime.sendMessage({ kind: 'contentReady' })) as { revealId: string | null };
    if (r?.revealId) scrollToAnnotation(r.revealId, true);
  } catch {
    /* ignore */
  }
}

/** Obsidian 側の設定（照でリンクをコピーするか・コピーするリンクの種類）。古いプラグインで来なければ既定値 */
function applyOptions(o: HostOptions | undefined) {
  state.copyLink = (o ?? DEFAULT_HOST_OPTIONS).copyLink;
  state.linkKind = isLinkKind(o?.linkKind) ? o.linkKind : DEFAULT_LINK_KIND;
  updateAdderTitles();
}

function updateAdderTitles() {
  const shou = $<HTMLButtonElement>('.b-shou');
  const what = state.linkKind === 'yaml' ? '註ブロック' : 'リンク';
  shou.dataset.tip = !state.copyLink
    ? '照（ハイライト）'
    : state.linkKind === 'indirect'
      ? `照（ハイライトして${what}をコピー）`
      : `照（${what}をコピー）`;
  shou.setAttribute('aria-label', shou.dataset.tip);
}

function onStorage(changes: Record<string, chrome.storage.StorageChange>) {
  if (changes.settings) {
    void loadSettings().then(s => {
      state.ignore = ignoreSelectors(s.ignoreSelectors);
      anchorAll();
    });
  }
}
chrome.storage.onChanged.addListener(onStorage);

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void init(), { once: true, signal: lifetime.signal });
} else {
  void init();
}
