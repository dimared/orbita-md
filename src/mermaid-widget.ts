import {EditorView, WidgetType} from '@codemirror/view';
import type {DecorationSet} from '@codemirror/view';

import {getLanguage, t} from './i18n';
import {showMermaid} from './mermaid';

const cleanups = new WeakMap<HTMLElement, () => void>();

export class MermaidWidget extends WidgetType {
  private readonly locale = getLanguage();
  constructor(readonly source: string, readonly editAt: number, readonly dark: boolean) { super(); }

  eq(other: MermaidWidget) {
    return this.source === other.source && this.editAt === other.editAt && this.dark === other.dark && this.locale === other.locale;
  }

  toDOM(view: EditorView) {
    const host = document.createElement('div');
    host.className = 'mermaid-diagram live-mermaid';
    host.contentEditable = 'false';
    host.tabIndex = 0;
    host.setAttribute('role', 'button');
    host.title = t('Редактировать исходник диаграммы');
    host.setAttribute('aria-label', host.title);
    const edit = () => {
      view.dispatch({selection: {anchor: this.editAt}, scrollIntoView: true});
      view.focus();
    };
    host.addEventListener('mousedown', (event) => event.preventDefault());
    host.addEventListener('click', edit);
    host.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); edit(); }
    });
    cleanups.set(host, showMermaid(host, this.source, this.dark, () => view.requestMeasure()));
    return host;
  }

  destroy(dom: HTMLElement) { cleanups.get(dom)?.(); cleanups.delete(dom); }
}

// CodeMirror normally moves past a replaced block. Enter its nearest source
// line instead, respecting line wrapping and the anchor of a Shift selection.
export function enterMermaid(view: EditorView, decorations: DecorationSet, direction: -1 | 1, vertical: boolean, extend: boolean) {
  const {doc, selection} = view.state;
  const range = selection.main;
  if (selection.ranges.length !== 1 || (!extend && !range.empty)) return false;
  const line = doc.lineAt(range.head);
  const number = line.number + direction;
  if (number < 1 || number > doc.lines) return false;
  if (!vertical && range.head !== (direction > 0 ? line.to : line.from)) return false;
  const adjacent = doc.line(number);
  let found = false;
  decorations.between(adjacent.from, adjacent.to, (_from, _to, deco) => {
    if (deco.spec.widget instanceof MermaidWidget) found = true;
  });
  if (!found) return false;
  if (vertical) {
    const moved = view.moveVertically(range, direction > 0);
    if (moved.head !== range.head && doc.lineAt(moved.head).number === line.number) return false;
  }
  const head = vertical ? adjacent.from + Math.min(range.head - line.from, adjacent.length) :
    direction > 0 ? adjacent.from : adjacent.to;
  view.dispatch({selection: {anchor: extend ? range.anchor : head, head}, scrollIntoView: true, userEvent: 'select'});
  return true;
}
