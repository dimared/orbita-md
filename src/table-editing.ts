import {isolateHistory, redo, undo} from '@codemirror/commands';
import {markdownLanguage} from '@codemirror/lang-markdown';
import {StateEffect, StateField, Transaction} from '@codemirror/state';
import type {EditorState} from '@codemirror/state';
import {EditorView, WidgetType} from '@codemirror/view';

import {getLanguage, t} from './i18n';
type Alignment = '' | 'left' | 'center' | 'right';
type Cell = {text: string; from: number; to: number};
type Row = {cells: Cell[]; from: number; to: number};
type Table = {text: string; from: number; to: number; rows: Row[]; alignment: Alignment[]; indent: string};
type CellPosition = {row: number; col: number};
type SourceRange = {from: number; to: number};

const sourceMode = StateEffect.define<SourceRange | null>({
  map: (value, changes) => value && ({from: changes.mapPos(value.from, -1), to: changes.mapPos(value.to, 1)}),
});
export const tableSourceState = StateField.define<SourceRange | null>({
  create: () => null,
  update(value, transaction) {
    if (value) value = {from: transaction.changes.mapPos(value.from, -1), to: transaction.changes.mapPos(value.to, 1)};
    for (const effect of transaction.effects) if (effect.is(sourceMode)) value = effect.value;
    if (value && transaction.selection && !transaction.state.selection.ranges.some((range) => range.from <= value!.to && range.to >= value!.from)) return null;
    return value;
  },
});

// Match GFM's escaped-pipe rules, including pipes inside inline code. Keep
// offsets into the original document so typing only replaces the edited row.
function rowCells(line: string, offset: number): Cell[] {
  const pipes: number[] = [];
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '|' && !escaped) pipes.push(i);
    escaped = line[i] === '\\' && !escaped;
  }
  const boundaries = [-1, ...pipes, line.length];
  const cells = boundaries.slice(1).map((end, i) => {
    const start = boundaries[i] + 1;
    const raw = line.slice(start, end);
    const leading = raw.length - raw.trimStart().length;
    const text = raw.trim();
    return {text, from: offset + start + leading, to: offset + start + leading + text.length};
  });
  if (pipes.length && !line.slice(0, pipes[0]).trim()) cells.shift();
  if (pipes.length && !line.slice(pipes.at(-1)! + 1).trim()) cells.pop();
  return cells;
}

function parseTable(text: string, from: number): Table | null {
  const lines = text.split('\n');
  if (lines.length < 2) return null;
  const alignmentCells = rowCells(lines[1], 0);
  if (!alignmentCells.length || alignmentCells.some((cell) => !/^:?-+:?$/.test(cell.text))) return null;
  const alignment = alignmentCells.map(({text: delimiter}): Alignment => delimiter.startsWith(':') ? delimiter.endsWith(':') ? 'center' : 'left' : delimiter.endsWith(':') ? 'right' : '');
  let offset = from;
  const rows: Row[] = [];
  lines.forEach((line, i) => {
    if (i !== 1) rows.push({cells: rowCells(line, offset), from: offset, to: offset + line.length});
    offset += line.length + 1;
  });
  // Extra cells are ignored by GFM. Leave those tables in source mode instead
  // of silently dropping their hidden contents during a structural operation.
  if (rows[0].cells.length !== alignment.length || rows.some((row) => row.cells.length > alignment.length)) return null;
  return {text, from, to: from + text.length, rows, alignment, indent: lines[0].match(/^ */)?.[0] || ''};
}

function escapePipes(value: string): string {
  let result = '', escaped = false;
  for (const char of value.replace(/[\r\n\t]+/g, ' ')) {
    if (char === '|' && !escaped) result += '\\';
    result += char;
    escaped = char === '\\' && !escaped;
  }
  return result;
}
function values(table: Table): string[][] {
  return table.rows.map((row) => table.alignment.map((_, col) => row.cells[col]?.text || ''));
}
function serialize(rows: string[][], alignment: Alignment[], indent: string): string {
  const line = (cells: string[]) => `${indent}| ${cells.join(' | ')} |`;
  const delimiters = alignment.map((align) => align === 'center' ? ':---:' : align === 'left' ? ':---' : align === 'right' ? '---:' : '---');
  return [line(rows[0]), line(delimiters), ...rows.slice(1).map(line)].join('\n');
}

