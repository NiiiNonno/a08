/**
 * HTML の文字列にしたとき崩れないよう、中にブロック要素（埋め込みの <div> など）を含む <p> を <div> にする。
 * HTML として読み直すと、<p> は中の <div> などの手前で閉じられ、埋め込みの中身が外に出てしまう
 * （Obsidian は ![[…]] の埋め込みを <p><span class="internal-embed"><div>…</div></span></p> と描く）
 */
export function blockParagraphsToDivs(el: HTMLElement) {
  const BLOCK =
    'address, article, aside, blockquote, details, dialog, div, dl, fieldset, figcaption, figure, footer, form, ' +
    'h1, h2, h3, h4, h5, h6, header, hgroup, hr, main, menu, nav, ol, p, pre, section, summary, table, ul';
  for (const p of Array.from(el.querySelectorAll('p'))) {
    if (!p.querySelector(BLOCK)) continue;
    const div = el.ownerDocument.createElement('div');
    for (const a of Array.from(p.attributes)) div.setAttribute(a.name, a.value);
    div.classList.add('obsidiannot-p');
    div.append(...Array.from(p.childNodes));
    p.replaceWith(div);
  }
}
