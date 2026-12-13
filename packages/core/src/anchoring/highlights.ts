/**
 * CSS Custom Highlight API でハイライトを描く（ページの DOM は書き換えない）。
 * 拡張版の content script と、モバイル版（bookmarklet）のページの側で共通に使う。
 */
import { HIGHLIGHT_PREFIX, highlightName } from '../styles.ts';

export function highlightsSupported(): boolean {
  return typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
}

/** 一時的なハイライト（ホバー中・強調中） */
export type TransientKey = 'hover' | 'focus';

const TRANSIENT_PRIORITY: Record<TransientKey, number> = { hover: 900, focus: 1000 };

/** 註ごとのハイライト名と範囲を、ハイライト名ごとの範囲にまとめる */
export function groupRanges(items: Iterable<{ names: string[]; ranges: Range[] }>): Map<string, Range[]> {
  const groups = new Map<string, Range[]>();
  for (const { names, ranges } of items) {
    for (const n of names) {
      if (!groups.has(n)) groups.set(n, []);
      groups.get(n)!.push(...ranges);
    }
  }
  return groups;
}

export class HighlightPainter {
  /** このインスタンスが登録した Highlight（同じ名前を別のインスタンスが使っても消さない） */
  private mine = new Map<string, Highlight>();
  private used = new Set<string>();
  readonly supported = highlightsSupported();

  private set(name: string, h: Highlight) {
    CSS.highlights.set(name, h);
    this.mine.set(name, h);
  }

  private delete(name: string) {
    const h = this.mine.get(name);
    this.mine.delete(name);
    if (h && CSS.highlights?.get(name) === h) CSS.highlights.delete(name);
  }

  /** ハイライト名ごとの範囲で塗り直す。tagCount はスタイルのタグの数（上にあるタグほど手前に描く） */
  paint(groups: Map<string, Range[]>, tagCount: number) {
    if (!this.supported) return;
    for (const n of this.used) if (!groups.has(n)) this.delete(n);
    this.used.clear();
    for (const [n, ranges] of groups) {
      const h = new Highlight(...ranges);
      const m = n.startsWith(`${HIGHLIGHT_PREFIX}t`) ? n.slice(HIGHLIGHT_PREFIX.length).match(/^t(\d+)$/) : null;
      h.priority = m ? 10 + (tagCount - Number(m[1])) : 1;
      this.set(n, h);
      this.used.add(n);
    }
  }

  /** ホバー中・強調中の註を強める（ranges が null なら消す） */
  setTransient(key: TransientKey, ranges: Range[] | null) {
    if (!this.supported) return;
    const name = highlightName(key);
    if (ranges?.length) {
      const h = new Highlight(...ranges);
      h.priority = TRANSIENT_PRIORITY[key];
      this.set(name, h);
    } else {
      this.delete(name);
    }
  }

  /** 登録したものを全部消す */
  clear() {
    for (const n of [...this.mine.keys()]) this.delete(n);
    this.used.clear();
  }
}
