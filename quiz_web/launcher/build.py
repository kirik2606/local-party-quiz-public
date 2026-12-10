"""Build the standalone Windows app with a Node runtime installed on this machine."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
EXE_NAME = 'Local Party Quiz.exe'


def resolve_node(explicit=None):
    candidate = explicit or os.environ.get('QUIZ_NODE') or shutil.which('node')
    if not candidate:
        candidate = None
    if not candidate:
        raise FileNotFoundError('Install Node.js 24 x64 or set QUIZ_NODE / --node')
    path = Path(candidate).resolve()
    if not path.is_file():
        raise FileNotFoundError('Install Node.js 24 x64 or set QUIZ_NODE / --node to node.exe')
    return path


def create_payload(root, node, destination):
    """Package only runtime assets; stable ordering/timestamps give a stable content tag."""
    entries = {'node.exe': node, 'server.mjs': root / 'server.mjs'}
    for folder in ('public', 'quizzes'):
        for path in (root / folder).rglob('*'):
            relative = path.relative_to(root)
            if path.is_file() and not any(part.startswith('.') or part == '__pycache__' for part in relative.parts):
                entries[relative.as_posix()] = path
    for name in ('tools/editor.mjs', 'tools/qr_svg.mjs', 'tools/vendor/qrcode-generator.cjs', 'tools/vendor/qrcode-generator.source.json'):
        entries[name] = root / name
    destination.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(destination, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for name, path in sorted(entries.items()):
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, path.read_bytes(), compresslevel=6)


def release_version(env):
    """Match the immutable GitHub release tag, not the content cache hash."""
    number, attempt = env.get('GITHUB_RUN_NUMBER', ''), env.get('GITHUB_RUN_ATTEMPT', '')
    if all(v.isascii() and v.isdigit() and 0 < int(v) <= 2147483647 and str(int(v)) == v for v in (number, attempt)):
        return f'build-{number}-{attempt}'
    return 'local'


def run_smoke(exe):
    result = subprocess.run([str(exe), '--port=8790', '--smoke'], timeout=90)
    log = Path(tempfile.gettempdir()) / 'LocalPartyQuiz-smoke.txt'
    if log.exists():
        print(log.read_text(encoding='utf-8-sig'), flush=True)
    if result.returncode:
        raise RuntimeError(f'EXE smoke failed: exit {result.returncode}')



def run_updater_integration(compiler, helper):
    """Use disposable real Windows processes and a separate folder, not user data."""
    with tempfile.TemporaryDirectory(prefix='quiz-update-test-') as tmp:
        folder = Path(tmp)
        stage = folder / '.quiz-update-0123456789abcdef0123456789abcdef'
        stage.mkdir()
        target, source = folder / 'portable quiz.exe', stage / 'new.exe'
        runner = stage / 'updater.exe'
        shutil.copyfile(helper, runner)
        fixture = folder / 'fixture.cs'
        fixture.write_text('''
using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
using System.Threading;
class Fixture {
 static void Main(string[] args) {
  string dir=Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
  #if OLD
  using(var p=Process.GetCurrentProcess())File.WriteAllText(Path.Combine(dir,"old.ready"),p.StartTime.ToUniversalTime().Ticks.ToString());
  while(!File.Exists(Path.Combine(dir,"exit.old")))Thread.Sleep(30);
  #else
  File.WriteAllText(Path.Combine(dir,"new.ready"),String.Join(" ",args));
  Thread.Sleep(4000);
  #endif
 }
}
''', encoding='utf-8')
        for exe, old in ((target, True), (source, False)):
            subprocess.run([str(compiler), '/nologo', '/target:winexe', '/platform:x64',
                            *(['/define:OLD'] if old else []), '/out:' + str(exe), str(fixture)], check=True)
        old_hash, new_hash = hashlib.sha256(target.read_bytes()).hexdigest(), hashlib.sha256(source.read_bytes()).hexdigest()
        parent = subprocess.Popen([str(target)])
        updating = None
        try:
            import time
            for _ in range(100):
                if (folder / 'old.ready').exists():
                    break
                time.sleep(.05)
            ticks = (folder / 'old.ready').read_text(encoding='utf-8-sig')
            updating = subprocess.Popen([str(runner), str(parent.pid), ticks, str(target), new_hash, '8799'])
            time.sleep(.2)
            assert hashlib.sha256(target.read_bytes()).hexdigest() == old_hash, 'EXE replaced before old process exited'
            (folder / 'exit.old').touch()
            parent.wait(timeout=10)
            assert updating.wait(timeout=20) == 0, 'Updater failed'
            assert hashlib.sha256(target.read_bytes()).hexdigest() == new_hash
            backups = list(folder.glob('portable quiz.exe.previous-*.exe'))
            assert len(backups) == 1 and hashlib.sha256(backups[0].read_bytes()).hexdigest() == old_hash
            assert (folder / 'new.ready').read_text(encoding='utf-8-sig') == '--port=8799'
            # The disposable replacement process exits on its own.
            time.sleep(2)
            print('PASS: updater waits for old process, replaces EXE, preserves backup and restarts same port', flush=True)
        finally:
            if parent.poll() is None:
                parent.kill()
                parent.wait()
            if updating is not None and updating.poll() is None:
                updating.kill()
                updating.wait()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', help='Path to Windows x64 node.exe (otherwise QUIZ_NODE or PATH)')
    parser.add_argument('--output-dir', type=Path, default=ROOT / 'release')
    args = parser.parse_args(argv)
    if os.name != 'nt':
        parser.error('The EXE must be built on Windows x64')
    node = resolve_node(args.node)
    node_info = json.loads(subprocess.check_output(
        [str(node), '-p', 'JSON.stringify({version:process.version,arch:process.arch,platform:process.platform})'], text=True))
    if node_info['platform'] != 'win32' or node_info['arch'] != 'x64' or int(node_info['version'][1:].split('.')[0]) < 22:
        parser.error('Node.js must be Windows x64, version 22 or later')
    compiler = Path(os.environ.get('QUIZ_CSC', str(Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')))
    if not compiler.is_file():
        parser.error('C# compiler missing: install .NET Framework 4.8 Developer Pack or set QUIZ_CSC')
    build_dir = ROOT / 'launcher/build'
    build_dir.mkdir(parents=True, exist_ok=True)
    output = args.output_dir.resolve()
    output.mkdir(parents=True, exist_ok=True)
    license_path = Path(os.environ.get('QUIZ_NODE_LICENSE', str(node.parent / 'LICENSE')))
    if not license_path.is_file():
        parser.error('Node runtime LICENSE required; set QUIZ_NODE_LICENSE to the exact version license')
    shutil.copyfile(license_path, output / 'NODE-LICENSE.txt')
    for notice in ('LICENSE', 'THIRD_PARTY_NOTICES.md'):
        shutil.copyfile(ROOT.parent / notice, output / notice)
    payload = build_dir / 'payload.zip'
    create_payload(ROOT, node, payload)
    payload_hash = hashlib.sha256(payload.read_bytes()).hexdigest()
    source = build_dir / 'QuizApp.cs'
    source.write_text((ROOT / 'launcher/QuizApp.cs').read_text(encoding='utf-8-sig').replace('BUILD_TAG', payload_hash[:12]).replace('RELEASE_VERSION_TAG', release_version(os.environ)), encoding='utf-8')
    helper = build_dir / 'updater.exe'
    subprocess.run([str(compiler), '/nologo', '/target:winexe', '/platform:x64', '/codepage:65001',
                    '/reference:System.Windows.Forms.dll', '/out:' + str(helper), str(ROOT / 'launcher/Updater.cs')], check=True)
    subprocess.run([str(helper), '--selftest'], check=True, timeout=30)
    run_updater_integration(compiler, helper)
    exe = output / EXE_NAME
    references = ('System.Management', 'System.IO.Compression', 'System.Windows.Forms', 'System.Drawing', 'System.IO.Compression.FileSystem', 'System.Web.Extensions')
    subprocess.run([str(compiler), '/nologo', '/target:winexe', '/platform:x64', '/codepage:65001',
                    *['/reference:' + name + '.dll' for name in references],
                    '/resource:' + str(payload) + ',payload.zip', '/resource:' + str(helper) + ',updater.exe', '/out:' + str(exe), str(source)], check=True)
    run_smoke(exe)
    digest = hashlib.sha256(exe.read_bytes()).hexdigest()
    (output / 'SHA256SUMS.txt').write_text(f'{digest}  {EXE_NAME}\n', encoding='utf-8')
    revision = os.environ.get('GITHUB_SHA')
    if not revision:
        result = subprocess.run(['git', '-C', str(ROOT), 'rev-parse', 'HEAD'], capture_output=True, text=True)
        revision = result.stdout.strip() if result.returncode == 0 else 'uncommitted'
    (output / 'build-info.json').write_text(json.dumps({
        'commit': revision, 'releaseVersion': release_version(os.environ), 'node': node_info, 'payloadSha256': payload_hash,
        'exeSha256': digest, 'exeBytes': exe.stat().st_size,
        'runUrl': f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}" if os.environ.get('GITHUB_RUN_ID') else None,
    }, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'{exe}: {exe.stat().st_size / 1024 / 1024:.1f} MiB; SHA256 {digest}', flush=True)


if __name__ == '__main__':
    main()
