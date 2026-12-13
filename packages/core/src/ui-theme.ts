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

/** Obsidian のテーマの色（プラグインが theme.json に書く。明るい・暗いのそれぞれ、最後に使ったときのもの） */
export type ObsidianThemeSnapshot = { light?: Record<string, string>; dark?: Record<string, string> };

/** 黒曜伝の UI の変数 ← Obsidian の CSS 変数 */
const OBSIDIAN_VAR_MAP: [string, string][] = [
  ['--on-fg', '--text-normal'],
  ['--on-muted', '--text-muted'],
  ['--on-faint', '--text-faint'],
  ['--on-bg', '--background-primary'],
  ['--on-bg2', '--background-secondary'],
  ['--on-border', '--background-modifier-border'],
  ['--on-hover', '--background-modifier-hover'],
  ['--on-accent', '--interactive-accent'],
  ['--on-accent-hover', '--interactive-accent-hover'],
  ['--on-accent-fg', '--text-on-accent'],
  ['--on-tag', '--tag-color'],
  // 引用の線は、Obsidian の引用（blockquote）の線の色（既定ではアクセントカラー）
  ['--on-quote-bar', '--blockquote-border-color'],
  ['--on-quote-bar', '--interactive-accent'],
];

/**
 * Obsidian のテーマの色で、uiThemeCss の変数を上書きする CSS。
 * 明るい・暗いのうち、記録のあるほうだけを、その配色のときに使う
 */
export function obsidianThemeCss(selector: string, theme: ObsidianThemeSnapshot | null | undefined): string {
  if (!theme) return '';
  const block = (vars: Record<string, string> | undefined) => {
    if (!vars) return '';
    const decls: string[] = [];
    const done = new Set<string>();
    for (const [ours, theirs] of OBSIDIAN_VAR_MAP) {
      const v = vars[theirs];
      // 値に CSS の区切りが入っていたら使わない（ファイルは vault にあるので、念のため）。先に書いたほうを優先
      if (done.has(ours) || typeof v !== 'string' || !v || /[;{}<>]/.test(v)) continue;
      decls.push(`${ours}: ${v};`);
      done.add(ours);
    }
    return decls.length ? `${selector} { ${decls.join(' ')} }` : '';
  };
  const light = block(theme.light);
  const dark = block(theme.dark);
  return [
    light && `@media (prefers-color-scheme: light) { ${light} }`,
    dark && `@media (prefers-color-scheme: dark) { ${dark} }`,
  ]
    .filter(Boolean)
    .join('\n');
}
