/** ページの側の UI（閉じた Shadow DOM）の CSS。色などの決まった値は拡張版と共通（uiThemeCss） */
import { uiThemeCss } from '@a08/core';

export const PAGE_CSS = `
:host { all: initial; }
${uiThemeCss(':host')}
* { box-sizing: border-box; }
.dock {
  /*
   * ふだんはブラウザに下端へ付けさせ、JS では動かさない。拡大中・キーボードが出ているときだけ JS で見えている範囲に合わせる。
   * 独立した合成レイヤーにしておくと、iOS でアドレスバーが出入りするときも下端から離れない
   */
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  transform: translate3d(0, 0, 0);
  transform-origin: 0 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  pointer-events: none;
  font: 16px/1.5 var(--on-font);
  color: var(--on-fg);
  -webkit-text-size-adjust: 100%;
  -webkit-tap-highlight-color: transparent;
}
.dock.floating { right: auto; bottom: auto; }
.dock > * { pointer-events: auto; }
.dock [hidden] { display: none !important; }
.toast {
  align-self: center;
  margin: 0 16px 10px;
  max-width: calc(100% - 32px);
  padding: 10px 16px;
  font-size: 14px;
  background: var(--on-bg);
  border: 1px solid var(--on-border);
  border-radius: var(--on-radius);
  box-shadow: var(--on-shadow);
  pointer-events: none;
}
.toast.error { color: var(--on-danger); border-color: var(--on-danger-border); }
.bar {
  display: flex;
  gap: 8px;
  margin: 0 12px 12px;
  padding: 6px;
  background: var(--on-bg);
  border: 1px solid var(--on-border);
  border-radius: 14px;
  box-shadow: var(--on-shadow);
}
/* 最小のときのボタン。右下に置き、シートの裏にずっとあるように見せる（シートが閉じると現れる） */
.chip {
  position: absolute;
  right: 12px;
  bottom: calc(12px + env(safe-area-inset-bottom));
  z-index: 0;
}
button {
  font: inherit;
  color: inherit;
  background: transparent;
  border: none;
  border-radius: 10px;
  min-height: 48px;
  min-width: 48px;
  padding: 0 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
  touch-action: manipulation;
  user-select: none;
  -webkit-user-select: none;
}
button svg { display: block; flex: none; }
.bar button { flex: 1; }
.bar button.b-clear { flex: none; padding: 0; color: var(--on-muted); }
.bar button.b-annotate { background: var(--on-accent); color: var(--on-accent-fg); }
button:active { background: var(--on-hover); }
.bar button.b-annotate:active { background: var(--on-accent-hover); }
.chip button {
  min-height: 44px;
  min-width: 44px;
  padding: 0 12px;
  gap: 6px;
  font-size: 14px;
  color: var(--on-muted);
  background: var(--on-bg);
  border: 1px solid var(--on-border);
  border-radius: 22px;
  box-shadow: var(--on-shadow);
}
/* 送っていない操作がある・ログインしていない */
.chip.unsynced button::after {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--on-accent);
}
/* バーや知らせを、見えているシートの上に積むための場所 */
.gap {
  height: calc(var(--sheet-h, 0px) + env(safe-area-inset-bottom));
  transition: height .24s cubic-bezier(.2, .8, .2, 1);
  pointer-events: none;
}
/*
 * シートは大表示の高さで置いたまま、高さは変えず、下へずらして上から必要な分だけを見せる。
 * 開く・閉じる・大きさを変えるのは transform だけ（ページのレイアウトを動かさない）
 */
.sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1;
  /*
   * iframe の裏にもシートの色を塗っておく。画面の外にあった iframe の部分は、ずらし始めてから描かれるので、
   * 小表示から大表示にするとき一瞬描かれていない所ができる。そこにこの色が見えるようにする
   */
  background: var(--on-bg);
  border-radius: 14px 14px 0 0;
  transition: transform .26s cubic-bezier(.2, .8, .2, 1), visibility 0s linear 0s;
}
.sheet .safe { height: env(safe-area-inset-bottom); background: var(--on-bg); }
.dock:not(.has-sheet) .sheet {
  visibility: hidden;
  transform: translateY(100%);
  transition: transform .2s ease-in, visibility 0s linear .2s;
}
.sheet iframe {
  display: block;
  width: 100%;
  /* 大表示の高さ。アドレスバーの出入りで変わらない svh にして、iframe の中を組み直させない */
  height: calc(100svh - 12px - env(safe-area-inset-bottom));
  border: 0;
  margin: 0;
  background: transparent;
  color-scheme: light dark;
}
@media (prefers-reduced-motion: reduce) {
  .gap, .sheet, .dock:not(.has-sheet) .sheet { transition: none; }
}
`;
