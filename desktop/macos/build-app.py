#!/usr/bin/env python3
"""Build a local macOS launcher linked to this checkout and its Node runtime."""
import argparse
import json
import os
from pathlib import Path
from zipfile import ZipFile
import platform
import plistlib
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, default=root.parent / 'OrbitaMD.app')
parser.add_argument('--portable-zip', type=Path, help='Embed the matching portable release for a standalone .app')
parser.add_argument('--port', type=int, default=int(os.environ.get('PORT', '8080')))
arguments = parser.parse_args()
if sys.platform != 'darwin':
    parser.error('Сборка .app доступна только на macOS с Command Line Tools for Xcode.')
if not 1 <= arguments.port <= 65535:
    parser.error('Порт должен быть от 1 до 65535.')
node = os.environ.get('ORBITA_MD_NODE') or shutil.which('node')
if not node:
    parser.error('Не найден Node.js. Установите Node.js 22.12+ или задайте ORBITA_MD_NODE.')
node = str(Path(node).resolve())
version = subprocess.check_output([node, '--version'], text=True).strip().lstrip('v')
if tuple(int(value) for value in version.split('.')[:2]) < (22, 12):
    parser.error('Нужен Node.js 22.12 или новее.')
if not arguments.portable_zip and (not (root / 'dist/index.html').is_file() or not (root / 'node_modules/express').exists()):
    parser.error('Сначала выполните pnpm install и pnpm build.')
output = arguments.output.expanduser().absolute()
if output.suffix != '.app':
    parser.error('--output должен указывать на папку с расширением .app.')
if output.exists():
    info = output / 'Contents/Info.plist'
    if not info.is_file() or plistlib.loads(info.read_bytes()).get('CFBundleIdentifier') != 'local.orbita-md.launcher':
        parser.error('По указанному пути находится другое приложение; оно не будет заменено.')
build = root / '.desktop-build'
build.mkdir(exist_ok=True)
staging = build / 'OrbitaMD.app'
if staging.exists():
    shutil.rmtree(staging)
macos = staging / 'Contents/MacOS'
resources = staging / 'Contents/Resources'
macos.mkdir(parents=True)
resources.mkdir(parents=True)
architecture = 'arm64' if platform.machine() == 'arm64' else 'x86_64'
compile_options = ['xcrun', 'swiftc', '-O', '-swift-version', '5', '-target', f'{architecture}-apple-macos13.0', '-module-cache-path', str(build / 'module-cache'), '-framework', 'AppKit']
subprocess.run([*compile_options, '-parse-as-library', str(root / 'desktop/macos/Launcher.swift'), '-o', str(macos / 'OrbitaMD')], check=True)
subprocess.run([*compile_options, str(root / 'desktop/macos/Icon.swift'), '-o', str(build / 'make-icon')], check=True)
iconset = build / 'OrbitaMD.iconset'
subprocess.run([str(build / 'make-icon'), str(iconset)], check=True)
subprocess.run(['iconutil', '-c', 'icns', str(iconset), '-o', str(resources / 'OrbitaMD.icns')], check=True)
package = json.loads((root / 'package.json').read_text())
info = {
    'CFBundleDevelopmentRegion': 'ru',
    'CFBundleDisplayName': 'OrbitaMD',
    'CFBundleExecutable': 'OrbitaMD',
    'CFBundleIconFile': 'OrbitaMD.icns',
    'CFBundleIdentifier': 'local.orbita-md.launcher',
    'CFBundleInfoDictionaryVersion': '6.0',
    'CFBundleName': 'OrbitaMD',
    'CFBundlePackageType': 'APPL',
    'CFBundleShortVersionString': package['version'],
    'CFBundleVersion': package['version'],
    'LSMinimumSystemVersion': '13.0',
    'NSAppleEventsUsageDescription': 'OrbitaMD выбирает уже открытую вкладку редактора, чтобы не создавать новую. Содержимое других страниц не читается.',
    'NSDocumentsFolderUsageDescription': 'OrbitaMD запускает локальный сервер и открывает выбранные папки с заметками.',
    'NSHighResolutionCapable': True,
    'NSHumanReadableCopyright': 'OrbitaMD — локальный редактор Markdown',
}
(staging / 'Contents/Info.plist').write_bytes(plistlib.dumps(info))
config = {'port': arguments.port}
if arguments.portable_zip:
    with ZipFile(arguments.portable_zip) as archive:
        if archive.read('current').decode().strip() != package['version']:
            parser.error('Portable runtime and app versions must match.')
        helper = macos / 'orbita-runtime'
        with archive.open('OrbitaMD') as source, helper.open('wb') as target:
            shutil.copyfileobj(source, target)
        helper.chmod(0o755)
        subprocess.run(['codesign', '--force', '--sign', '-', '--timestamp=none', str(helper)], check=True)
    shutil.copyfile(arguments.portable_zip, resources / 'runtime.zip')
    (resources / 'current').write_text(package['version'] + '\n')
else:
    config.update(projectRoot=str(root), nodePath=node)
(resources / 'launcher.json').write_text(json.dumps(config, indent=2) + '\n')
subprocess.run(['codesign', '--force', '--sign', '-', '--timestamp=none', str(staging)], check=True)
output.parent.mkdir(parents=True, exist_ok=True)
if output.exists():
    shutil.rmtree(output)
shutil.move(str(staging), str(output))
print(f'Готово: {output}')
if not arguments.portable_zip:
    print('Лаунчер использует эту папку проекта и установленный Node.js; их нужно оставить на месте.')
