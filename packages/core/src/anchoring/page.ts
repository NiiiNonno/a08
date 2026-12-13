/**
 * ページの情報（註を探す手がかり）と、註の所へのスクロール。拡張版とモバイル版で共通に使う。
 */
import { normalizeUri } from '../url.ts';

/** 対訳型翻訳などで挿入される要素の既定（テキストとして扱わない） */
export const DEFAULT_IGNORE_SELECTORS = [
  // Immersive Translate（沉浸式翻译）
  '.immersive-translate-target-wrapper',
  '[data-immersive-translate-translation-element-mark]',
];

function absUrl(href: string | null | undefined): string | null {
  if (!href) return null;
  try {
    return new URL(href, location.href).toString();
  } catch {
    return null;
  }
}

function meta(...names: string[]): string | null {
  for (const n of names) {
    const el = document.querySelector<HTMLMetaElement>(`meta[name="${n}" i], meta[property="${n}" i]`);
    const v = el?.content?.trim();
    if (v) return v;
  }
  return null;
}

/** 今のページの URL（# 以下を除く）・このページを指す URI の候補（canonical・DOI など）・タイトル */
export function pageCandidates(): { url: string; uris: string[]; title: string } {
  const url = location.href.replace(/#.*$/, '');
  const list: (string | null)[] = [url];
  list.push(absUrl(document.querySelector<HTMLLinkElement>('link[rel~="canonical" i]')?.getAttribute('href')));
  list.push(absUrl(meta('og:url')));
  const doi = meta('citation_doi', 'dc.identifier', 'prism.doi', 'bepress_citation_doi');
  if (doi) {
    const m = doi.match(/(10\.\d{4,9}\/\S+)/);
    if (m) list.push(`https://doi.org/${m[1]}`);
  }
  const arxiv = meta('citation_arxiv_id');
  if (arxiv) list.push(`https://arxiv.org/abs/${arxiv}`);
  const seen = new Set<string>();
  const uris: string[] = [];
  for (const u of list) {
    if (!u || !/^(https?|file):/i.test(u)) continue;
    const n = normalizeUri(u);
    if (seen.has(n)) continue;
    seen.add(n);
    uris.push(u === url ? n : u);
  }
  const title = (document.title || meta('citation_title', 'og:title', 'dc.title') || url).trim();
  return { url, uris, title };
}

/**
 * node を含む、内側のスクロール領域のうち最も近いもの。なければ null（ウィンドウ全体がスクロールするページ）。
 * Obsidian Publish などは本文が独自のスクロール領域の中にある。
 */
export function scrollableAncestor(node: Node): HTMLElement | null {
  let el: Element | null = node instanceof Element ? node : node.parentElement;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 1) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') return el;
    }
    el = el.parentElement;
  }
  return null;
}

/**
 * 範囲が、見える所の上から 1/3 に来るようにスクロールする。
 * visibleHeight は、画面の上から何 px までが見えているか（下に何かを重ねているとき）
 */
export function scrollToRange(range: Range, visibleHeight = innerHeight) {
  const rect = range.getBoundingClientRect();
  const el = range.startContainer.parentElement;
  const sc = scrollableAncestor(range.startContainer);
  if (rect.height === 0 && el) {
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } else if (sc) {
    // 本文が内側のスクロール領域にあるページ: その領域をスクロールする
    let b = sc.getBoundingClientRect();
    if (b.bottom < 0 || b.top > visibleHeight) {
      sc.scrollIntoView({ block: 'nearest' });
      b = sc.getBoundingClientRect();
    }
    const visibleH = Math.min(b.bottom, visibleHeight) - Math.max(b.top, 0);
    sc.scrollTo({ top: sc.scrollTop + (rect.top - b.top) - visibleH / 3, behavior: 'smooth' });
  } else {
    scrollTo({ top: rect.top + scrollY - visibleHeight / 3, behavior: 'smooth' });
  }
}
