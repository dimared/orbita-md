import {spawn} from 'node:child_process';

// Send the ticket to the OS handler through stdin, so the helper's argv and
// OrbitaMD's logs contain no credentials. The URL always comes from our server.
export function openBrowser(url) {
  let command, args;
  if (process.platform === 'darwin') {
    command = '/usr/bin/osascript';
    args = ['-l', 'JavaScript', '-e', `ObjC.import('AppKit');
const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const url = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding);
if (!$.NSWorkspace.sharedWorkspace.openURL($.NSURL.URLWithString(url))) throw Error('open failed');`];
  } else if (process.platform === 'win32') {
    command = 'powershell.exe';
    args = ['-NoProfile', '-NonInteractive', '-Command', '$info = New-Object System.Diagnostics.ProcessStartInfo; $info.FileName = [Console]::In.ReadToEnd(); $info.UseShellExecute = $true; [void][System.Diagnostics.Process]::Start($info)'];
  } else {
    command = 'python3';
    // GIO resolves the default browser, including desktop portals.
    args = ['-c', `import ctypes as c, ctypes.util, sys
gio = c.CDLL(ctypes.util.find_library('gio-2.0') or 'libgio-2.0.so.0')
launch = gio.g_app_info_launch_default_for_uri
launch.argtypes = [c.c_char_p, c.c_void_p, c.c_void_p]
sys.exit(0 if launch(sys.stdin.buffer.read(), None, None) else 1)`];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {stdio: ['pipe', 'ignore', 'ignore'], timeout: 10000, windowsHide: true});
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error('Browser unavailable')));
    child.stdin.on('error', () => {});
    child.stdin.end(url);
  });
}
