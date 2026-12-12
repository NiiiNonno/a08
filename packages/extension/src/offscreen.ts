/**
 * クリップボードへの書き込み専用の offscreen document。
 * ページ側で navigator.clipboard が使えないとき（http のページなど）に background から使う。
 */
import { writeClipboardData } from '@a08/core';

chrome.runtime.onMessage.addListener((msg: { kind?: string; text?: string; data?: Record<string, string> }, _sender, sendResponse) => {
  if (msg?.kind !== 'offscreenCopy' || typeof msg.text !== 'string') return false;
  const ta = document.getElementById('t') as HTMLTextAreaElement;
  // キャンバス用のデータなども一緒に書くとき
  ta.value = msg.text;
  ta.select();
  if (msg.data && writeClipboardData(document, msg.data)) {
    sendResponse(true);
    return false;
  }
  sendResponse(document.execCommand('copy'));
  return false;
});
