import {defaultKeymap, history, historyKeymap, indentWithTab} from '@codemirror/commands';
import {markdown, markdownLanguage} from '@codemirror/lang-markdown';
import {indentOnInput, syntaxHighlighting, syntaxTree} from '@codemirror/language';
import {highlightSelectionMatches, searchKeymap} from '@codemirror/search';
import {Compartment, EditorState, RangeSetBuilder, StateField} from '@codemirror/state';
import type {Extension} from '@codemirror/state';
import {Decoration, EditorView, drawSelection, dropCursor, highlightActiveLine, keymap, lineNumbers, placeholder, rectangularSelection, WidgetType} from '@codemirror/view';
import type {DecorationSet} from '@codemirror/view';
import {forwardRef, useContext, useEffect, useImperativeHandle, useRef} from 'react';

import {assetUrl} from './api';
import {loadAssetImage} from './asset-image';
import {codeLanguage, fileLanguage, highlighter} from './highlighting';
import {getLanguage, t, useLanguage} from './i18n';
import {MermaidDark} from './mermaid';
import {enterMermaid, MermaidWidget} from './mermaid-widget';
import {EditableTableWidget, enterAdjacentTable, focusTableCell, TableSourceWidget, tableSourceState} from './table-editing';
import type {EditorViewState} from './workspace';

export type EditorHandle = {insert: (text: string) => void; wrap: (before: string, after?: string) => void; focusLine: (line: number) => void; focus: () => void; selectedText: () => string};
type Props = {initialView?: EditorViewState; onViewChange?: (view: EditorViewState) => void; placeholder?: string; value: string; live: boolean; projectId: string; filePath: string; onChange: (value: string) => void; onSave: () => void; onPosition: (line: number, col: number) => void; onScroll: (ratio: number) => void};

const russianEditorPhrases = {
  Find: 'Найти', Replace: 'Заменить', next: 'далее', previous: 'назад', all: 'все',
  'match case': 'учитывать регистр', regexp: 'регулярное выражение', 'by word': 'слово целиком',
  replace: 'заменить', 'replace all': 'заменить все', close: 'Закрыть',
  'Go to line': 'Перейти к строке', go: 'Перейти', 'current match': 'Текущее совпадение',
  'on line': 'в строке', 'replaced match on line $': 'Заменено совпадение в строке $',
  'replaced $ matches': 'Заменено совпадений: $',
};

