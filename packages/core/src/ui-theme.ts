/**
 * 入力欄・註の表示の見た目の決まった値（色・角の丸み・影・引用の線）。
 * 拡張版の content script の UI と、モバイル版のシート・操作バーで共通に使う。
 * 形（大きさ・並べ方）はそれぞれで決める。
 */

/** selector（:host・:root など）に CSS 変数を置く。暗い配色にも合わせる */
export function uiThemeCss(selector: string): string {
  return `
${selector} {
  --on-font: system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif;
  --on-mono: ui-monospace, Menlo, Consolas, monospace;
  --on-fg: #1f2328;
  --on-muted: #57606a;
  --on-faint: #8c959f;
  --on-bg: #ffffff;
  --on-bg2: #f6f8fa;
  --on-border: rgba(0,0,0,.15);
  --on-hover: rgba(0,0,0,.07);
  --on-accent: #2f6fde;
  --on-accent-hover: #255fc4;
  --on-accent-fg: #ffffff;
  --on-danger: #b42318;
  --on-danger-border: #d93025;
  --on-quote-bar: rgba(255,190,0,.9);
  --on-radius: 8px;
  --on-radius-small: 6px;
  --on-shadow: 0 4px 16px rgba(0,0,0,.18);
}
@media (prefers-color-scheme: dark) {
  ${selector} {
    --on-fg: #e6edf3;
    --on-muted: #9da7b3;
    --on-bg: #22272e;
    --on-bg2: #1c2128;
    --on-border: rgba(255,255,255,.15);
    --on-hover: rgba(255,255,255,.1);
    --on-danger: #ff7b72;
    --on-danger-border: #f85149;
  }
}
`;
}
