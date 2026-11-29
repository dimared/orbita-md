import {execFile} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';

const exec = promisify(execFile);
const label = 'local.orbita-md.editor';
const xml = (value) => String(value).replace(/[<>&"']/g, (c) => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'}[c]));
const quoteDesktop = (value) => `"${value.replace(/[\\"`$]/g, '\\$&').replace(/%/g, '%%')}"`;

export async function startupSettings({appRoot, dataDir, port}) {
  const settingsFile = path.join(dataDir, 'settings.json');
  let settings = {openBrowser: false};
  try { settings = {...settings, ...JSON.parse(await fs.readFile(settingsFile, 'utf8'))}; } catch {}
  const entry = process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`)
    : process.platform === 'linux' ? path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'orbita-md.desktop')
    : path.join(process.env.APPDATA || os.homedir(), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'OrbitaMD.lnk');
  // Recognize old entries without enabling or modifying system autostart on launch.
  const legacyEntry = process.platform === 'darwin' ? path.join(path.dirname(entry), 'local.folio.editor.plist')
    : path.join(path.dirname(entry), process.platform === 'linux' ? 'folio.desktop' : 'Folio.lnk');
  async function enabled() {
    const present = await Promise.all([entry, legacyEntry].map((file) => fs.access(file).then(() => true, () => false)));
    return present.some(Boolean);
  }
  async function removeEntry(file) {
    await fs.unlink(file).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  }
  async function writeEntry() {
    const script = path.join(appRoot, 'server', 'index.mjs');
    const launcher = process.env.ORBITA_MAC_APP || process.env.ORBITA_LAUNCHER;
    const executable = launcher || process.execPath;
    const args = launcher ? ['--autostart'] : [script, '--autostart'];
    const cwd = launcher ? path.dirname(launcher) : appRoot;
    await fs.mkdir(path.dirname(entry), {recursive: true});
    if (process.platform === 'darwin') {
      const log = path.join(dataDir, 'startup.log');
      const env = {PORT: String(port), ORBITA_MD_DATA_DIR: dataDir, PATH: process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin'};
      await fs.writeFile(entry, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array>${[executable, ...args].map((s) => `<string>${xml(s)}</string>`).join('')}</array><key>WorkingDirectory</key><string>${xml(cwd)}</string><key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k,v]) => `<key>${k}</key><string>${xml(v)}</string>`).join('')}</dict><key>RunAtLoad</key><true/><key>StandardOutPath</key><string>${xml(log)}</string><key>StandardErrorPath</key><string>${xml(log)}</string></dict></plist>\n`, {mode: 0o600});
    } else if (process.platform === 'linux') {
      const desktopArgs = ['/usr/bin/env', `PORT=${port}`, `ORBITA_MD_DATA_DIR=${dataDir}`, `PATH=${process.env.PATH || '/usr/bin:/bin'}`, executable, ...args];
      await fs.writeFile(entry, `[Desktop Entry]\nType=Application\nName=OrbitaMD\nComment=Local Markdown editor\nExec=${desktopArgs.map(quoteDesktop).join(' ')}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`, {mode: 0o600});
    } else if (process.platform === 'win32') {
      const ps = (value) => "'" + String(value).replace(/'/g, "''") + "'";
      const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const command = launcher ? '--autostart' : `"${script}" --autostart`;
      const env = {PORT: String(port), ORBITA_MD_DATA_DIR: dataDir, PATH: process.env.PATH || ''};
      const launch = `${Object.entries(env).map(([k,v]) => `$env:${k} = ${ps(v)}`).join('; ')}; Start-Process -FilePath ${ps(executable)} -ArgumentList ${ps(command)} -WorkingDirectory ${ps(cwd)} -WindowStyle Hidden`;
      const argumentsText = `-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${Buffer.from(launch, 'utf16le').toString('base64')}`;
      const create = `$shell = New-Object -ComObject WScript.Shell; $shortcut = $shell.CreateShortcut(${ps(entry)}); $shortcut.TargetPath = ${ps(powershell)}; $shortcut.Arguments = ${ps(argumentsText)}; $shortcut.WorkingDirectory = ${ps(cwd)}; $shortcut.WindowStyle = 7; $shortcut.Description = 'OrbitaMD local editor'; $shortcut.Save()`;
      await exec(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(create, 'utf16le').toString('base64')], {timeout: 15000});
    } else throw new Error('Автозапуск для этой системы пока не поддерживается.');
  }
  return {
    get: async () => ({...settings, autostart: await enabled(), supported: ['darwin','linux','win32'].includes(process.platform), platform: process.platform}),
    update: async (input) => {
      if (typeof input.autostart !== 'boolean' || typeof input.openBrowser !== 'boolean') throw new Error('Некорректные настройки запуска.');
      if (input.autostart) {
        await writeEntry();
        await removeEntry(legacyEntry);
      } else {
        await removeEntry(entry);
        await removeEntry(legacyEntry);
      }
      settings = {openBrowser: input.openBrowser};
      const temporary = `${settingsFile}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(settings), {mode: 0o600});
      await fs.rename(temporary, settingsFile);
      return {...settings, autostart: input.autostart, supported: true, platform: process.platform};
    },
    shouldOpen: () => settings.openBrowser,
  };
}
