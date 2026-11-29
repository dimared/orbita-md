import {t} from './i18n';

type DiffRow = {kind: 'add' | 'remove' | 'context' | 'range' | 'note'; text: string; oldLine?: number; newLine?: number};

function diffRows(text: string, untracked: boolean): DiffRow[] {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (untracked) return lines.map((line, i) => ({kind: 'add', text: line, newLine: i + 1}));
  const rows: DiffRow[] = [];
  let oldLine = 0, newLine = 0, inHunk = false;
  for (const line of lines) {
    const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (range) {
      oldLine = Number(range[1]); newLine = Number(range[2]); inHunk = true;
      rows.push({kind: 'range', text: line}); continue;
    }
    if (line.startsWith('diff --') || line.startsWith('index ')) { inHunk = false; continue; }
    if (!inHunk) continue;
    if (line.startsWith('+')) rows.push({kind: 'add', text: line.slice(1), newLine: newLine++});
    else if (line.startsWith('-')) rows.push({kind: 'remove', text: line.slice(1), oldLine: oldLine++});
    else if (line.startsWith(' ')) rows.push({kind: 'context', text: line.slice(1), oldLine: oldLine++, newLine: newLine++});
    else if (line.startsWith('\\')) rows.push({kind: 'note', text: line});
  }
  return rows;
}

export function DiffView({text, untracked = false}: {text: string; untracked?: boolean}) {
  const rows = diffRows(text, untracked);
  return <div className="diff-content">{rows.length ? <table className="diff-table" aria-label={t("Изменения файла")}><tbody>{rows.map((row, i) => row.kind === 'range' || row.kind === 'note' ? <tr key={i} className={`diff-${row.kind}`}><td colSpan={4}>{row.text}</td></tr> : <tr key={i} className={`diff-${row.kind}`}><td className="diff-line-number">{row.oldLine ?? ''}</td><td className="diff-line-number">{row.newLine ?? ''}</td><td className="diff-sign" aria-label={row.kind === 'add' ? t("Добавлено") : row.kind === 'remove' ? t("Удалено") : undefined}>{row.kind === 'add' ? '+' : row.kind === 'remove' ? '−' : ' '}</td><td className="diff-line-text">{row.text || ' '}</td></tr>)}</tbody></table> : <p className="diff-empty">{t("Текстовых различий нет. Возможны изменения прав доступа, переименование или бинарное содержимое.")}</p>}</div>;
}