type MarkdownNode = ReturnType<typeof markdownLanguage.parser.parse>['topNode'];
function inlineContent(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const append = (node: MarkdownNode, parent: Node) => {
    if (['EmphasisMark', 'StrikethroughMark', 'CodeMark'].includes(node.name)) return;
    if (node.name === 'Escape') { parent.appendChild(document.createTextNode(text.slice(node.from + 1, node.to))); return; }
    if (node.name === 'Entity') {
      const decoder = document.createElement('textarea'); decoder.innerHTML = text.slice(node.from, node.to);
      parent.appendChild(document.createTextNode(decoder.value)); return;
    }
    if (node.name === 'Link' || node.name === 'Image') {
      // Editing a link is done inside its cell, rather than navigating away.
      const label = text.slice(node.from, node.to).match(/^!?\[([\s\S]*)\]\([^)]*\)$/)?.[1];
      if (label !== undefined) {
        const span = document.createElement('span'); span.className = node.name === 'Link' ? 'live-link' : 'live-table-image-label';
        span.append(inlineContent(label)); parent.appendChild(span); return;
      }
    }
    const tag = ({StrongEmphasis: 'strong', Emphasis: 'em', Strikethrough: 's', InlineCode: 'code'} as Record<string, string>)[node.name];
    const target = tag ? document.createElement(tag) : parent;
    if (tag) parent.appendChild(target);
    if (node.name === 'InlineCode') {
      const marks = node.getChildren('CodeMark');
      let content = marks.length > 1 ? text.slice(marks[0].to, marks.at(-1)!.from) : text.slice(node.from, node.to);
      if (/^ .* $/.test(content) && content.trim()) content = content.slice(1, -1);
      target.appendChild(document.createTextNode(content.replace(/\\\|/g, '|'))); return;
    }
    let position = node.from;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.from > position) target.appendChild(document.createTextNode(text.slice(position, child.from)));
      append(child, target); position = child.to;
    }
    if (position < node.to) target.appendChild(document.createTextNode(text.slice(position, node.to)));
  };
  append(markdownLanguage.parser.parse(text).topNode, fragment);
  return fragment;
}

const controllers = new WeakMap<HTMLElement, TableController>();
const editorTables = new WeakMap<EditorView, Set<TableController>>();
export function focusTableCell(view: EditorView): boolean {
  const position = view.state.selection.main.head;
  const table = [...(editorTables.get(view) || [])].find((item) => item.table.from <= position && position <= item.table.to);
  if (!table) return false;
  table.focusSelection(); return true;
}

export function enterAdjacentTable(view: EditorView, direction: -1 | 1): boolean {
  const {doc, selection} = view.state;
  if (selection.ranges.length !== 1 || !selection.main.empty) return false;
  const line = doc.lineAt(selection.main.head);
  const next = line.number + direction;
  const table = [...(editorTables.get(view) || [])].find(({table}) =>
    doc.lineAt(direction > 0 ? table.from : table.to).number === next);
  if (!table) return false;
  // Within a wrapped paragraph, let CodeMirror move by one visual line.
  const cursor = view.moveVertically(selection.main, direction > 0);
  if (doc.lineAt(cursor.head).number === line.number) return false;
  const x = selection.main.goalColumn == null ? view.coordsAtPos(selection.main.head)?.left :
    view.contentDOM.getBoundingClientRect().left + selection.main.goalColumn;
  table.focusEdge(direction, x);
  return true;
}

class TableController {
  readonly locale = getLanguage();
  readonly element = document.createElement('div');
  private readonly resize: ResizeObserver;
  private grid = document.createElement('table');
  private scroll = document.createElement('div');
  private caption = document.createElement('span');
  private rowMenu: HTMLSelectElement;
  private colMenu: HTMLSelectElement;
  private alignMenu: HTMLSelectElement;
  private cells: HTMLElement[][] = [];
  private input: HTMLTextAreaElement | null = null;
  private active: CellPosition = {row: 0, col: 0};
  private writing = false;
  private composing = false;
  private firstInput = true;
  private disposed = false;
  private focusFrame = 0;

