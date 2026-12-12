/**
 * リンクのコピー（照・ハイライトのクリック・カードのリンクボタン）で、何をコピーするか。
 *
 * - indirect（間接）: 註ノートの註ブロックへのリンク [[註ノート#^id]]（キャンバス用のデータも一緒に）
 * - direct（直接）: 註を付けた所そのものへのリンク
 *     Web ページは #:~:text=、PDF は [[文書.pdf#page=…&selection=…]]、
 *     vault 内のノートは、引用を含むブロックへのリンク [[ノート#^id]]（見出しなら [[ノート#見出し]]）
 * - yaml: 註ブロック（```obsidiannot … ```）そのもの
 */
import { frontmatterRange, localIsoString, newAnnotationId, newBlockId, parseNote, serializeAnnotation } from './note.ts';
import { quoteOf, type Selector, type TextQuoteSelector } from './types.ts';
import { textFragmentUrl } from './url.ts';

export type LinkKind = 'indirect' | 'direct' | 'yaml';

export const DEFAULT_LINK_KIND: LinkKind = 'indirect';

export const LINK_KIND_LABELS: Record<LinkKind, string> = {
  indirect: '間接',
  direct: '直接',
  yaml: 'YAML',
};

export function isLinkKind(v: unknown): v is LinkKind {
  return v === 'indirect' || v === 'direct' || v === 'yaml';
}

/** Web ページの註の「直接」のリンク（#:~:text= のテキストフラグメント付きの URL） */
export function webDirectLink(source: string, selector: Selector[]): string {
  const q = selector.find((s): s is TextQuoteSelector => s.type === 'TextQuoteSelector');
  return textFragmentUrl(source, quoteOf({ selector }), q?.prefix, q?.suffix);
}

/**
 * 保存せずに作る註ブロック（照をハイライトにしないときに YAML としてコピーするもの）。
 * 保存する註と同じく、新しい id と作成日時を付ける
 */
export function draftAnnotationBlock(source: string, selector: Selector[], now = new Date()): string {
  return serializeAnnotation({ id: newAnnotationId(), created: localIsoString(now), source, selector });
}

/** 註ブロック（フェンスの行を含む）の、ノートに書かれているままの文字列。見つからなければ null */
export function annotationCodeBlock(noteText: string, annotationId: string): string | null {
  const a = parseNote(noteText).annotations.find(x => x.id === annotationId);
  if (!a) return null;
  return noteText
    .split('\n')
    .slice(a.startLine, a.blockEndLine + 1)
    .map(l => l.replace(/\r$/, ''))
    .join('\n');
}

/** ノートの中の、ブロックへの参照 */
export type BlockReference =
  /** 見出し（[[ノート#見出し]]） */
  | { heading: string }
  /** ブロック ID（[[ノート#^id]]）。changed なら text に ID を書き足した */
  | { blockId: string; text: string; changed: boolean };

const BLOCK_ID_AT_END_RE = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/;
const BLOCK_ID_LINE_RE = /^\s*\^([A-Za-z0-9-]+)\s*$/;
const HEADING_RE = /^ {0,3}#{1,6}(?:\s|$)/;
const LIST_ITEM_RE = /^\s*(?:[-+*]|\d{1,9}[.)])(?:\s|$)/;
const QUOTE_RE = /^ {0,3}>/;
const TABLE_RE = /^\s*\|/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const MATH_RE = /^\s*\$\$/;

/**
 * 本文の offset の位置を含むブロックへの参照を作る（Obsidian の「ブロックへのリンクをコピー」と同じ）。
 * ブロック ID がなければ付ける:
 * - 段落・リストの項目: 最後の行の末尾に ` ^id`
 * - コードブロック: 閉じのフェンスの次の行に `^id`
 * - 表・引用・コールアウト・数式: 空行を挟んで次の行に `^id`
 * frontmatter の中・空行などで参照を作れなければ null
 */
