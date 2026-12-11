// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { collectMathStyles, mathToMathML, tagMathSources } from '../src/math.ts';

type MJ = { tex2chtml?: (t: string, o?: { display?: boolean }) => HTMLElement; tex2mml?: (t: string, o?: { display?: boolean }) => string };
const win = window as unknown as { MathJax?: MJ };

/** MathJax の代わり：CHTML は中身が読めない要素、MathML は TeX をそのまま mi に入れたもの */
function fakeMathJax(): MJ {
  return {
    tex2chtml: (tex, o) => {
      const c = document.createElement('mjx-container');
      c.className = 'MathJax';
      if (o?.display) c.setAttribute('display', 'true');
      c.innerHTML = '<mjx-math><mjx-mi class="mjx-i"><mjx-c class="mjx-c1D465"></mjx-c></mjx-mi></mjx-math>';
      return c;
    },
    tex2mml: (tex, o) =>
      `<math xmlns="http://www.w3.org/1998/Math/MathML"${o?.display ? ' display="block"' : ''}><mi>${tex}</mi></math>`,
  };
}

afterEach(() => {
  delete win.MathJax;
});

describe('math to MathML', () => {
  it('replaces CHTML with MathML from the recorded TeX', () => {
    win.MathJax = fakeMathJax();
    const untag = tagMathSources();
    const el = document.createElement('div');
    const inline = el.appendChild(document.createElement('span'));
    inline.className = 'math math-inline';
    inline.append(win.MathJax.tex2chtml!('x', { display: false }));
    const block = el.appendChild(document.createElement('div'));
    block.className = 'math math-block';
    block.append(win.MathJax.tex2chtml!('y', { display: true }));
    untag?.();

    mathToMathML(el);
    expect(el.querySelector('mjx-container')).toBeNull();
    expect(inline.querySelector('math')?.textContent).toBe('x');
    expect(inline.querySelector('math')?.getAttribute('display')).toBeNull();
    expect(block.querySelector('math')?.getAttribute('display')).toBe('block');
  });

  it('restores tex2chtml and does not wrap twice', () => {
    const mj = fakeMathJax();
    const orig = mj.tex2chtml;
    win.MathJax = mj;
    const untag = tagMathSources();
    expect(mj.tex2chtml).not.toBe(orig);
    expect(tagMathSources()).toBeNull();
    untag?.();
    expect(mj.tex2chtml).toBe(orig);
  });

  it('adds a thin space after a function name unless a bracket follows', () => {
    const el = document.createElement('div');
    el.innerHTML =
      '<mjx-container><mjx-assistive-mml><math><mi>ln</mi><mo id="a">\u2061</mo><mrow><mi>x</mi></mrow>' +
      '<mi>ln</mi><mo id="b">\u2061</mo><mo stretchy="false">(</mo><mi>x</mi><mo>)</mo></math></mjx-assistive-mml></mjx-container>';
    mathToMathML(el);
    expect(el.querySelector('#a')?.getAttribute('rspace')).toBe('0.1667em');
    expect(el.querySelector('#b')?.getAttribute('rspace')).toBe('0');
  });

  it('falls back to assistive MathML and leaves other math as is', () => {
    const el = document.createElement('div');
    el.innerHTML =
      '<mjx-container class="a"><mjx-assistive-mml><math><mi>z</mi></math></mjx-assistive-mml></mjx-container>' +
      '<mjx-container class="b"><mjx-math></mjx-math></mjx-container>';
    mathToMathML(el);
    expect(el.querySelector('math')?.textContent).toBe('z');
    expect(el.querySelector('mjx-container.b')).not.toBeNull();
  });
});

describe('collectMathStyles', () => {
  afterEach(() => document.getElementById('MJX-CHTML-styles')?.remove());

  it('splits MathJax font faces from the other rules', async () => {
    const style = document.head.appendChild(document.createElement('style'));
    style.id = 'MJX-CHTML-styles';
    style.textContent =
      'mjx-container[jax="CHTML"] { line-height: 0; }\n' +
      'mjx-c.mjx-c1D465.TEX-I::before { padding: 0.442em 0.572em 0.011em 0; content: "x"; }\n' +
      '@font-face { font-family: MJXZERO; src: url("data:font/woff;base64,AAAA") format("woff"); }';
    const m = await collectMathStyles(document);
    expect(m).not.toBeNull();
    expect(m!.fonts).toContain('MJXZERO');
    expect(m!.fonts).toContain('data:font/woff;base64,AAAA');
    expect(m!.css).toContain('mjx-c1D465');
    expect(m!.css).not.toContain('@font-face');
  });

  it('returns null without a MathJax stylesheet', async () => {
    expect(await collectMathStyles(document)).toBeNull();
  });
});
