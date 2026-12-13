/**
 * 拡張内部（background / content script / side panel）のメッセージ。
 */
import { DEFAULT_IGNORE_SELECTORS } from '@a08/core/anchoring';
import type { EventMap, EventType, HostOptions, NoteView, RequestMap, RequestType, StyleConfig, ThemeInfo } from '@a08/core';

export type Settings = {
  port: number;
  token: string;
  /** 対訳型翻訳などで挿入される要素。テキストとして扱わない */
  ignoreSelectors: string[];
};

export { DEFAULT_IGNORE_SELECTORS };

export const DEFAULT_SETTINGS: Settings = {
  port: 27183,
  token: '',
  ignoreSelectors: DEFAULT_IGNORE_SELECTORS,
};

export async function loadSettings(): Promise<Settings> {
  const s = (await chrome.storage.local.get('settings')).settings as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(s ?? {}) };
}

export type ConnectionStatus = {
  state: 'connected' | 'connecting' | 'disconnected' | 'unauthorized' | 'no-token';
  vault?: string;
  folder?: string;
  styles?: StyleConfig;
  theme?: ThemeInfo;
  /** Obsidian 側の設定（照でリンクをコピーするか など） */
  options?: HostOptions;
  error?: string;
};

export type PageInfo = {
  url: string;
  uris: string[];
  title: string;
  notePath: string | null;
  anchored: number;
  total: number;
  /** 特定できなかった註の id */
  orphans: string[];
};

/** → background */
export type BgMessage =
  | { kind: 'rpc'; type: RequestType; params: unknown }
  | { kind: 'status' }
  | { kind: 'reconnect' }
  | { kind: 'contentReady' }
  | { kind: 'openSidePanel' }
  /** content script が入っていないタブに入れる */
  | { kind: 'ensureContent'; tabId: number }
  /** クリップボードへ書く（offscreen document 経由） */
  | { kind: 'copyText'; text: string; data?: Record<string, string> };

export type RpcReply<T extends RequestType = RequestType> =
  | { ok: true; result: RequestMap[T]['result'] }
  | { ok: false; error: { code: string; message: string; data?: unknown } };

/** background → content script / side panel */
export type Broadcast =
  | { kind: 'event'; event: EventType; data: EventMap[EventType] }
  /** 接続状態の変化の通知（要求の { kind: 'status' } と区別する） */
  | { kind: 'statusChanged'; status: ConnectionStatus };

/** → content script */
export type ContentMessage =
  | { kind: 'pageInfo' }
  | { kind: 'scrollTo'; id: string; flash?: boolean }
  | { kind: 'annotateSelection' }
  /** 既にある註のコメントを、ページの入力欄で編集する（サイドパネルで註文をダブルクリック） */
  | { kind: 'editAnnotation'; id: string }
  | { kind: 'hoverAnnotation'; id: string | null }
  | Broadcast;

/** content script / side panel が受けられるかを判定する URL */
export function isScriptableUrl(url: string | undefined): boolean {
  return !!url && /^(https?|file):/i.test(url) && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i.test(url);
}

/** content script → side panel */
export type PanelMessage =
  | { kind: 'focusAnnotation'; id: string; path: string }
  | { kind: 'pageChanged'; info: PageInfo }
  | { kind: 'noteUpdated'; note: NoteView | null };

export async function rpc<T extends RequestType>(
  type: T,
  params: RequestMap[T]['params'],
): Promise<RequestMap[T]['result']> {
  const reply = (await chrome.runtime.sendMessage({ kind: 'rpc', type, params } satisfies BgMessage)) as
    | RpcReply<T>
    | undefined;
  if (!reply) throw Object.assign(new Error('拡張のバックグラウンドが応答しません'), { code: 'no_background' });
  if (!reply.ok) throw Object.assign(new Error(reply.error.message), reply.error);
  return reply.result;
}
