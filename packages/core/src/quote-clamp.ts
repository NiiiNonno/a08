/**
 * 註カードの引用を、決めた行数までに縮めて表示する（長い引用でカードが伸びすぎないように）。
 *
 * - 引用（.obsidiannot-quote）に is-clamped と行数（--obsidiannot-quote-lines）を付けると、CSS で高さを抑える
 * - はみ出しているときだけ is-overflowing を付け、末尾にリーダ（…）を出す
 * - リーダを押すと全文を出す
 * Obsidian のカードと、サイドパネル（Obsidian で描いた HTML を受け取る）の両方で使う
 */

export const QUOTE_CLAMPED_CLASS = 'is-clamped';
export const QUOTE_OVERFLOWING_CLASS = 'is-overflowing';
export const QUOTE_MORE_CLASS = 'obsidiannot-quote-more';

/** 引用を lines 行までに縮める（0 なら縮めない）。リーダを足す */
export function clampQuote(quote: HTMLElement, lines: number) {
  if (!(lines > 0)) return;
  quote.classList.add(QUOTE_CLAMPED_CLASS);
  quote.style.setProperty('--obsidiannot-quote-lines', String(Math.floor(lines)));
  const more = quote.ownerDocument.createElement('button');
  more.className = QUOTE_MORE_CLASS;
  more.type = 'button';
  more.textContent = '…';
  more.setAttribute('aria-label', '引用をすべて表示');
  quote.append(more);
  watchQuoteClamp(quote);
}

/** 引用を全部出す */
export function expandQuote(quote: HTMLElement) {
  quote.classList.remove(QUOTE_CLAMPED_CLASS, QUOTE_OVERFLOWING_CLASS);
  quote.querySelector(`.${QUOTE_MORE_CLASS}`)?.remove();
  observers.get(quote.ownerDocument)?.unobserve(quote);
}

/** リーダが押されたなら、その引用を展開して true（カードのクリック処理より先に呼ぶ） */
export function handleQuoteMoreClick(target: EventTarget | null): boolean {
  const more = (target as Element | null)?.closest?.(`.${QUOTE_MORE_CLASS}`);
  const quote = more?.closest<HTMLElement>(`.${QUOTE_CLAMPED_CLASS}`);
  if (!quote) return false;
  expandQuote(quote);
  return true;
}

/** el の中の縮めた引用を見張る（HTML として受け取って入れた後に呼ぶ） */
export function watchQuoteClamps(el: ParentNode) {
  for (const q of Array.from(el.querySelectorAll<HTMLElement>(`.obsidiannot-quote.${QUOTE_CLAMPED_CLASS}`))) watchQuoteClamp(q);
}

const observers = new WeakMap<Document, ResizeObserver>();
/** 一度は画面に付いた引用 */
const shown = new WeakSet<Element>();

/** 大きさが変わるたびに、はみ出しているかを付け直す */
function watchQuoteClamp(quote: HTMLElement) {
  const doc = quote.ownerDocument;
  const view = doc.defaultView;
  if (!view || typeof view.ResizeObserver !== 'function') return;
  let ro = observers.get(doc);
  if (!ro) {
    ro = new view.ResizeObserver(entries => {
      for (const e of entries) {
        const q = e.target as HTMLElement;
        // 画面から外れたものは見張りをやめる（描いた直後で、まだ画面に付いていないものは待つ）
        if (!q.isConnected) {
          if (shown.has(q)) ro!.unobserve(q);
          continue;
        }
        shown.add(q);
        q.classList.toggle(QUOTE_OVERFLOWING_CLASS, q.scrollHeight > q.clientHeight + 1);
      }
    });
    observers.set(doc, ro);
  }
  ro.observe(quote);
}