function markdownLinkValue(value: string): string {
  return value.replace(/\\([!-/:-@\[-`{-~])/g, '$1').replace(/&(?:#[xX][\da-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (entity) => {
    const decoder = document.createElement('textarea'); decoder.innerHTML = entity; return decoder.value;
  });
}
function webLinkURL(value: string, bare = false): string | null {
  let destination = value.trim();
  if (destination.startsWith('<') && destination.endsWith('>')) destination = destination.slice(1, -1);
  destination = markdownLinkValue(destination);
  if (bare && /^www\./i.test(destination)) destination = `https://${destination}`;
  if (destination.startsWith('//')) destination = `${location.protocol}${destination}`;
  try {
    const url = new URL(destination);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}
class OpenLinkWidget extends WidgetType {
  private readonly locale = getLanguage();
  constructor(readonly url: string) { super(); }
  eq(other: OpenLinkWidget) { return this.locale === other.locale && other.url === this.url; }
  toDOM() {
    const link = document.createElement('a'); link.className = 'live-link-open'; link.contentEditable = 'false';
    link.href = this.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', t("Открыть в новой вкладке")); link.title = t("Открыть в новой вкладке\n{0}", this.url);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 20 20'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', 'M11 3h6v6M17 3l-8 8M8 4H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4');
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.5'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
    svg.append(path); link.append(svg);
    // Keep the editor selection intact; the anchor performs its native click.
    link.addEventListener('mousedown', (event) => event.preventDefault());
    link.addEventListener('click', (event) => event.stopPropagation());
    return link;
  }
  ignoreEvent() { return true; }
}
class BulletWidget extends WidgetType {
  toDOM() {
    const bullet = document.createElement('span'); bullet.className = 'live-bullet';
    bullet.textContent = '•'; bullet.setAttribute('aria-hidden', 'true'); return bullet;
  }
  eq() { return true; }
  ignoreEvent() { return false; }
}
class CheckboxWidget extends WidgetType {
  private readonly locale = getLanguage();
  constructor(readonly checked: boolean, readonly position: number) { super(); }
  eq(other: CheckboxWidget) { return this.locale === other.locale && other.checked === this.checked && other.position === this.position; }
  toDOM(view: EditorView) {
    const input = document.createElement('input');
    input.type = 'checkbox'; input.checked = this.checked; input.className = 'live-checkbox';
    input.setAttribute('aria-label', t("Отметить задачу"));
    input.addEventListener('change', () => view.dispatch({changes: {from: this.position + 1, to: this.position + 2, insert: input.checked ? 'x' : ' '}}));
    return input;
  }
  ignoreEvent() { return true; }
}
const imageCleanup = new WeakMap<HTMLElement, () => void>();
class ImageWidget extends WidgetType {
  destroy(dom: HTMLElement) { imageCleanup.get(dom)?.(); imageCleanup.delete(dom); }
  constructor(readonly url: string, readonly alt: string, readonly pos: number) { super(); }
  eq(other: ImageWidget) { return this.url === other.url && this.alt === other.alt && this.pos === other.pos; }
  toDOM(view: EditorView) {
    const wrapper = document.createElement('span'); wrapper.className = 'live-image';
    const img = document.createElement('img'); img.alt = this.alt; img.loading = 'lazy';
    img.addEventListener('load', () => view.requestMeasure());
    imageCleanup.set(wrapper, loadAssetImage(img, this.url));
    wrapper.append(img);
    wrapper.addEventListener('mousedown', (e) => { e.preventDefault(); view.dispatch({selection: {anchor: this.pos}}); view.focus(); });
    return wrapper;
  }
  ignoreEvent() { return false; }
}
class RuleWidget extends WidgetType {
  private readonly locale = getLanguage();
  constructor(readonly pos: number) { super(); }
  eq(other: RuleWidget) { return this.locale === other.locale && this.pos === other.pos; }
  toDOM(view: EditorView) {
    const wrapper = document.createElement('div'); wrapper.className = 'live-rule';
    const rule = document.createElement('hr'); rule.setAttribute('aria-label', t("Горизонтальный разделитель"));
    wrapper.append(rule); wrapper.title = t("Нажмите, чтобы редактировать разделитель");
    wrapper.addEventListener('mousedown', (event) => {
      event.preventDefault(); view.dispatch({selection: {anchor: this.pos}}); view.focus();
    });
    return wrapper;
  }
  ignoreEvent() { return false; }
}
function livePreview(projectId: string, filePath: string, dark: boolean): Extension {
  const decorate = (state: EditorState) => {
    const ranges: {from: number; to: number; deco: Decoration}[] = [];
    const tree = syntaxTree(state);
    const references = new Map<string, string>();
    const referenceLabel = (text: string) => markdownLinkValue(text).trim().replace(/\s+/g, ' ').toUpperCase();
    tree.iterate({enter: (node) => {
      if (node.name !== 'LinkReference') return;
      const label = node.node.getChild('LinkLabel'), url = node.node.getChild('URL');
      if (label && url) {
        const key = referenceLabel(state.sliceDoc(label.from + 1, label.to - 1));
        if (!references.has(key)) references.set(key, state.sliceDoc(url.from, url.to));
      }
      return false;
    }});
    const isEditing = (from: number, to: number) => state.selection.ranges.some((r) => state.doc.lineAt(r.from).from <= to && state.doc.lineAt(r.to).to >= from);
    const add = (from: number, to: number, deco: Decoration) => ranges.push({from, to, deco});
    tree.iterate({enter: (node) => {
      const {from, to, name} = node;
      const line = state.doc.lineAt(from);
      const active = isEditing(from, to);
      const heading = name.match(/^(?:ATX|Setext)Heading(\d)$/);
      if (heading) add(line.from, line.from, Decoration.line({class: `live-h${heading[1]}`}));
      if (name === 'HorizontalRule' && !active) {
        add(from, to, Decoration.replace({widget: new RuleWidget(from), block: true})); return false;
      }
      if (name === 'Blockquote') {
        for (let pos = line.from; pos <= to;) { const l = state.doc.lineAt(pos); add(l.from, l.from, Decoration.line({class: 'live-quote'})); pos = l.to + 1; }
      }
      if (name === 'FencedCode') {
        const info = node.node.getChild('CodeInfo');
        if (!active && info && /^mermaid(?:\s|$)/i.test(state.sliceDoc(info.from, info.to))) {
          const parts = node.node.getChildren('CodeText');
          const source = parts.map((part) => state.sliceDoc(part.from, part.to)).join('');
          const widget = new MermaidWidget(source, parts[0]?.from ?? info.to, dark);
          add(from, to, Decoration.replace({widget, block: true}));
          return false;
        }
        for (let pos = line.from; pos <= to;) { const l = state.doc.lineAt(pos); add(l.from, l.from, Decoration.line({class: 'live-code-line'})); pos = l.to + 1; }
      }
      if (name === 'Table') {
        const source = state.field(tableSourceState);
        // Tables inside lists/quotes keep their source prefixes intact. Their
        // visual editing can be added separately without rewriting containers.
        const widget = node.node.parent?.name === 'Document' ? EditableTableWidget.create(state, from, to) : null;
        if (widget && source?.from !== from) {
          add(from, to, Decoration.replace({widget, block: true})); return false;
        }
        if (widget) add(line.from, line.from, Decoration.widget({widget: new TableSourceWidget(from), side: -1, block: true}));
        return false;
      }
      if (name === 'StrongEmphasis') add(from, to, Decoration.mark({class: 'live-strong'}));
      if (name === 'Emphasis') add(from, to, Decoration.mark({class: 'live-em'}));
      if (name === 'Strikethrough') add(from, to, Decoration.mark({class: 'live-strike'}));
      if (name === 'InlineCode') add(from, to, Decoration.mark({class: 'live-inline-code'}));
      const bareURL = name === 'URL' && !['Link', 'Autolink', 'Image', 'LinkReference'].includes(node.node.parent?.name || '');
      if (name === 'Link' || name === 'Autolink' || bareURL) {
        add(from, to, Decoration.mark({class: 'live-link'}));
        const urlNode = node.node.getChild('URL');
        let destination = bareURL ? state.sliceDoc(from, to) : urlNode ? state.sliceDoc(urlNode.from, urlNode.to) : '';
        if (name === 'Link' && !urlNode) {
          const label = node.node.getChild('LinkLabel');
          const marks = node.node.getChildren('LinkMark');
          const caption = marks.length >= 2 ? state.sliceDoc(marks[0].to, marks[1].from) : '';
          const reference = label ? state.sliceDoc(label.from + 1, label.to - 1) || caption : caption;
          destination = references.get(referenceLabel(reference)) || '';
        }
        const url = webLinkURL(destination, bareURL);
        if (url) add(to, to, Decoration.widget({widget: new OpenLinkWidget(url), side: 1}));
      }
      if (name === 'TaskMarker' && !active) {
        add(from, to, Decoration.replace({widget: new CheckboxWidget(state.sliceDoc(from, to).toLowerCase() === '[x]', from)})); return false;
      }
      if (name === 'ListMark' && !active && /^[*+-]$/.test(state.sliceDoc(from, to))) {
        const task = node.node.parent?.getChild('Task');
        add(from, to, Decoration.replace(task ? {} : {widget: new BulletWidget()}));
      }
      if (name === 'Image' && !active) {
        const match = state.sliceDoc(from, to).match(/^!\[([^\]]*)\]\(([^\s)]+)(?:\s+[^)]*)?\)$/);
        if (match) { add(from, to, Decoration.replace({widget: new ImageWidget(assetUrl(match[2], projectId, filePath), match[1], from)})); return false; }
      }
      if (!active && ['HeaderMark', 'EmphasisMark', 'CodeMark', 'StrikethroughMark', 'QuoteMark'].includes(name)) add(from, to, Decoration.replace({}));
      if (!active && name === 'Link') {
        const text = state.sliceDoc(from, to);
        const close = text.indexOf('](');
        if (text.startsWith('[') && close > 0) {
          add(from, from + 1, Decoration.replace({})); add(from + close, to, Decoration.replace({})); return false;
        }
      }
    }});
    ranges.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide);
    const builder = new RangeSetBuilder<Decoration>();
    ranges.forEach(({from, to, deco}) => builder.add(from, to, deco));
    return builder.finish();
  };
  const diagramsAndMarkup = StateField.define<DecorationSet>({
    create: decorate,
    update: (_, transaction) => decorate(transaction.state),
    provide: (field) => EditorView.decorations.from(field),
  });
  const diagramKeys = (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const).map((key) => {
    const vertical = key === 'ArrowUp' || key === 'ArrowDown';
    const direction = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1;
    const move = (view: EditorView, extend: boolean) => enterMermaid(view, view.state.field(diagramsAndMarkup), direction, vertical, extend);
    return {key, run: (view: EditorView) => move(view, false), shift: (view: EditorView) => move(view, true)};
  });
  return [tableSourceState, diagramsAndMarkup, keymap.of([...diagramKeys,
    {key: 'ArrowUp', run: (view) => enterAdjacentTable(view, -1)},
    {key: 'ArrowDown', run: (view) => enterAdjacentTable(view, 1)},
    {key: 'Enter', run: focusTableCell}, {key: 'Tab', run: focusTableCell},
  ])];
}
export const Editor = forwardRef<EditorHandle, Props>(function Editor(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const callbacks = useRef(props); callbacks.current = props;
  const uiLanguage = useLanguage();
  const dark = useContext(MermaidDark);
  const labels = useRef(new Compartment());
  const mode = useRef(new Compartment());
  const language = useRef(new Compartment());
  const lastValue = useRef(props.value);
  const lastScrollRatio = useRef(props.initialView?.scrollRatio || 0);
  const lastTop = useRef(props.initialView?.top);
  const restoringRatio = useRef<number | undefined>(undefined);
  useImperativeHandle(ref, () => ({
    insert: (text) => {
      const v = view.current; if (!v) return;
      const {from, to} = v.state.selection.main;
      v.dispatch({changes: {from, to, insert: text}, selection: {anchor: from + text.length}}); if (!focusTableCell(v)) v.focus();
    },
    focus: () => { const v = view.current; if (v && !focusTableCell(v)) v.focus(); },
    selectedText: () => { const v = view.current; return v ? v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to) : ''; },
    focusLine: (line) => {
      const v = view.current; if (!v) return;
      const target = v.state.doc.line(Math.max(1, Math.min(line, v.state.doc.lines)));
      v.dispatch({selection: {anchor: target.from}, effects: EditorView.scrollIntoView(target.from, {y: 'center'})}); v.focus();
    },
    wrap: (before, after = '') => {
      const v = view.current; if (!v) return;
      const {from, to} = v.state.selection.main;
      v.dispatch({changes: {from, to, insert: before + v.state.sliceDoc(from, to) + after}, selection: {anchor: from + before.length, head: to + before.length}}); if (!focusTableCell(v)) v.focus();
    },
  }));
  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({parent: host.current, state: EditorState.create({doc: props.value, extensions: [
      labels.current.of([]), history(), drawSelection(), dropCursor(), rectangularSelection(), indentOnInput(), highlightSelectionMatches(),
      language.current.of([]), syntaxHighlighting(highlighter), EditorView.lineWrapping,
      mode.current.of(props.live ? livePreview(props.projectId, props.filePath, dark) : [lineNumbers(), highlightActiveLine()]),
      keymap.of([{key: 'Mod-s', run: () => { callbacks.current.onSave(); return true; }}, ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) { const text = update.state.doc.toString(); lastValue.current = text; callbacks.current.onChange(text); }
        if (update.selectionSet || update.docChanged) {
          const el = v.scrollDOM;
          const ratio = restoringRatio.current ?? (el.clientHeight > 0 ? el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight) : lastScrollRatio.current);
          lastScrollRatio.current = ratio;
          if (lastTop.current !== undefined && update.docChanged) lastTop.current = update.changes.mapPos(lastTop.current);
          callbacks.current.onViewChange?.({anchor: update.state.selection.main.anchor, head: update.state.selection.main.head, scrollRatio: ratio, top: lastTop.current});
          const pos = update.state.selection.main.head; const l = update.state.doc.lineAt(pos); callbacks.current.onPosition(l.number, pos - l.from + 1);
        }
      }),
      EditorView.domEventHandlers({scroll: (_event, v) => { const el = v.scrollDOM; if (el.clientHeight === 0 || restoringRatio.current !== undefined) return; const ratio = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight); lastScrollRatio.current = ratio; lastTop.current = v.lineBlockAtHeight(Math.max(0, el.scrollTop - v.documentPadding.top)).from; callbacks.current.onScroll(ratio); callbacks.current.onViewChange?.({anchor: v.state.selection.main.anchor, head: v.state.selection.main.head, scrollRatio: ratio, top: lastTop.current}); }}),
    ]})});
    view.current = v; lastValue.current = props.value;
    let pending = props.initialView;
    let wasVisible = false;
    const restore = () => {
      const visible = v.scrollDOM.clientHeight > 0;
      if (!visible) { wasVisible = false; return; }
      if (!pending && wasVisible) return;
      const state = pending || {anchor: v.state.selection.main.anchor, head: v.state.selection.main.head, scrollRatio: lastScrollRatio.current, top: lastTop.current};
      pending = undefined; wasVisible = true; restoringRatio.current = state.scrollRatio;
      const top = state.top === undefined ? undefined : Math.min(state.top, v.state.doc.length);
      v.dispatch({selection: {anchor: Math.min(state.anchor, v.state.doc.length), head: Math.min(state.head, v.state.doc.length)}, ...(top !== undefined ? {effects: EditorView.scrollIntoView(top, {y: 'start', yMargin: 0})} : {})});
      v.requestMeasure({read: () => {
        const height = Math.max(0, v.scrollDOM.scrollHeight - v.scrollDOM.clientHeight);
        const scrollTop = top === undefined ? state.scrollRatio * height : v.lineBlockAt(top).top + v.documentPadding.top;
        return {scrollTop, top: top ?? v.lineBlockAtHeight(Math.max(0, scrollTop - v.documentPadding.top)).from};
      }, write: (measured) => {
        v.scrollDOM.scrollTop = measured.scrollTop; lastTop.current = measured.top;
        lastScrollRatio.current = v.scrollDOM.scrollTop / Math.max(1, v.scrollDOM.scrollHeight - v.scrollDOM.clientHeight);
        restoringRatio.current = undefined;
        callbacks.current.onViewChange?.({anchor: v.state.selection.main.anchor, head: v.state.selection.main.head, scrollRatio: lastScrollRatio.current, top: lastTop.current});
      }});
    };
    const resize = new ResizeObserver(restore); resize.observe(v.dom);
    const frame = requestAnimationFrame(restore);
    return () => { cancelAnimationFrame(frame); resize.disconnect(); v.destroy(); view.current = null; };
    // A file owns its editor and undo history for as long as its component stays mounted.
  }, []);
  useEffect(() => {
    const v = view.current; if (!v) return;
    let cancelled = false;
    if (/\.(md|markdown|mdx)$/i.test(props.filePath)) {
      v.dispatch({effects: language.current.reconfigure(markdown({base: markdownLanguage, codeLanguages: codeLanguage}))});
    } else {
      v.dispatch({effects: language.current.reconfigure([])});
      const description = fileLanguage(props.filePath);
      if (description) void description.load().then((support) => {
        if (!cancelled) v.dispatch({effects: language.current.reconfigure(support)});
      }).catch(() => { /* Unknown or unavailable languages remain plain text. */ });
    }
    return () => { cancelled = true; };
  }, [props.filePath]);
  useEffect(() => {
    view.current?.dispatch({effects: mode.current.reconfigure(props.live ? livePreview(props.projectId, props.filePath, dark) : [lineNumbers(), highlightActiveLine()])});
  }, [props.live, props.projectId, props.filePath, uiLanguage, dark]);
  useEffect(() => {
    view.current?.dispatch({effects: labels.current.reconfigure([
      EditorState.phrases.of(uiLanguage === 'ru' ? russianEditorPhrases : {}),
      placeholder(props.placeholder || ''),
      EditorView.contentAttributes.of({'aria-label': t("Редактор файла"), spellcheck: 'false'}),
    ])});
  }, [props.placeholder, uiLanguage]);
  useEffect(() => {
    const v = view.current;
    if (v && props.value !== lastValue.current) {
      lastValue.current = props.value;
      v.dispatch({changes: {from: 0, to: v.state.doc.length, insert: props.value}});
    }
  }, [props.value]);
  return <div className={`editor-host ${props.live ? 'is-live' : ''}`} ref={host} />;
});
