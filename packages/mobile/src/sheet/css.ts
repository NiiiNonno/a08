/** シートの CSS。色などの決まった値は拡張版と共通（uiThemeCss） */
import { uiThemeCss } from '@a08/core';

export const SHEET_CSS = `
${uiThemeCss(':root')}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: transparent; }
/* 見せる高さ（#sheet）の下は、シートの色で埋めておく（ずらしている途中に見えても困らないように） */
body { display: flex; flex-direction: column; overflow: hidden; }
body::after { content: ""; flex: 1; background: var(--on-bg); }
body {
  font: 16px/1.6 var(--on-font);
  color: var(--on-fg);
  -webkit-text-size-adjust: 100%;
  -webkit-tap-highlight-color: transparent;
}
#sheet {
  position: relative;
  flex: none;
  height: 0;
  display: flex;
  flex-direction: column;
  background: var(--on-bg);
  border-top: 1px solid var(--on-border);
  border-radius: 14px 14px 0 0;
  overflow: hidden;
}
/* 上端（払う・押すの当たる所）は少し色を変えて、どこまでかわかるようにする */
header { flex: none; padding: 0 4px; background: var(--on-bg2); border-bottom: 1px solid var(--on-border); touch-action: none; user-select: none; -webkit-user-select: none; }
.grip-area { display: flex; justify-content: center; padding: 6px 0 2px; cursor: pointer; }
.grip { width: 36px; height: 5px; border-radius: 3px; background: var(--on-border); }
.bar { display: flex; align-items: center; gap: 2px; min-height: 40px; }
h1 { flex: 1; margin: 0; padding: 0 4px; font-size: 14px; font-weight: 600; color: var(--on-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
main { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
#content { padding: 4px 12px 12px; display: flex; flex-direction: column; }
body[data-size="full"] #content { min-height: 100%; }

button {
  font: inherit;
  font-size: 15px;
  color: inherit;
  background: transparent;
  border: none;
  border-radius: var(--on-radius);
  min-height: 40px;
  min-width: 40px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  touch-action: manipulation;
}
button.icon { padding: 0; }
header button { color: var(--on-muted); }
/* 上端のボタンは、状態ごとに出すものを変える */
body:not([data-mode="menu"]) .b-back,
body[data-mode="menu"] .b-close,
body:not([data-mode="view"]) .b-list,
body:not([data-mode="list"]) .b-menu { display: none; }
button svg { display: block; flex: none; }
button:active { background: var(--on-hover); }
button.primary { background: var(--on-accent); color: var(--on-accent-fg); }
button.primary:active { background: var(--on-accent-hover); }
button.danger { color: var(--on-danger); border: 1px solid var(--on-danger-border); }

.obsidiannot-quote {
  margin: 0;
  padding: 0 0 0 10px;
  border-left: 3px solid var(--on-quote-bar);
  color: var(--on-muted);
  white-space: pre-wrap;
  word-break: break-word;
}
.obsidiannot-quote.is-clamped { position: relative; max-height: calc(var(--obsidiannot-quote-lines, 3) * 1lh); overflow: hidden; }
.obsidiannot-quote-more {
  display: none;
  position: absolute;
  right: 0;
  bottom: 0;
  height: 1lh;
  min-height: 0;
  min-width: 0;
  padding: 0 4px 0 2em;
  border-radius: 0;
  background: linear-gradient(to right, transparent, var(--on-bg) 1.6em);
  color: var(--on-muted);
  line-height: inherit;
}
.obsidiannot-quote.is-clamped.is-overflowing .obsidiannot-quote-more { display: block; }
/* 指で押しやすく: 見た目より広く当たるように */
.obsidiannot-quote-more::before { content: ""; position: absolute; inset: -12px -8px; }

.editor { display: flex; flex-direction: column; gap: 6px; padding-top: 2px; }
body[data-size="full"] .editor { flex: 1; }
.editor textarea {
  font: inherit;
  font-size: 16px;
  color: inherit;
  background: var(--on-bg2);
  border: 1px solid var(--on-border);
  border-radius: var(--on-radius);
  padding: 8px 10px;
  min-height: 5.5em;
  resize: none;
  outline: none;
  width: 100%;
}
body[data-size="full"] .editor textarea { flex: 1; }
.editor textarea:focus { border-color: var(--on-accent); }
.row { display: flex; align-items: center; gap: 8px; }
.row .spacer { flex: 1; }
.row .ask { font-size: 14px; color: var(--on-muted); }
.row button.icon { color: var(--on-muted); }
.row button.primary { color: var(--on-accent-fg); min-width: 56px; border-radius: 20px; }

.card {
  padding: 6px 0 10px;
  cursor: pointer;
  touch-action: manipulation;
  user-select: none;
  -webkit-user-select: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.card + .card { border-top: 1px solid var(--on-border); padding-top: 8px; }
.card.missing .obsidiannot-quote, .card.missing .comment { opacity: .7; }
.missing-note { font-size: 12px; color: var(--on-danger); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.comment { white-space: pre-wrap; word-break: break-word; }
.tag { color: var(--on-tag, var(--on-accent)); }
.meta { display: flex; align-items: baseline; gap: 8px; font-size: 11px; line-height: 1.4; color: var(--on-faint); }
.meta .date { opacity: .8; letter-spacing: .02em; }
.empty { margin: 8px 0; color: var(--on-muted); }
.notice { margin: 4px 0 8px; padding: 4px 8px 0; border: 1px solid var(--on-border); border-radius: var(--on-radius); background: var(--on-bg2); }
.notice p { margin: 4px 0; font-size: 14px; color: var(--on-muted); }
.notice .item { padding: 0; color: var(--on-accent); }
.status { margin: 4px 8px 8px; font-size: 14px; color: var(--on-muted); }
.status.error { color: var(--on-danger, #c0392b); }
.item { width: 100%; justify-content: flex-start; padding: 0 8px; min-height: 44px; }
.item + .item { border-top: 1px solid var(--on-border); border-radius: 0; }
.item:disabled { color: var(--on-faint); cursor: default; }
.dialog {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
  padding: 16px;
  background: color-mix(in srgb, var(--on-bg) 94%, transparent);
  z-index: 2;
}
.dialog[hidden] { display: none; }
.dialog p { margin: 0; text-align: center; }
.dialog .row { justify-content: center; }
.dialog button { border: 1px solid var(--on-border); }
.dialog button.danger { border-color: var(--on-danger-border); }
`;
