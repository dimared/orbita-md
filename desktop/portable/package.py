"""Build a portable release from a production-only, hoisted pnpm install and dist/."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[2]
out = root / 'release-out'
out.mkdir(exist_ok=True)
node = Path(shutil.which('node')).resolve()
def node_value(expr):
    return subprocess.check_output([str(node), '-p', expr], text=True).strip()
platform = node_value('process.platform')
arch = node_value('process.arch')
version = json.loads((root/'package.json').read_text())['version']
if os.environ.get('GITHUB_REF_TYPE') == 'tag' and os.environ['GITHUB_REF_NAME'] != f'v{version}':
    raise ValueError('Git tag must match package.json')
exe = 'OrbitaMD.exe' if platform == 'win32' else 'OrbitaMD'
with tempfile.TemporaryDirectory() as temp:
    stage = Path(temp)
    app = stage/'versions'/version
    app.mkdir(parents=True)
    subprocess.run(['go','build','-trimpath','-buildvcs=false','-ldflags=-s -w','-o', str(stage/exe),'./desktop/portable/main.go'],cwd=root,check=True)
    (stage/'current').write_text(version+'\n')
    for name in ['dist','server','example-vault']:
        shutil.copytree(root/name, app/name)
    for name in ['LICENSE','package.json']:
        shutil.copyfile(root/name,app/name)
    modules = root/'node_modules'
    if (modules/'express').is_symlink() or (modules/'vite').exists():
        raise RuntimeError('Packaging requires a production-only hoisted install')
    shutil.copytree(modules,app/'node_modules',ignore=shutil.ignore_patterns('.bin','.pnpm','.pnpm-*','.modules.yaml','.package-lock.json','*.tsbuildinfo'))
    shutil.copy2(node, app/('node.exe' if platform=='win32' else 'node'))
    license_path = next((p for p in [node.parent/'LICENSE',node.parent.parent/'LICENSE'] if p.is_file()), None)
    if license_path:
        shutil.copyfile(license_path,app/'NODE-LICENSE')
    else:
        import urllib.request
        v = node_value('process.version')
        urllib.request.urlretrieve(f'https://raw.githubusercontent.com/nodejs/node/{v}/LICENSE',app/'NODE-LICENSE')
    go_root = subprocess.check_output(['go','env','GOROOT'],text=True).strip()
    shutil.copyfile(Path(go_root)/'LICENSE',stage/'GO-LICENSE')
    files = {p.relative_to(app).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in app.rglob('*') if p.is_file()}
    (app/'installed.json').write_text(json.dumps(files))
    asset = out/f'orbita-md-{version}-{platform}-{arch}.zip'
    with ZipFile(asset,'w',ZIP_DEFLATED,compresslevel=6) as archive:
        for p in sorted(stage.rglob('*')):
            if p.is_file():
                archive.write(p,p.relative_to(stage))
    print(asset.name,hashlib.sha256(asset.read_bytes()).hexdigest())
    if platform == 'darwin':
        bundle = stage/'OrbitaMD.app'
        subprocess.run([sys.executable, str(root/'desktop/macos/build-app.py'),
                        '--portable-zip', str(asset), '--output', str(bundle)], check=True)
        subprocess.run(['codesign', '--verify', '--deep', '--strict', str(bundle)], check=True)
        app_zip = out/f'orbita-md-{version}-macos-{arch}-app.zip'
        subprocess.run(['ditto', '-c', '-k', '--norsrc', '--keepParent', str(bundle), str(app_zip)], check=True)
