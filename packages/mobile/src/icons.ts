/** lucide のアイコン（ISC License）。拡張版と同じ名前で使う */
import { ArrowLeft, Check, Cloud, CloudOff, List, LogIn, LogOut, Menu, MessageSquareQuote, RefreshCw, Star, Trash2, X, createElement } from 'lucide';

const ICONS = {
  'arrow-left': ArrowLeft,
  check: Check,
  cloud: Cloud,
  'cloud-off': CloudOff,
  list: List,
  'log-in': LogIn,
  'log-out': LogOut,
  menu: Menu,
  'message-square-quote': MessageSquareQuote,
  'refresh-cw': RefreshCw,
  star: Star,
  'trash-2': Trash2,
  x: X,
};

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 20): SVGElement {
  const el = createElement(ICONS[name]);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function iconHtml(name: IconName, size = 20): string {
  return icon(name, size).outerHTML;
}
