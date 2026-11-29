import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline/promises';

// Pass private text on stdin. Command lines can be visible to other programs.
function dialog(command, args, input, timeout) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {stdio: ['pipe', 'ignore', 'ignore'], timeout, windowsHide: true});
    child.on('error', reject);
    child.on('exit', (code) => resolve(code === 0));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const appleString = (text) => '"' + text.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';

async function systemDialog(message, confirm) {
  if (process.platform === 'darwin') {
    const buttons = confirm ? 'buttons {"Cancel", "Allow"} default button "Cancel" cancel button "Cancel"' : 'buttons {"OK"} default button "OK"';
    const script = 'activate\nset answer to display dialog ' + appleString(message) + ' with title "OrbitaMD" ' + buttons + ' giving up after 120\nif gave up of answer then error number -128';
    return dialog('/usr/bin/osascript', ['-'], script, 125000);
  }
  if (process.platform === 'win32') {
    const script = `Add-Type -AssemblyName System.Windows.Forms
$body = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))
$result = [Windows.Forms.MessageBox]::Show($body, 'OrbitaMD', '${confirm ? 'YesNo' : 'OK'}', 'Information', '${confirm ? 'Button2' : 'Button1'}')
if ($result -ne '${confirm ? 'Yes' : 'OK'}') { exit 1 }`;
    return dialog('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], Buffer.from(message).toString('base64'), 120000);
  }
  // --text-info reads plain text from stdin; closing or cancelling returns failure.
  const args = ['--text-info', '--title=OrbitaMD', '--width=500', '--height=240', '--timeout=120'];
  if (confirm) args.push('--checkbox=Allow / Разрешить');
  return dialog('zenity', args, message, 125000);
}

export async function showPairingCode({code, reference, host, english}) {
  const message = english
    ? `Connect a browser to http://${host}\n\nBrowser request: ${reference}\nOne-time code: ${code}\n\nEnter this code only in the OrbitaMD tab showing the same request. Ignore this window if you did not request a code.`
    : `Подключение браузера к http://${host}\n\nНомер запроса: ${reference}\nОдноразовый код: ${code}\n\nВведите код во вкладке OrbitaMD с таким же номером запроса. Если вы не запрашивали код, закройте окно.`;
  if (process.stdout.isTTY) { process.stdout.write('\n' + message + '\n\n'); return; }
  if (!await systemDialog(message, false)) throw new Error('Dialog closed');
}

export async function confirmPath(target, english) {
  if (/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(target)) return false;
  const message = english ? `Allow OrbitaMD to access this path?\n\n${target}` : `Разрешить OrbitaMD доступ к этому пути?\n\n${target}`;
  if (process.stdin.isTTY && process.stdout.isTTY) {
    const rl = createInterface({input: process.stdin, output: process.stdout});
    try { return (await rl.question(message + ' [yes/no] ', {signal: AbortSignal.timeout(120000)})).trim() === 'yes'; }
    finally { rl.close(); }
  }
  return systemDialog(message, true);
}
