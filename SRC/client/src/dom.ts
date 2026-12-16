// 26.11.25.10 11:23PM
/** Tiny DOM helpers. All text goes through textContent - nothing a player types becomes HTML. */
import type { RichText } from '../../shared/richtext.js';

type Attrs = Record<string, string | number | boolean | undefined>;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Array<Node | string | null | undefined | false>): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

const COLOR_CLASS: Record<string, string> = {
  '1': 'c1', '2': 'c2', '3': 'c3', '4': 'c4', '5': 'c5', '6': 'c6', '7': 'c7', '8': 'c8', '9': 'c9', '0': 'c0',
  '!': 'cx', '@': 'ca', '#': 'ch', '$': 'cy', 'w': 'cw', '^': 'ck',
};

/** Render the original color-coded text as spans (white-space: pre-wrap keeps line breaks). */
export function rich(text: RichText | undefined, className = 'rich'): HTMLElement {
  const box = el('div', { class: className });
  for (const t of text ?? []) {
    const span = document.createElement('span');
    span.textContent = t.t;
    if (t.c) span.className = COLOR_CLASS[t.c] ?? '';
    if (t.s) span.classList.add(`fs${Math.min(Math.max(t.s, 8), 26)}`);
    box.append(span);
  }
  return box;
}

export function plain(text: RichText | undefined): string {
  return (text ?? []).map((t) => t.t).join('');
}

export function clear(node: Element): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}
