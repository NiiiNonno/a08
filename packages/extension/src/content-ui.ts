/** content script の Shadow DOM 用 CSS */
import { uiThemeCss } from '@a08/core';

export const UI_CSS = `
:host { all: initial; }
${uiThemeCss(':host')}
* { box-sizing: border-box; }
.adder, .editor, .toast, .tip {
  position: absolute;
  font: 13px/1.5 var(--on-font);
  color: var(--on-fg);
  background: var(--on-bg);
  border: 1px solid var(--on-border);
  border-radius: var(--on-radius);
  box-shadow: var(--on-shadow);
}
.adder { display: flex; padding: 2px; gap: 2px; }
button.icon { display: inline-flex; align-items: center; justify-content: center; padding: 5px 7px; }
button svg { display: block; }
.adder[hidden], .editor[hidden], .toast[hidden], .tip[hidden] { display: none; }
button {
  font: inherit;
  color: inherit;
  background: transparent;
  border: none;
  border-radius: var(--on-radius-small);
  padding: 4px 10px;
  cursor: pointer;
  white-space: nowrap;
}
button:hover { background: var(--on-hover); }
button.primary { background: var(--on-accent); color: var(--on-accent-fg); }
button.primary:hover { background: var(--on-accent-hover); }
.editor .b-delete { color: var(--on-muted); }
.editor .b-delete[hidden] { display: none; }
.editor .b-delete.confirm { background: var(--on-danger); color: #fff; }
.editor { width: 340px; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.editor .quote {
  max-height: 5.5em;
  overflow: auto;
  color: var(--on-muted);
  border-left: 3px solid var(--on-quote-bar);
  padding-left: 8px;
  white-space: pre-wrap;
}
.editor textarea {
  font: inherit;
  color: inherit;
  background: var(--on-bg2);
  border: 1px solid var(--on-border);
  border-radius: var(--on-radius-small);
  min-height: 6em;
  resize: vertical;
  padding: 6px;
  outline: none;
}
.editor textarea:focus { border-color: var(--on-accent); }
.editor .row { display: flex; gap: 6px; align-items: center; }
.editor .hint { flex: 1; color: var(--on-faint); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.toast {
  position: fixed;
  right: 16px;
  top: 16px;
  padding: 8px 14px;
}
.toast.error { border-color: var(--on-danger-border); color: var(--on-danger); }
.toast code {
  display: block;
  margin-top: 2px;
  font: 12px var(--on-mono);
  opacity: .75;
  max-width: 420px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.markers { position: fixed; top: 0; left: 0; width: 0; height: 0; }
.marker {
  position: absolute;
  width: 5px;
  border-radius: 3px;
  background: var(--c, rgba(255,200,0,.8));
  opacity: .75;
  cursor: pointer;
}
.marker:hover, .marker.hover { opacity: 1; width: 7px; }
.tip {
  position: fixed;
  max-width: 360px;
  padding: 6px 10px;
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-word;
  pointer-events: none;
}
`;
