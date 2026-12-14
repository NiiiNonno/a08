/**
 * bookmarklet で読み込む、ページの側（page.js）。
 *
 * ここに置くのは、本文の DOM を触る処理だけ:
 * 選択範囲の読み取り・位置探し・ハイライトの描画・タップの当たり判定・スクロール・選択中の操作バー。
 * コメントやタグは持たない（入力欄と註の表示は別オリジンのシートの iframe の中）。
 *
 * もう一度 bookmarklet を押すと止まる。外から呼べる API は置かない。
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
  type IgnoreFn,
} from '@a08/core/anchoring';
import { normalizeUri, type Selector } from '@a08/core';
import { iconHtml } from '../icons.ts';
import { HELLO, PROTOCOL_VERSION, type Hello, type HighlightStyles, type Notice, type OpenResult, type PageAnnotation, type PageRef, type Reply, type RequestMap, type RequestType, type SheetMode } from '../protocol.ts';
import { PAGE_CSS } from './css.ts';

declare const __SHADOW_MODE__: ShadowRootMode;

const KEY = Symbol.for('obsidiannot.mobile');
const g = globalThis as typeof globalThis & { [KEY]?: () => void };

const READY_TIMEOUT = 8000;
/** 指で押すときの当たりの広さ（px） */
const TAP_SLOP = 6;
/** 大表示のシートの上に残す、ページの見える分（px、CSS と合わせる） */
const FULL_GAP = 12;
/** 編輯中に、見えている高さがこれだけ欠けていたらキーボードが出ていると見る（px） */
const KEYBOARD_MIN = 150;

function scriptBase(): string {
  const src = (document.currentScript as HTMLScriptElement | null)?.src;
  if (!src) throw new Error('読み込み元がわかりません');
  return new URL('.', src).toString();
}

