/**
 * ページの側（bookmarklet で入れた page.js）と、シートの iframe（sheet.html、別オリジン）とのやり取り。
 *
 * 1. ページの側が iframe を差し込み、読み込みが終わったら MessageChannel の片方を付けて hello を送る
 *    （宛先のオリジンを iframe のオリジンに限る）
 * 2. iframe は親ウィンドウからの最初の hello だけを受け、送り元のオリジン（= ページのオリジン）を覚える
 * 3. 以後は MessagePort で、ここに書いた要求と通知だけをやり取りする
 *
 * コメント・タグはページの側に渡さない。ページが知るのは、id・selector・どのハイライトで塗るかだけ。
 * 消す・書き換えるといった操作は、シートの中の画面からしか起こせない（ここには入れない）。
 */
import type { Selector } from '@a08/core';

export const HELLO = 'obsidiannot-mobile-hello';
export const PROTOCOL_VERSION = 1;

export type Hello = { type: typeof HELLO; v: number };

/** ページの情報（註を探す・作るときの手がかり） */
export type PageRef = {
  /** 今の URL（# 以下を除く） */
  url: string;
  /** このページを指す URI（正規化した URL・canonical・DOI など） */
  uris: string[];
  title: string;
};

/** ページの側に渡す註（コメント・タグは含めない） */
export type PageAnnotation = {
  id: string;
  selector: Selector[];
  /** 註をつけたページの URL。同じ文書なら位置情報も使って探す */
  source: string;
  /** 塗るハイライトの名前（obsidiannot-t0 など） */
  names: string[];
};

export type HighlightStyles = {
  /** ::highlight() の CSS */
  css: string;
  /** スタイルのタグの数（重なりの順を決める） */
  tagCount: number;
  /** Obsidian のテーマの色で UI の変数を上書きする CSS（:host 向け。なければ空） */
  ui?: string;
  /**
   * WebKit（iOS のブラウザ・Safari）向けの css。WebKit は ::highlight() の下線・打ち消し線を描かないので、
   * 線を、線の色を淡くした背景色に置き換えたもの（WebKit が直るまでの代わり）
   */
  cssWebKit?: string;
};

export type OpenResult = {
  annotations: PageAnnotation[];
  styles: HighlightStyles;
  /** テキストとして扱わない要素のセレクタ */
  ignoreSelectors: string[];
};

/** ページ → シートの要求 */
export type RequestMap = {
  /** ページを開いた（移動した）。このページの註を返す */
  open: { params: { page: PageRef }; result: OpenResult };
  /** 選択範囲に註をつける入力欄を開く */
  annotate: { params: { page: PageRef; selector: Selector[] }; result: null };
  /** 照: コメントのない註をすぐ作る */
  shou: { params: { page: PageRef; selector: Selector[] }; result: { id: string } };
  /** 点にある註を表示する（タップしたハイライト） */
  show: { params: { ids: string[] }; result: null };
  /** このページの註の一覧を出す（右下のボタン） */
  list: { params: Record<string, never>; result: null };
  /** ページの中に見つからなかった註の id（探し直すたびに送る） */
  missing: { params: { ids: string[] }; result: null };
  /** ハイライトのない所を押した。一部・全部・選単なら閉じる（編輯中は閉じない） */
  dismiss: { params: Record<string, never>; result: null };
};
export type RequestType = keyof RequestMap;

export type Request = { id: number; type: RequestType; params: unknown };
export type Reply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

/** closed: 最小、view: 一部、list: 全部、edit: 編輯、menu: 選単 */
export type SheetMode = 'closed' | 'view' | 'list' | 'edit' | 'menu';
/** シートの大きさ。small は中身に合わせた低い表示（上限あり）、full は見えている範囲の上端近くまで */
export type SheetSize = 'small' | 'full';

/** シート → ページの通知 */
export type Notice =
  | { type: 'ready'; v: number }
  /** 註が増えた・変わった・消えた（スタイルが変わったら styles も） */
  | { type: 'changed'; annotations: PageAnnotation[]; styles?: HighlightStyles }
  /** 同期の様子（送っていない操作がある・ログインしていない、を右下のボタンに小さく出す） */
  | { type: 'sync'; pending: number; loggedIn: boolean }
  /** シートの状態。height は見せる高さ（px、閉じていれば 0） */
  | { type: 'sheet'; mode: SheetMode; height: number }
  /** その註までスクロールして強調する */
  | { type: 'focus'; id: string }
  /** 下書き中の範囲（入力欄を閉じたら null） */
  | { type: 'draft'; selector: Selector[] | null }
  /** 知らせる */
  | { type: 'toast'; text: string; error?: boolean }
  /** 終了する */
  | { type: 'quit' };