export function blockReference(text: string, offset: number, newId: () => string = newBlockId): BlockReference | null {
  const lines = text.split('\n');
  const plain = (i: number) => (lines[i] ?? '').replace(/\r$/, '');
  let line = 0;
  for (let off = 0; line < lines.length - 1 && off + lines[line].length < offset; line++) off += lines[line].length + 1;

  const fm = frontmatterRange(lines);
  if (fm && line <= fm.end) return null;

  // コードブロック・数式ブロックの範囲（フェンスの外の行だけを見て決める）
  type Range = { start: number; end: number; kind: 'code' | 'math' };
  const fenced: Range[] = [];
  for (let i = fm ? fm.end + 1 : 0; i < lines.length; i++) {
    const l = plain(i);
    const f = l.match(FENCE_RE);
    if (f) {
      let j = i + 1;
      const close = new RegExp(`^ {0,3}${f[1][0] === '`' ? '`' : '~'}{${f[1].length},}\\s*$`);
      while (j < lines.length && !close.test(plain(j))) j++;
      fenced.push({ start: i, end: Math.min(j, lines.length - 1), kind: 'code' });
      i = j;
    } else if (MATH_RE.test(l)) {
      // $$…$$ が一行で閉じていればその行だけ
      let j = /\$\$/.test(l.replace(MATH_RE, '')) ? i : i + 1;
      while (j < lines.length && j > i && !/\$\$/.test(plain(j))) j++;
      fenced.push({ start: i, end: Math.min(j, lines.length - 1), kind: 'math' });
      i = j;
    }
  }
  const inFence = (i: number) => fenced.find(r => r.start <= i && i <= r.end);

  const used = new Set<string>();
  for (const m of text.matchAll(/(?:^|\s)\^([A-Za-z0-9-]+)\s*$/gm)) used.add(m[1]);
  const freshId = () => {
    let id = newId();
    while (used.has(id)) id = newId();
    return id;
  };

  /** 末尾に ` ^id` を付ける（すでにあればそれ） */
  const atEnd = (last: number): BlockReference => {
    const l = plain(last);
    const m = l.match(BLOCK_ID_AT_END_RE);
    if (m) return { blockId: m[1], text, changed: false };
    const id = freshId();
    const out = [...lines];
    out[last] = `${l.replace(/\s+$/, '')} ^${id}`;
    return { blockId: id, text: out.join('\n'), changed: true };
  };
  /** ブロックの後ろの行に `^id` を置く（blank なら空行を挟む）。すでにあればそれ */
  const after = (last: number, blank: boolean): BlockReference => {
    const m = plain(last + 1).match(BLOCK_ID_LINE_RE) ?? (plain(last + 1).trim() === '' ? plain(last + 2).match(BLOCK_ID_LINE_RE) : null);
    if (m) return { blockId: m[1], text, changed: false };
    const id = freshId();
    const insert = blank ? ['', `^${id}`] : [`^${id}`];
    const next = lines[last + 1];
    if (next !== undefined && next.trim() !== '') insert.push('');
    const out = [...lines];
    out.splice(last + 1, 0, ...insert);
    return { blockId: id, text: out.join('\n'), changed: true };
  };

  const f = inFence(line);
  if (f) return after(f.end, f.kind === 'math');

  const l = plain(line);
  if (l.trim() === '') return null;
  if (HEADING_RE.test(l)) {
    const heading = l.replace(/^ {0,3}#{1,6}\s*/, '').replace(/\s+#+\s*$/, '').trim();
    return heading ? { heading } : null;
  }
  /** 行 i がふつうの文の行か（ブロックの区切りにならない行） */
  const isText = (i: number) => {
    const s = plain(i);
    return i >= 0 && i < lines.length && s.trim() !== '' && !inFence(i) && !HEADING_RE.test(s) && !(fm && i <= fm.end);
  };
  const extend = (from: number, ok: (i: number) => boolean) => {
    let end = from;
    while (ok(end + 1)) end++;
    return end;
  };

  if (TABLE_RE.test(l)) return after(extend(line, i => isText(i) && TABLE_RE.test(plain(i))), true);
  if (QUOTE_RE.test(l)) return after(extend(line, i => isText(i) && QUOTE_RE.test(plain(i))), true);

  // リストの項目（続きの行を含む）。上へたどって項目の行を探す
  let item = line;
  while (isText(item) && !LIST_ITEM_RE.test(plain(item))) item--;
  if (isText(item) && LIST_ITEM_RE.test(plain(item))) {
    return atEnd(extend(item, i => isText(i) && !LIST_ITEM_RE.test(plain(i)) && !QUOTE_RE.test(plain(i)) && !TABLE_RE.test(plain(i))));
  }

  // 段落
  const breaks = (i: number) => LIST_ITEM_RE.test(plain(i)) || QUOTE_RE.test(plain(i)) || TABLE_RE.test(plain(i));
  return atEnd(extend(line, i => isText(i) && !breaks(i)));
}