  constructor(readonly view: EditorView, public table: Table) {
    // CodeMirror measures the outer widget's border box. Keep the table's
    // vertical spacing inside that box so hit-testing matches its position.
    this.element.className = 'live-table-block'; this.element.contentEditable = 'false';
    const panel = document.createElement('div'); panel.className = 'live-table markdown-body';
    this.element.append(panel);
    this.element.setAttribute('aria-label', t("Таблица"));
    const toolbar = document.createElement('div'); toolbar.className = 'live-table-toolbar'; toolbar.setAttribute('role', 'toolbar'); toolbar.setAttribute('aria-label', t("Действия с таблицей"));
    this.caption.className = 'live-table-position';
    this.rowMenu = this.menu(t("Строка"), [['above', t("Вставить выше")], ['below', t("Вставить ниже")], ['delete', t("Удалить строку")]], (action) => this.changeRow(action));
    this.colMenu = this.menu(t("Столбец"), [['before', t("Вставить слева")], ['after', t("Вставить справа")], ['delete', t("Удалить столбец")]], (action) => this.changeColumn(action));
    this.alignMenu = this.menu(t("Выравнивание"), [['default', t("По умолчанию")], ['left', t("По левому краю")], ['center', t("По центру")], ['right', t("По правому краю")]], (action) => this.align(action));
    const source = document.createElement('button'); source.type = 'button'; source.className = 'live-table-source'; source.textContent = t("Исходник"); source.title = t("Редактировать Markdown таблицы");
    source.addEventListener('click', () => {
      const position = this.cellPosition();
      this.view.dispatch({selection: {anchor: position}, effects: sourceMode.of({from: this.table.from, to: this.table.to})}); this.view.focus();
    });
    toolbar.append(this.caption, this.rowMenu, this.colMenu, this.alignMenu, source);
    this.scroll.className = 'live-table-scroll'; this.grid.setAttribute('role', 'grid'); this.grid.setAttribute('aria-label', t("Редактируемая таблица"));
    this.scroll.append(this.grid); panel.append(toolbar, this.scroll);
    this.element.addEventListener('keydown', (event) => {
      const key = event.key.toLowerCase();
      if (event.target !== this.input && (event.metaKey || event.ctrlKey) && (key === 'z' || key === 'y')) {
        event.preventDefault(); event.stopPropagation();
        (key === 'y' || event.shiftKey ? redo : undo)(this.view); this.deferFocus(); return;
      }
      if (event.key === 'Escape' && event.target !== this.input) { event.preventDefault(); this.leave(1); }
    });
    editorTables.set(view, editorTables.get(view) || new Set()); editorTables.get(view)!.add(this);
    controllers.set(this.element, this); this.render();
    this.resize = new ResizeObserver(() => this.view.requestMeasure());
    this.resize.observe(this.element);
  }

