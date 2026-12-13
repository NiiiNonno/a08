/**
 * 静的なファイル一式（どこかの https に置けば動く）:
 *   index.html      bookmarklet を登録するページ
 *   page.js         bookmarklet が読み込む、ページの側（ハイライト・選択・タップ）
 *   sheet.html/.js  入力欄と註の表示（ページとは別オリジンの iframe。保存もここ）
 *   login.html/.js  ログイン（小さなウィンドウで開き、鍵をシートへ渡す）
 *
 * OBSIDIANNOT_OUT で出力先、OBSIDIANNOT_SHADOW=open で UI の Shadow DOM を open にできる（自動テスト用）
 */
import { build } from 'esbuild';
import { cp, mkdir } from 'node:fs/promises';

const here = new URL('.', import.meta.url).pathname;
const out = process.env.OBSIDIANNOT_OUT ? `${process.env.OBSIDIANNOT_OUT.replace(/\/$/, '')}/` : `${here}dist/`;
const shadowMode = process.env.OBSIDIANNOT_SHADOW === 'open' ? 'open' : 'closed';
await mkdir(out, { recursive: true });

await build({
  entryPoints: {
    page: `${here}src/page/main.ts`,
    sheet: `${here}src/sheet/main.ts`,
    login: `${here}src/login/main.ts`,
  },
  outdir: out,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome116', 'safari17'],
  sourcemap: 'linked',
  minify: true,
  define: { __SHADOW_MODE__: JSON.stringify(shadowMode) },
  logLevel: 'info',
});

for (const f of ['index.html', 'sheet.html', 'login.html']) await cp(`${here}static/${f}`, `${out}${f}`);
