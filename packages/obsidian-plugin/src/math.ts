/**
 * 数式をサイドパネル（Chrome）でも Obsidian と同じに描くための処理。
 *
 * Obsidian は数式を MathJax の CHTML で描く。CHTML は、MathJax が Obsidian の中に入れる
 * スタイルシート（文字ごとの規則を含む）とフォントがないと崩れる。
 * - ふつうは、そのスタイルシートとフォント（data: URL にしたもの）を HTML と一緒に送る（collectMathStyles）
 * - それができないときは、Chrome がそのまま描ける MathML に置き換える（mathToMathML）。
 *   描いた結果の要素からは元の TeX がわからないので、MathJax.tex2chtml を包んで属性に残しておく。
 */
import type { MathStyles } from '@a08/core';

interface MathJaxLike {
  tex2chtml?: (tex: string, options?: { display?: boolean }) => HTMLElement;
  tex2mml?: (tex: string, options?: { display?: boolean }) => string;
}

const TEX_ATTR = 'data-obsidiannot-tex';
const DISPLAY_ATTR = 'data-obsidiannot-display';

function mathJax(): MathJaxLike | undefined {
  return (window as unknown as { MathJax?: MathJaxLike }).MathJax;
}

/**
 * MathJax.tex2chtml を包み、描いた要素に元の TeX を残すようにする。
 * MathJax はあとから読み込まれることがあるので、描く直前に毎回呼ぶ。返り値は元に戻す関数（包んだときだけ）。
 */
export function tagMathSources(): (() => void) | null {
  const mj = mathJax();
  const orig = mj?.tex2chtml;
  if (!mj || !orig || (orig as { obsidiannot?: boolean }).obsidiannot) return null;
  const wrapped = Object.assign(
    function (this: unknown, tex: string, options?: { display?: boolean }) {
      const node = orig.call(this, tex, options);
      try {
        node.setAttribute(TEX_ATTR, tex);
        node.setAttribute(DISPLAY_ATTR, options?.display ? 'block' : 'inline');
      } catch {
        // 印を付けられなくても描画はそのまま
      }
      return node;
    },
    { obsidiannot: true },
  );
  mj.tex2chtml = wrapped;
  return () => {
    if (mj.tex2chtml === wrapped) mj.tex2chtml = orig;
  };
}

/** el の中の MathJax の数式（CHTML）を MathML に置き換える。置き換えられないものはそのまま */
export function mathToMathML(el: HTMLElement) {
  const mj = mathJax();
  for (const c of Array.from(el.querySelectorAll<HTMLElement>('mjx-container'))) {
    const mml = toMathML(c, mj);
    if (!mml) continue;
    const tmp = el.ownerDocument.createElement('span');
    tmp.innerHTML = mml;
    const math = tmp.querySelector('math');
    if (!math) continue;
    const display = c.getAttribute(DISPLAY_ATTR) === 'block' || c.getAttribute('display') === 'true';
    if (display) math.setAttribute('display', 'block');
    spaceFunctions(math);
    c.replaceWith(math);
  }
}

/**
 * 関数名の後の「関数適用」（U+2061）に、TeX と同じ細い空白を付ける（\\ln x のように）。
 * Chrome は U+2061 に空白を付けないので、ln と x がくっつく。後ろが括弧（\\ln(x)）なら付けない
 */
function spaceFunctions(math: Element) {
  for (const mo of Array.from(math.querySelectorAll('mo'))) {
    if (mo.textContent !== '\u2061') continue;
    let next = mo.nextElementSibling;
    while (next && next.localName === 'mrow' && next.firstElementChild) next = next.firstElementChild;
    const open = next?.localName === 'mo' && /^[([{\u27E8\u2308\u230A|\u2016]$/.test(next.textContent ?? '');
    mo.setAttribute('lspace', '0');
    mo.setAttribute('rspace', open ? '0' : '0.1667em');
  }
}

function toMathML(c: HTMLElement, mj: MathJaxLike | undefined): string | null {
  const tex = c.getAttribute(TEX_ATTR);
  if (tex != null && mj?.tex2mml) {
    try {
      return mj.tex2mml(tex, { display: c.getAttribute(DISPLAY_ATTR) === 'block' });
    } catch {
      // 下へ
    }
  }
  // 読み上げ用の MathML が付いていればそれを使う
  const assistive = c.querySelector('mjx-assistive-mml math');
  return assistive ? assistive.outerHTML : null;
}

/** MathJax の CHTML のスタイルシート */
function mathSheet(doc: Document): CSSStyleSheet | null {
  const el = doc.getElementById('MJX-CHTML-styles') as HTMLStyleElement | null;
  if (el?.sheet) return el.sheet;
  for (const sheet of Array.from(doc.styleSheets)) {
    try {
      if (Array.from(sheet.cssRules).some(r => r.cssText.startsWith('mjx-container'))) return sheet;
    } catch {
      // 別オリジンのシート
    }
  }
  return null;
}

/** フォントの CSS は変わらないので、一度作ったら使い回す（元の @font-face の文 → data: URL にしたもの） */
const fontCache = new Map<string, Promise<string | null>>();

/**
 * 数式を描くのに要る CSS を集める（描いた直後、finishRenderMath() の後に呼ぶ）。
 * フォントを読めなかったときは null。
 */
export async function collectMathStyles(doc: Document): Promise<MathStyles | null> {
  const sheet = mathSheet(doc);
  if (!sheet) return null;
  const faces: string[] = [];
  const rules: string[] = [];
  for (const r of Array.from(sheet.cssRules)) {
    const text = r.cssText;
    if (/^@font-face\b/i.test(text)) faces.push(text);
    else rules.push(text);
  }
  const base = sheet.href ?? doc.baseURI;
  const key = faces.join('\n');
  let fonts = fontCache.get(key);
  if (!fonts) {
    fonts = inlineFonts(faces, base);
    fontCache.set(key, fonts);
    // 失敗は覚えない（次に描くときにもう一度試す）
    void fonts.then(f => f == null && fontCache.delete(key));
  }
  const f = await fonts;
  return f == null ? null : { fonts: f, css: rules.join('\n') };
}

async function inlineFonts(faces: string[], base: string): Promise<string | null> {
  try {
    const out = await Promise.all(
      faces.map(async face => {
        const urls = Array.from(face.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/g));
        let text = face;
        for (const m of urls) {
          if (m[2].startsWith('data:')) continue;
          const data = await toDataUrl(new URL(m[2], base).href);
          text = text.replace(m[0], `url("${data}")`);
        }
        return text;
      }),
    );
    return out.join('\n');
  } catch (e) {
    console.warn('[obsidiannot] 数式のフォントを読めませんでした', e);
    return null;
  }
}

async function toDataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const type = res.headers.get('content-type')?.split(';')[0] || fontType(url);
  return `data:${type};base64,${btoa(bin)}`;
}

function fontType(url: string): string {
  const ext = /\.(woff2?|otf|ttf)(?:[?#]|$)/i.exec(url)?.[1].toLowerCase();
  return ext === 'woff2' ? 'font/woff2' : ext === 'woff' ? 'font/woff' : ext === 'otf' ? 'font/otf' : 'font/ttf';
}
