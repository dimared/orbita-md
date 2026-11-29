import fs from 'node:fs/promises';
import path from 'node:path';

export function cleanGitOutput(value) {
  return String(value ?? '')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1***@')
    .replace(/([?&](?:access_token|token|password|auth)=)[^\s&#]+/gi, '$1***');
}

export async function gitJournal(dataDir) {
  const file = path.join(dataDir, 'git-operations.json');
  let entries = [];
  try {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    if (Array.isArray(saved)) entries = saved.filter((entry) => typeof entry.project === 'string' && typeof entry.id === 'string' && entry.done === true).slice(0, 100);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('[OrbitaMD Git] Не удалось прочитать журнал операций:', error.message);
  }
  let writing = Promise.resolve();
  return {
    list: (project) => entries.filter((entry) => entry.project === project),
    latest: (project) => entries.find((entry) => entry.project === project) || null,
    find: (project, id) => entries.find((entry) => entry.project === project && entry.id === id) || null,
    async save(project, operation) {
      const snapshot = JSON.parse(JSON.stringify({...operation, project, output: cleanGitOutput(operation.output).slice(-16000), error: operation.error ? cleanGitOutput(operation.error).slice(-6000) : undefined}));
      entries = [snapshot, ...entries.filter((entry) => !(entry.project === project && entry.id === operation.id))];
      const counts = new Map();
      entries = entries.filter((entry) => {
        const count = (counts.get(entry.project) || 0) + 1; counts.set(entry.project, count); return count <= 20;
      }).slice(0, 100);
      const content = JSON.stringify(entries, null, 2);
      const next = writing.catch(() => {}).then(async () => {
        const temporary = `${file}.tmp`;
        await fs.writeFile(temporary, content, {mode: 0o600}); await fs.rename(temporary, file);
      });
      writing = next; await next;
    },
  };
}
