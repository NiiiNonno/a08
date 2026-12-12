import { describe, expect, it } from 'vitest';
import { CANVAS_CARD_SIZE, canvasClipboardData, canvasNoteKind } from '../src/canvas.ts';

describe('canvasClipboardData', () => {
  it('is one file card showing the block, centred on paste', () => {
    const data = JSON.parse(canvasClipboardData('obsidiannot/page.md', 'abc123'));
    expect(data.edges).toEqual([]);
    expect(data.nodes).toHaveLength(1);
    const [n] = data.nodes;
    expect(n).toMatchObject({ type: 'file', file: 'obsidiannot/page.md', subpath: '#^abc123', x: 0, y: 0, ...CANVAS_CARD_SIZE });
    expect(n.id).toMatch(/^[0-9a-f]{16}$/);
    expect(data.center).toEqual({ x: CANVAS_CARD_SIZE.width / 2, y: CANVAS_CARD_SIZE.height / 2 });
  });
});

describe('canvasNoteKind', () => {
  const canvas = (...nodes: object[]) => JSON.stringify({ nodes, edges: [] });
  const file = (subpath?: string, path = 'n.md') => ({ id: 'x', type: 'file', file: path, ...(subpath ? { subpath } : {}) });

  it('tells block cards from whole-note cards', () => {
    expect(canvasNoteKind(canvas(file('#^b1')), 'n.md', 'b1')).toBe('block');
    expect(canvasNoteKind(canvas(file()), 'n.md', 'b1')).toBe('whole');
    expect(canvasNoteKind(canvas(file('#^other')), 'n.md', 'b1')).toBe('whole');
    expect(canvasNoteKind(canvas(file()), 'n.md', undefined)).toBe('whole');
  });

  it('is unknown when both kinds, none, or broken', () => {
    expect(canvasNoteKind(canvas(file('#^b1'), file()), 'n.md', 'b1')).toBe('unknown');
    expect(canvasNoteKind(canvas(file('#^b1', 'other.md')), 'n.md', 'b1')).toBe('unknown');
    expect(canvasNoteKind(canvas({ id: 't', type: 'text', text: 'hi' }), 'n.md', 'b1')).toBe('unknown');
    expect(canvasNoteKind('{', 'n.md', 'b1')).toBe('unknown');
  });
});