function start(base: string): () => void {
  const lifetime = new AbortController();
  const on = { signal: lifetime.signal };
  const timers: ReturnType<typeof setInterval>[] = [];

  const state = {
    ignore: (() => false) as IgnoreFn,
    page: null as PageRef | null,
    items: [] as PageAnnotation[],
    anchors: new Map<string, Range[]>(),
    orphans: [] as string[],
    tagCount: 0,
    sheetMode: 'closed' as SheetMode,
    sheetHeight: 0,
    /** シートが画面で占める高さ（動きの途中でも、行き着く先の値） */
    sheetPx: 0,
    draft: null as Range[] | null,
    focusId: null as string | null,
    /** 選択中の範囲から作った selector（操作バーを押したときに使う） */
    capture: null as Selector[] | null,
  };

  // ------------------------------------------------------------ UI（閉じた Shadow DOM）

  const host = document.createElement('obsidiannot-mobile');
  host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;';
  const shadow = host.attachShadow({ mode: __SHADOW_MODE__ });
  shadow.innerHTML = `<style>${PAGE_CSS}</style>
<div class="dock">
  <div class="toast" role="status" hidden></div>
  <div class="bar" hidden>
    <button class="b-annotate" aria-label="註（コメントをつける）">${iconHtml('message-square-quote')}<span>註</span></button>
    <button class="b-shou" aria-label="照（ハイライト）">${iconHtml('star')}<span>照</span></button>
    <button class="b-clear" aria-label="選択を解く">${iconHtml('x')}</button>
  </div>
  <div class="chip" hidden><button class="b-list" aria-label="このページの註">${iconHtml('list', 20)}<span class="count"></span></button></div>
  <div class="gap"></div>
  <div class="sheet"><div class="frame"></div><div class="safe"></div></div>
</div>`;
  const $ = <T extends Element>(sel: string) => shadow.querySelector(sel) as T;
  const dock = $<HTMLDivElement>('.dock');
  const toastEl = $<HTMLDivElement>('.toast');
  const bar = $<HTMLDivElement>('.bar');
  const chip = $<HTMLDivElement>('.chip');
  const sheetEl = $<HTMLDivElement>('.sheet');
  const safeEl = $<HTMLDivElement>('.safe');
  const iframe = document.createElement('iframe');
  // シートは公開の所（GitHub Pages）から来て、tailnet の内の WebDAV（100.x）を読み書きする。
  // Chrome の Local Network Access は、よその iframe からのそれを、許しを渡さないと黙って止めるので、渡す
  // （サイトごとに初めの一回、Chrome が聞く）。古い名前と新しい名前の両方を書く
  iframe.allow = 'local-network-access; local-network';
  iframe.src = new URL('sheet.html', base).toString();
  iframe.title = '黒曜伝';
  $<HTMLDivElement>('.frame').append(iframe);
  document.documentElement.append(host);

  /** シートが開いているあいだ、本文の末尾に足す余白（最後の段落の註もシートに隠れない所まで動かせるように） */
  const spacer = document.createElement('div');
  spacer.setAttribute('aria-hidden', 'true');
  spacer.style.cssText = 'all: initial; display: block; height: 50svh;';

  // ------------------------------------------------------------ シートとのやり取り

  const frameOrigin = new URL(iframe.src).origin;
  const channel = new MessageChannel();
  const port = channel.port1;
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let readyResolve!: () => void;
  const ready = new Promise<void>(r => (readyResolve = r));
  const readyTimer = setTimeout(() => {
    toast('黒曜伝: シートを読み込めません（このサイトでは iframe が禁止されている可能性があります）', true);
    setTimeout(stop, 5000);
  }, READY_TIMEOUT);

  port.onmessage = (e: MessageEvent<Reply | Notice>) => {
    const m = e.data;
    if (m && 'type' in m) {
      onNotice(m);
      return;
    }
    const r = m as Reply;
    const p = pending.get(r?.id);
    if (!p) return;
    pending.delete(r.id);
    if (r.ok) p.resolve(r.result);
    else p.reject(new Error(r.error));
  };
  iframe.addEventListener(
    'load',
    () => {
      // 宛先をシートのオリジンに限る（途中で別のページに変わっていたら届かない）
      iframe.contentWindow?.postMessage({ type: HELLO, v: PROTOCOL_VERSION } satisfies Hello, frameOrigin, [channel.port2]);
    },
    { once: true },
  );

  async function request<T extends RequestType>(type: T, params: RequestMap[T]['params']): Promise<RequestMap[T]['result']> {
    await ready;
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      port.postMessage({ id, type, params });
    });
  }

  function onNotice(n: Notice) {
    switch (n.type) {
      case 'ready':
        clearTimeout(readyTimer);
        readyResolve();
        break;
      case 'changed':
        if (n.styles) {
          state.tagCount = n.styles.tagCount;
          applyStyles(n.styles);
        }
        state.items = n.annotations;
        anchorAll();
        break;
      case 'sync':
        chip.classList.toggle('unsynced', n.pending > 0 || !n.loggedIn);
        break;
      case 'sheet':
        state.sheetMode = n.mode;
        state.sheetHeight = n.height;
        layout();
        break;
      case 'focus':
        focusAnnotation(n.id);
        break;
      case 'draft':
        state.draft = n.selector ? rangesFor(n.selector, true) : null;
        paintTransient();
        break;
      case 'toast':
        toast(n.text, n.error);
        break;
      case 'quit':
        stop();
        break;
    }
  }

  // ------------------------------------------------------------ 位置探しとハイライト

  const painter = new HighlightPainter();
  const sheet = new CSSStyleSheet();

  const uiStyle = document.createElement('style');
  shadow.append(uiStyle);

  /** WebKit（iOS のブラウザ・Safari）は ::highlight() の下線・打ち消し線を描かないので、背景色で代えた CSS を使う */
  const webKit = /AppleWebKit/i.test(navigator.userAgent) && !/\b(Chrome|Chromium|Edg|OPR)\//.test(navigator.userAgent);

  function applyStyles(styles: HighlightStyles) {
    uiStyle.textContent = styles.ui ?? '';
    sheet.replaceSync(webKit && styles.cssWebKit ? styles.cssWebKit : styles.css);
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }

  function rangesFor(selector: Selector[], usePosition: boolean, model = new TextModel(document.body, state.ignore)): Range[] {
    try {
      const res = anchor(model, selector, { usePosition });
      return res ? model.rangesFor(res.start, res.end) : [];
    } catch {
      return [];
    }
  }

  function anchorAll() {
    state.anchors.clear();
    state.orphans = [];
    if (state.items.length && document.body) {
      const model = new TextModel(document.body, state.ignore);
      const here = new Set(state.page?.uris.map(normalizeUri) ?? []);
      for (const a of state.items) {
        // 註をつけたのと同じ文書なら位置情報も使う。別 URI なら引用だけで探す
        const ranges = rangesFor(a.selector, !a.source || here.has(normalizeUri(a.source)), model);
        if (ranges.length) state.anchors.set(a.id, ranges);
        else state.orphans.push(a.id);
      }
    }
    const names = new Map(state.items.map(a => [a.id, a.names]));
    painter.paint(groupRanges([...state.anchors].map(([id, ranges]) => ({ names: names.get(id) ?? [], ranges }))), state.tagCount);
    paintTransient();
    updateChip();
    void request('missing', { ids: [...state.orphans] }).catch(() => {});
  }

  function paintTransient() {
    painter.setTransient('hover', state.draft);
    painter.setTransient('focus', (state.focusId && state.anchors.get(state.focusId)) || null);
  }

  let focusTimer: ReturnType<typeof setTimeout> | undefined;
  function flash(id: string) {
    state.focusId = id;
    paintTransient();
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => {
      state.focusId = null;
      paintTransient();
    }, 1600);
  }

  function focusAnnotation(id: string) {
    const ranges = state.anchors.get(id);
    if (!ranges) return;
    const vv = visualViewport;
    const visible = (vv ? vv.height : innerHeight) - sheetOnScreen();
    scrollToRange(ranges[0], Math.max(visible, 120));
    flash(id);
  }

  async function open() {
    const page = pageCandidates();
    state.page = page;
    try {
      const r: OpenResult = await request('open', { page });
      state.ignore = ignoreSelectors(r.ignoreSelectors);
      state.tagCount = r.styles.tagCount;
      applyStyles(r.styles);
      state.items = r.annotations;
      anchorAll();
      return true;
    } catch (e) {
      // どこで起きたかを開発者ツールで追えるように、スタックも残す
      console.error('[黒曜伝]', e);
      toast(`黒曜伝: ${e instanceof Error ? e.message : String(e)}`, true);
      return false;
    }
  }

  // ------------------------------------------------------------ 置き場所（見えている範囲の下端に合わせる）

  /** シートが画面で占める高さ（CSS px） */
  function sheetOnScreen(): number {
    return state.sheetMode === 'closed' ? 0 : state.sheetPx;
  }

  function layout() {
    const vv = visualViewport;
    const scale = vv?.scale ?? 1;
    // 拡大しているときと、編輯中でキーボードが出ていそうなときだけ、JS で置き場所を決める。
    // アドレスバーの出入りでも見えている高さは変わるので、入力中でなければ下端はブラウザに任せる
    const floating = !!vv && (Math.abs(scale - 1) > 0.01 || (state.sheetMode === 'edit' && innerHeight - vv.height > KEYBOARD_MIN));
    dock.classList.toggle('floating', floating);
    if (floating) {
      // 拡大しても、iOS のキーボードが出ても、見えている範囲の下端に同じ大きさで出す
      dock.style.left = `${vv.offsetLeft}px`;
      dock.style.top = `${vv.offsetTop + vv.height}px`;
      dock.style.width = `${vv.width * scale}px`;
      dock.style.transform = `scale(${1 / scale}) translateY(-100%)`;
      iframe.style.height = `${Math.max(120, Math.floor(vv.height * scale - FULL_GAP - safeEl.offsetHeight))}px`;
    } else {
      dock.style.left = dock.style.top = dock.style.width = dock.style.transform = '';
      iframe.style.height = '';
    }
    const open = state.sheetMode !== 'closed';
    const frameHeight = iframe.offsetHeight;
    const visible = open ? Math.min(state.sheetHeight, frameHeight) : 0;
    dock.style.setProperty('--sheet-h', `${visible}px`);
    dock.classList.toggle('has-sheet', open);
    // 高さは変えず、下へずらして上から visible だけ見せる（閉じるときは CSS の translateY(100%)）
    sheetEl.style.transform = open ? `translateY(${frameHeight - visible}px)` : '';
    state.sheetPx = visible / scale;
    if (open) {
      // 本文の末尾の余白は、大きさを変えても変えない（ページの高さが変わるとスクロールやアドレスバーが動くので）
      if (!spacer.isConnected) document.body?.append(spacer);
    } else {
      spacer.remove();
    }
  }
  visualViewport?.addEventListener('resize', layout, on);
  visualViewport?.addEventListener('scroll', layout, on);
  addEventListener('resize', layout, on);

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  function toast(text: string, error = false) {
    toastEl.textContent = text;
    toastEl.classList.toggle('error', error);
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.hidden = true), error ? 6000 : 2500);
  }

  function updateChip() {
    chip.hidden = !bar.hidden;
    $<HTMLSpanElement>('.count').textContent = String(state.items.length);
  }

  // ------------------------------------------------------------ 選択と操作バー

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

  function capture(): Selector[] | null {
    const range = currentSelection();
    if (!range) return null;
    return describe(new TextModel(document.body, state.ignore), range);
  }

  /** 操作バーを押しているあいだ（選択が解けても隠さない） */
  let pressing = false;
  let selTimer: ReturnType<typeof setTimeout> | undefined;
  document.addEventListener(
    'selectionchange',
    () => {
      clearTimeout(selTimer);
      selTimer = setTimeout(() => {
        const s = capture();
        if (s) state.capture = s;
        else if (!pressing) state.capture = null;
        if (!pressing) {
          bar.hidden = !state.capture;
          updateChip();
        }
      }, 250);
    },
    on,
  );

  function clearSelection() {
    getSelection()?.removeAllRanges();
    state.capture = null;
    bar.hidden = true;
    updateChip();
  }

  async function annotate() {
    const selector = capture() ?? state.capture;
    if (!selector || !state.page) return;
    clearSelection();
    try {
      await request('annotate', { page: state.page, selector });
    } catch (e) {
      toast(`黒曜伝: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  }

  async function shou() {
    const selector = capture() ?? state.capture;
    if (!selector || !state.page) return;
    clearSelection();
    try {
      const { id } = await request('shou', { page: state.page, selector });
      flash(id);
      toast('照をつけました');
    } catch (e) {
      toast(`黒曜伝: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  }

  /**
   * 操作バーは指を離したときに動いて、すぐ隠れる。そのあとブラウザが送る click は、
   * バーの下にあったページの要素（リンクなど）に届いてしまうので、少しのあいだ一度だけ止める
   */
  function swallowClick() {
    const stopClick = (e: MouseEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      done();
    };
    const done = () => {
      removeEventListener('click', stopClick, true);
      clearTimeout(timer);
    };
    const timer = setTimeout(done, 600);
    addEventListener('click', stopClick, true);
  }

  // click を待つと、その前に OS が選択を解いてしまうことがあるので、指を離したときに動かす
  bar.addEventListener('pointerdown', () => (pressing = true), on);
  bar.addEventListener(
    'pointerup',
    e => {
      const b = (e.target as Element).closest('button');
      pressing = false;
      if (!b) return;
      e.preventDefault();
      swallowClick();
      if (b.classList.contains('b-annotate')) void annotate();
      else if (b.classList.contains('b-shou')) void shou();
      else clearSelection();
    },
    on,
  );
  bar.addEventListener('pointercancel', () => (pressing = false), on);
  // 押したときに選択が解けないように（PC のマウス）
  bar.addEventListener('mousedown', e => e.preventDefault(), on);
  chip.addEventListener('click', () => void request('list', {}), on);

  // ------------------------------------------------------------ タップ

  /** ページの動きを優先する要素（リンク・ボタン・入力欄など） */
  const INTERACTIVE = 'a[href], button, input, textarea, select, label, summary, [contenteditable=""], [contenteditable="true"], [role="button"], [role="link"]';

  let down: { id: number; x: number; y: number; t: number } | null = null;
  document.addEventListener(
    'pointerdown',
    e => {
      down = e.isPrimary && !e.composedPath().includes(host) ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
    },
    { ...on, capture: true, passive: true },
  );
  document.addEventListener('pointercancel', () => (down = null), { ...on, capture: true, passive: true });
  document.addEventListener(
    'pointerup',
    e => {
      const d = down;
      down = null;
      if (!d || d.id !== e.pointerId) return;
      // 長押し（選択の始まり）や、指を動かした（スクロール）なら、タップではない
      if (Math.abs(e.clientX - d.x) > 10 || Math.abs(e.clientY - d.y) > 10 || e.timeStamp - d.t > 500) return;
      const { clientX: x, clientY: y } = e;
      const target = e.target as Element | null;
      setTimeout(() => onTap(x, y, target), 0);
    },
    { ...on, capture: true, passive: true },
  );

  function onTap(x: number, y: number, target: Element | null) {
    if (getSelection()?.isCollapsed === false) return;
    if (target?.closest?.(INTERACTIVE)) return;
    const ids = state.anchors.size ? hitTest(state.anchors, x, y, { slop: TAP_SLOP }) : [];
    if (ids.length) {
      flash(ids[0]);
      void request('show', { ids });
    } else if (state.sheetMode !== 'closed' && state.sheetMode !== 'edit') {
      // ハイライトのない所を押したら閉じる（編輯中は、書きかけを守るために閉じない）
      void request('dismiss', {});
    }
  }

  // ------------------------------------------------------------ DOM の変化・URL の変化

  let mutationTimer: ReturnType<typeof setTimeout> | undefined;
  const observer = new MutationObserver(records => {
    if (records.every(r => r.target === spacer || [...r.addedNodes, ...r.removedNodes].every(n => n === spacer))) return;
    clearTimeout(mutationTimer);
    mutationTimer = setTimeout(() => {
      if (!state.items.length) return;
      const broken = [...state.anchors.values()].some(ranges => ranges.every(r => r.collapsed || !r.startContainer.isConnected));
      if (broken || state.orphans.length) anchorAll();
    }, 500);
  });
  if (document.body) observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  let lastUrl = location.href.replace(/#.*$/, '');
  timers.push(
    setInterval(() => {
      const u = location.href.replace(/#.*$/, '');
      if (u === lastUrl) return;
      lastUrl = u;
      void open();
    }, 1000),
  );

  // ------------------------------------------------------------ 起動と終了

  function stop() {
    lifetime.abort();
    for (const t of timers) clearInterval(t);
    clearTimeout(readyTimer);
    observer.disconnect();
    painter.clear();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== sheet);
    for (const p of pending.values()) p.reject(new Error('終了しました'));
    pending.clear();
    port.close();
    spacer.remove();
    host.remove();
    delete g[KEY];
  }

  layout();
  void ready.then(async () => {
    if (await open()) {
      toast(state.items.length ? `黒曜伝: 註 ${state.items.length} 件` : '黒曜伝: 文字列を選ぶと註をつけられます');
      updateChip();
    }
  });
  return stop;
}

if (g[KEY]) {
  g[KEY]();
} else if (typeof CSS === 'undefined' || !('highlights' in CSS)) {
  alert('黒曜伝: このブラウザはハイライトの表示（CSS Custom Highlight API）に対応していません。iOS 17.2 以降の Safari か、新しい Chrome で使ってください。');
} else {
  try {
    const stop = start(scriptBase());
    Object.defineProperty(g, KEY, { value: stop, configurable: true });
  } catch (e) {
    console.error('[黒曜伝]', e);
    alert(`黒曜伝: ${e instanceof Error ? e.message : String(e)}`);
  }
}
