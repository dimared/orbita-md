import {fileURLToPath} from 'node:url';

export async function systemTrash(file, {exec, fail}) {
  try {
    // GIO uses the desktop's trash implementation and refuses unsupported volumes.
    if (process.platform === 'linux') await exec('gio', ['trash', '--', file], {timeout: 30000});
    else {
      // Use only the native helper: trash's macOS fallback may create a private .Trash.
      const helper = process.platform === 'darwin' ? 'macos-trash' : process.platform === 'win32' ? 'windows-trash.exe' : '';
      if (!helper) throw new Error('Unsupported platform');
      const binary = fileURLToPath(new URL(`lib/${helper}`, import.meta.resolve('trash')));
      await exec(binary, [file], {timeout: 30000});
    }
  } catch (error) {
    const hint = process.platform === 'linux' && error.code === 'ENOENT' ? ' Установите GIO (пакет libglib2.0-bin в Ubuntu/Debian или glib2 в Fedora/Arch).' : '';
    fail(503, `Не удалось переместить файл в системную корзину.${hint} Проверьте доступ к корзине и права на файл. Удаление безвозвратно не выполняется.`);
  }
}