  private menu(label: string, options: string[][], action: (value: string) => void): HTMLSelectElement {
    const select = document.createElement('select'); select.className = 'live-table-menu'; select.setAttribute('aria-label', label); select.title = label === t("Выравнивание") ? t("Выравнивание текущего столбца") : t("Действия: {0}", label.toLowerCase());
    const placeholder = new Option(label, ''); placeholder.disabled = true; select.add(placeholder);
    options.forEach(([value, text]) => select.add(new Option(text, value)));
    select.value = ''; select.addEventListener('change', () => { const value = select.value; select.value = ''; action(value); }); return select;
  }
  private current(): boolean {
    return !this.disposed && this.view.state.sliceDoc(this.table.from, this.table.to) === this.table.text;
  }
  private cellPosition(): number {
    return this.table.rows[this.active.row]?.cells[this.active.col]?.from ?? this.table.rows[this.active.row].to;
  }
  private setSelection(start = 0, end = start) {
    if (!this.current()) return;
    const cell = this.table.rows[this.active.row].cells[this.active.col];
    const from = cell?.from ?? this.table.rows[this.active.row].to;
    this.view.dispatch({selection: {anchor: from + Math.min(start, cell?.text.length || 0), head: from + Math.min(end, cell?.text.length || 0)}});
  }
  private render() {
    const focused = this.input && document.activeElement === this.input;
    const needsGrid = this.cells.length !== this.table.rows.length || this.cells.some((row) => row.length !== this.table.alignment.length);
    if (needsGrid) {
      this.grid.replaceChildren(); this.cells = [];
      this.table.rows.forEach((_, rowIndex) => {
        const row = document.createElement('tr'); row.setAttribute('role', 'row');
        const cells = this.table.alignment.map((_, colIndex) => {
          const cell = document.createElement(rowIndex === 0 ? 'th' : 'td');
          if (rowIndex === 0) cell.setAttribute('scope', 'col');
          cell.setAttribute('role', rowIndex === 0 ? 'columnheader' : 'gridcell');
          cell.addEventListener('click', () => { if (!this.input || !cell.contains(this.input)) this.activate(rowIndex, colIndex); });
          cell.addEventListener('keydown', (event) => {
            if (event.target !== cell) return;
            if (!event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
              event.preventDefault(); event.stopPropagation();
              this.moveRow(event.key === 'ArrowUp' ? -1 : 1);
              return;
            }
            if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); event.stopPropagation(); this.activate(rowIndex, colIndex); }
            if (event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); this.active = {row: rowIndex, col: colIndex}; this.move(event.shiftKey ? -1 : 1); }
          });
          row.append(cell); return cell;
        });
        this.cells.push(cells); this.grid.append(row);
      });
    }
    this.grid.style.minWidth = `${Math.max(300, this.table.alignment.length * 140) / 16}rem`;
    this.cells.forEach((row, rowIndex) => row.forEach((cell, colIndex) => {
      const selected = rowIndex === this.active.row && colIndex === this.active.col;
      cell.style.textAlign = this.table.alignment[colIndex] || 'left';
      cell.tabIndex = selected ? 0 : -1; cell.classList.toggle('is-selected', selected);
      cell.setAttribute('aria-selected', String(selected));
      cell.setAttribute('aria-label', t("{0}, столбец {1}", rowIndex === 0 ? t("Заголовок") : t("Строка {0}", rowIndex), colIndex + 1));
      if (selected && this.input) {
        delete cell.dataset.markdown;
        if (!cell.contains(this.input)) cell.replaceChildren(this.input);
        const value = this.table.rows[rowIndex].cells[colIndex]?.text || '';
        if (!this.writing && this.input.value !== value) {
          if (this.composing) { this.composing = false; this.input.blur(); }
          const range = this.view.state.selection.main, from = this.table.rows[rowIndex].cells[colIndex]?.from || 0;
          const start = Math.max(0, Math.min(range.from - from, value.length));
          const end = Math.max(0, Math.min(range.to - from, value.length));
          this.input.value = value; this.input.setSelectionRange(start, end);
        }
        this.input.setAttribute('aria-label', t("Редактирование: {0}, столбец {1}", rowIndex === 0 ? t("заголовок") : t("строка {0}", rowIndex), colIndex + 1));
        this.input.style.textAlign = cell.style.textAlign;
      } else {
        const text = this.table.rows[rowIndex].cells[colIndex]?.text || '';
        if (cell.dataset.markdown !== text || needsGrid || cell.querySelector('textarea')) {
          cell.replaceChildren(inlineContent(text)); cell.dataset.markdown = text;
        }
      }
    }));
    this.caption.textContent = `${this.active.row === 0 ? t("Заголовок") : t("Строка {0}", this.active.row)} · ${this.active.col + 1}`;
    this.rowMenu.options[1].disabled = this.active.row === 0;
    const deleteRow = this.rowMenu.options[3];
    deleteRow.disabled = this.table.rows.length === 1;
    deleteRow.text = this.active.row === 0 ? t("Удалить заголовок") : t("Удалить строку");
    deleteRow.title = deleteRow.disabled ? t("В таблице должна остаться хотя бы одна строка") : this.active.row === 0 ? t("Следующая строка станет заголовком") : '';
    this.colMenu.options[3].disabled = this.table.alignment.length === 1;
    this.alignMenu.title = t("Выравнивание столбца {0}: {1}", this.active.col + 1, {'': t("по умолчанию"), left: t("слева"), center: t("по центру"), right: t("справа")}[this.table.alignment[this.active.col]]);
    if (focused && needsGrid) this.deferFocus();
  }
  update(table: Table) {
    this.table = table;
    this.active.row = Math.min(this.active.row, table.rows.length - 1); this.active.col = Math.min(this.active.col, table.alignment.length - 1);
    if (!this.writing && this.input && document.activeElement === this.input) {
      const head = this.view.state.selection.main.head;
      table.rows.forEach((row, rowIndex) => row.cells.forEach((cell, colIndex) => {
        if (head >= cell.from && head <= cell.to) this.active = {row: rowIndex, col: colIndex};
      }));
    }
    this.render();
  }
  private deferFocus() {
    cancelAnimationFrame(this.focusFrame);
    this.focusFrame = requestAnimationFrame(() => {
      if (this.disposed || !this.element.isConnected) return;
      if (this.input) this.input.focus({preventScroll: true});
      else this.cells[this.active.row]?.[this.active.col]?.focus({preventScroll: true});
      this.view.requestMeasure();
    });
  }
  private focusCell(row: number, col: number) {
    this.active = {row, col};
    this.input = null;
    this.render();
    const cell = this.cells[row][col];
    cell.focus({preventScroll: true});
    this.setSelection();
    cell.scrollIntoView({block: 'nearest', inline: 'nearest'});
  }
  focusEdge(direction: -1 | 1, x?: number) {
    const row = direction > 0 ? 0 : this.cells.length - 1;
    const col = this.cells[row].findIndex((cell) => x == null || x <= cell.getBoundingClientRect().right);
    this.focusCell(row, col < 0 ? this.cells[row].length - 1 : col);
  }
  private moveRow(direction: -1 | 1, keepEditing = false) {
    const row = this.active.row + direction;
    if (row < 0 || row >= this.cells.length) this.leave(direction, false);
    else if (keepEditing) this.activate(row, this.active.col);
    else this.focusCell(row, this.active.col);
  }
  focusSelection() {
    const head = this.view.state.selection.main.head;
    let position = this.active;
    this.table.rows.forEach((row, rowIndex) => row.cells.forEach((cell, colIndex) => {
      if (cell.from <= head && head <= cell.to) position = {row: rowIndex, col: colIndex};
    }));
    this.activate(position.row, position.col, false);
  }
  private activate(row: number, col: number, selectAll = false) {
    if (!this.current()) return;
    this.active = {row, col}; this.firstInput = true;
    const input = document.createElement('textarea'); input.className = 'live-table-input'; input.rows = 1; input.spellcheck = false;
    input.setAttribute('aria-label', t("Редактирование: {0}, столбец {1}", row === 0 ? t("заголовок") : t("строка {0}", row), col + 1));
    input.title = t("Tab — следующая ячейка · Enter — строка ниже · Escape — завершить");
    input.value = this.table.rows[row].cells[col]?.text || '';
    this.input = input; this.render(); input.focus({preventScroll: true});
    const cell = this.table.rows[row].cells[col], range = this.view.state.selection.main;
    const start = cell && range.from >= cell.from && range.to <= cell.to ? range.from - cell.from : input.value.length;
    const end = cell && range.from >= cell.from && range.to <= cell.to ? range.to - cell.from : input.value.length;
    input.setSelectionRange(selectAll ? 0 : start, selectAll ? input.value.length : end);
    this.setSelection(input.selectionStart, input.selectionEnd);
    input.addEventListener('input', () => this.writeCell());
    input.addEventListener('select', () => { if (!this.writing && !this.composing) this.setSelection(input.selectionStart, input.selectionEnd); });
    input.addEventListener('compositionstart', () => { this.composing = true; });
    input.addEventListener('compositionend', () => { this.composing = false; this.writeCell(); });
    input.addEventListener('keydown', (event) => this.keydown(event));
    input.addEventListener('paste', (event) => {
      if (!event.clipboardData?.types.includes('text/plain')) return;
      const plain = event.clipboardData?.getData('text/plain');
      if (plain === undefined) return;
      event.preventDefault(); event.stopPropagation();
      input.setRangeText(plain.replace(/[\r\n\t]+/g, ' '), input.selectionStart, input.selectionEnd, 'end'); this.writeCell();
    });
    input.addEventListener('blur', () => {
      // No deferred draft: every input event is already in the Markdown document.
      this.composing = false;
      queueMicrotask(() => {
        if (this.input !== input || this.disposed || this.element.contains(document.activeElement)) return;
        this.input = null; this.render(); this.view.requestMeasure();
      });
    });
    this.view.requestMeasure();
  }
  private writeCell() {
    const input = this.input;
    if (!input || !this.current()) return;
    const start = escapePipes(input.value.slice(0, input.selectionStart)).length;
    const end = escapePipes(input.value.slice(0, input.selectionEnd)).length;
    const value = escapePipes(input.value);
    if (!this.composing && input.value !== value) { input.value = value; input.setSelectionRange(start, end); }
    const row = this.table.rows[this.active.row];
    if (row.cells[this.active.col]?.text === value) return;
    const cells = this.table.alignment.map((_, col) => col === this.active.col ? value : row.cells[col]?.text || '');
    // Canonical outer pipes keep an empty first cell or a trailing backslash
    // from changing the row's column count. Other rows remain byte-for-byte.
    const line = `${this.table.indent}| ${cells.join(' | ')} |`;
    const next = rowCells(line, row.from)[this.active.col];
    const leading = value.length - value.trimStart().length;
    this.writing = true;
    try {
      this.view.dispatch({changes: {from: row.from, to: row.to, insert: line}, selection: {anchor: next.from + Math.max(0, Math.min(start - leading, next.text.length)), head: next.from + Math.max(0, Math.min(end - leading, next.text.length))}, annotations: [Transaction.userEvent.of('input.type'), ...(this.firstInput ? [isolateHistory.of('before')] : [])]});
      this.firstInput = false;
    } finally { this.writing = false; }
    this.view.requestMeasure();
  }
  private replace(rows: string[][], alignment: Alignment[]) {
    if (!this.current()) return;
    const text = serialize(rows, alignment, this.table.indent), next = parseTable(text, this.table.from);
    if (!next) return;
    const cell = next.rows[this.active.row].cells[this.active.col];
    this.writing = true;
    try {
      this.view.dispatch({changes: {from: this.table.from, to: this.table.to, insert: text}, selection: {anchor: cell.from}, annotations: [Transaction.userEvent.of('input.table'), isolateHistory.of('full')]});
    } finally { this.writing = false; }
    this.firstInput = true; this.view.requestMeasure();
  }
  private changeRow(action: string) {
    if (!this.current()) return;
    const rows = values(this.table), row = this.active.row;
    if (action === 'delete') { if (rows.length === 1) return; rows.splice(row, 1); this.active.row = Math.min(row, rows.length - 1); }
    else { if (action === 'above' && row === 0) return; const index = row + (action === 'below' ? 1 : 0); rows.splice(index, 0, this.table.alignment.map(() => '')); this.active.row = index; }
    this.input = null; this.replace(rows, [...this.table.alignment]); this.activate(this.active.row, this.active.col);
  }
  private changeColumn(action: string) {
    if (!this.current()) return;
    const rows = values(this.table), alignment = [...this.table.alignment], col = this.active.col;
    if (action === 'delete') {
      if (alignment.length === 1) return;
      rows.forEach((row) => row.splice(col, 1)); alignment.splice(col, 1); this.active.col = Math.min(col, alignment.length - 1);
    } else {
      const index = col + (action === 'after' ? 1 : 0);
      rows.forEach((row) => row.splice(index, 0, '')); alignment.splice(index, 0, ''); this.active.col = index;
    }
    this.input = null; this.replace(rows, alignment); this.activate(this.active.row, this.active.col);
  }
  private align(action: string) {
    const alignment = [...this.table.alignment]; alignment[this.active.col] = action === 'default' ? '' : action as Alignment;
    this.replace(values(this.table), alignment); this.activate(this.active.row, this.active.col);
  }
  private move(delta: number) {
    const count = this.table.alignment.length, index = this.active.row * count + this.active.col + delta;
    if (index < 0) { this.leave(-1); return; }
    if (index >= this.table.rows.length * count) { this.active.col = index % count; this.changeRow('below'); return; }
    this.activate(Math.floor(index / count), index % count, true);
  }
  private leave(direction: -1 | 1, extendDocument = true) {
    if (!this.current()) return;
    const doc = this.view.state.doc;
    const next = doc.lineAt(direction < 0 ? this.table.from : this.table.to).number + direction;
    const atEdge = next < 1 || next > doc.lines;
    if (atEdge && !extendDocument) return;
    this.input = null; this.render();
    if (atEdge) {
      const from = direction < 0 ? 0 : doc.length;
      this.view.dispatch({changes: {from, insert: '\n\n'}, selection: {anchor: direction < 0 ? 0 : from + 2}, annotations: isolateHistory.of('full'), scrollIntoView: true});
    } else {
      const line = doc.line(next);
      this.view.dispatch({selection: {anchor: direction < 0 ? line.to : line.from}, scrollIntoView: true});
    }
    this.view.focus();
  }
  private keydown(event: KeyboardEvent) {
    if (event.isComposing || this.composing) return;
    const input = this.input; if (!input) return;
    const mod = event.metaKey || event.ctrlKey, key = event.key.toLowerCase();
    if (mod && (key === 'z' || key === 'y')) {
      event.preventDefault(); event.stopPropagation(); this.firstInput = true;
      (key === 'y' || event.shiftKey ? redo : undo)(this.view); this.deferFocus(); return;
    }
    if (event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); this.move(event.shiftKey ? -1 : 1); }
    else if (event.key === 'Enter' && !mod && !event.altKey) {
      event.preventDefault(); event.stopPropagation();
      const row = this.active.row + (event.shiftKey ? -1 : 1);
      if (row < 0) this.leave(-1);
      else if (row >= this.table.rows.length) this.changeRow('below');
      else this.activate(row, this.active.col, true);
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); this.input = null; this.render(); this.cells[this.active.row][this.active.col].focus(); this.firstInput = true; this.view.requestMeasure();
    } else if ((event.key === 'ArrowUp' && input.selectionStart === 0 && input.selectionEnd === 0) || (event.key === 'ArrowDown' && input.selectionStart === input.value.length && input.selectionEnd === input.value.length)) {
      if (mod || event.altKey || event.shiftKey) return;
      event.preventDefault(); event.stopPropagation();
      this.moveRow(event.key === 'ArrowUp' ? -1 : 1, true);
    }
  }
  destroy() { this.disposed = true; this.resize.disconnect(); cancelAnimationFrame(this.focusFrame); editorTables.get(this.view)?.delete(this); }
}

