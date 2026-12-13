/**
 * 画面上の点にある註を探す（ハイライトのクリック・タップ）。
 */

export function caretAt(x: number, y: number, doc: Document = document): { node: Node; offset: number } | null {
  const d = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  const r = doc.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}

/** 範囲の矩形のどれかが、点から slop px 以内にあるか */
export function rectHit(ranges: Range[], x: number, y: number, slop = 1): boolean {
  for (const r of ranges) {
    for (const rect of r.getClientRects()) {
      if (x >= rect.left - slop && x <= rect.right + slop && y >= rect.top - slop && y <= rect.bottom + slop) return true;
    }
  }
  return false;
}

export type HitOptions = {
  /**
   * 矩形を広げる幅（px）。既定は 1 で、そのときは文字の位置（caret）が範囲の中にあることも求める。
   * 指で押すときは広げる（そのときは caret は見ない。行の間を押しても近い方に当たる）
   */
  slop?: number;
};

/** 点にある註の id（重なっていれば、短いものから） */
export function hitTest(anchors: Iterable<[string, Range[]]>, x: number, y: number, options: HitOptions = {}): string[] {
  const slop = options.slop ?? 1;
  const caret = slop > 1 ? null : caretAt(x, y);
  const hits: { id: string; len: number }[] = [];
  for (const [id, ranges] of anchors) {
    let ok: boolean;
    if (slop > 1) {
      ok = rectHit(ranges, x, y, slop);
    } else {
      let near = !caret;
      if (caret) {
        for (const r of ranges) {
          try {
            if (r.isPointInRange(caret.node, caret.offset)) {
              near = true;
              break;
            }
          } catch {
            /* 別文書のノードなど */
          }
        }
      }
      ok = near && rectHit(ranges, x, y);
    }
    if (ok) hits.push({ id, len: ranges.reduce((s, r) => s + r.toString().length, 0) });
  }
  hits.sort((a, b) => a.len - b.len);
  return hits.map(h => h.id);
}
