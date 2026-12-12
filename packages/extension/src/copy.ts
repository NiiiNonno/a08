/**
 * 註のコピー（照・ハイライトのクリック・サイドパネルのカードのリンクボタンで共通）。
 * 何をコピーするかは Obsidian 側の設定（HostOptions.linkKind）に従う:
 * - 間接: 註ノートの註ブロックへのリンク [[ノート#^id]]（キャンバス用のデータも一緒に）
 * - 直接: ページの該当箇所へのリンク（#:~:text=）
 * - YAML: 註ブロック（```obsidiannot）そのもの
 */
import {
  CANVAS_CLIPBOARD_TYPE,
  annotationCodeBlock,
  canvasClipboardData,
  quoteOf,
  textFragmentUrl,
  writeClipboardData,
  type LinkKind,
  type NoteView,
  type TextQuoteSelector,
} from '@a08/core';
import { rpc } from './messages.ts';

export type AnnotationClip = {
  text: string;
  /** text/plain 以外にクリップボードに入れるもの（キャンバス用のデータ） */
  data: Record<string, string>;
  /** 知らせる文（「リンクをコピーしました（間接）」など） */
  message: string;
  /** 間接のリンクを作るときにブロック ID を付けたら、新しいノート */
  note: NoteView;
};

/**
 * コピーするものを作る。link は、照で註を作ったときに返ってきた間接のリンク（あれば問い合わせない）
 */
export async function annotationClip(note: NoteView, id: string, kind: LinkKind, link?: string): Promise<AnnotationClip> {
  if (kind === 'yaml') {
    const text = annotationCodeBlock(note.content, id);
    if (!text) throw new Error('註ブロックが見つかりません');
    return { text, data: {}, message: '註ブロックをコピーしました（YAML）', note };
  }
  if (kind === 'direct') {
    const a = note.annotations.find(x => x.id === id);
    if (!a?.source || !/^https?:/i.test(a.source)) throw new Error('ページへのリンクを作れません');
    const q = a.selector.find((s): s is TextQuoteSelector => s.type === 'TextQuoteSelector');
    const text = textFragmentUrl(a.source, quoteOf(a), q?.prefix, q?.suffix);
    return { text, data: {}, message: 'リンクをコピーしました（直接）', note };
  }
  let current = note;
  if (!link) {
    // ブロック ID がなければ Obsidian 側で付けてもらう
    const r = await rpc('linkToAnnotation', { path: note.path, id });
    current = r.note;
    link = r.link;
  }
  const blockId = current.annotations.find(a => a.id === id)?.blockId;
  const data: Record<string, string> = blockId ? { [CANVAS_CLIPBOARD_TYPE]: canvasClipboardData(current.path, blockId) } : {};
  return { text: link, data, message: 'リンクをコピーしました（間接）', note: current };
}

/**
 * クリップボードに書く。data があれば（キャンバス用のデータなど）一緒に入れる。
 * 独自の形式は copy イベントでしか書けないので、まずそれを試す。
 * http のページなどで navigator.clipboard が使えなければ、拡張側（offscreen document）で書く
 */
export async function writeClipboard(text: string, data: Record<string, string> = {}): Promise<boolean> {
  const all = { 'text/plain': text, ...data };
  if (Object.keys(data).length && writeClipboardData(document, all)) return true;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      return Boolean(await chrome.runtime.sendMessage({ kind: 'copyText', text, data: all }));
    } catch {
      return false;
    }
  }
}

/** ボタンなどの説明 */
export function copyLabel(kind: LinkKind): string {
  return kind === 'yaml' ? '註ブロックをコピー（YAML）' : kind === 'direct' ? 'ページの該当箇所へのリンクをコピー（直接）' : '註ブロックへのリンクをコピー（間接）';
}