export class EditableTableWidget extends WidgetType {
  private readonly locale = getLanguage();
  private constructor(readonly table: Table) { super(); }
  static create(state: EditorState, from: number, to: number): EditableTableWidget | null {
    const table = parseTable(state.sliceDoc(from, to), from); return table ? new EditableTableWidget(table) : null;
  }
  eq(other: EditableTableWidget) { return this.locale === other.locale && other.table.text === this.table.text && other.table.from === this.table.from; }
  toDOM(view: EditorView) { return new TableController(view, this.table).element; }
  updateDOM(element: HTMLElement) { const controller = controllers.get(element); if (!controller || controller.locale !== this.locale) return false; controller.update(this.table); return true; }
  destroy(element: HTMLElement) { controllers.get(element)?.destroy(); controllers.delete(element); }
  ignoreEvent() { return true; }
}

export class TableSourceWidget extends WidgetType {
  private readonly locale = getLanguage();
  constructor(readonly pos: number) { super(); }
  eq(other: TableSourceWidget) { return this.locale === other.locale && other.pos === this.pos; }
  toDOM(view: EditorView) {
    const wrapper = document.createElement('div'); wrapper.className = 'live-table-source-bar'; wrapper.contentEditable = 'false';
    const button = document.createElement('button'); button.type = 'button'; button.textContent = t("Визуальная таблица");
    button.addEventListener('click', () => { view.dispatch({effects: sourceMode.of(null)}); if (!focusTableCell(view)) view.focus(); });
    wrapper.append(button); return wrapper;
  }
  ignoreEvent() { return true; }
}
