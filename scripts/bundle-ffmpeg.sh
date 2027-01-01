#!/bin/bash
set -euo pipefail
app=${1:?app path required}
python3 - "$app" <<'PY'
import hashlib, pathlib, re, shlex, subprocess, shutil, sys
Path = pathlib.Path
contents = Path(sys.argv[1]).resolve() / 'Contents'
frameworks = contents / 'Frameworks'
resources = contents / 'Resources'
for folder in (frameworks, resources):
    folder.mkdir(exist_ok=True)

def run(*args):
    subprocess.run(args, check=True)

def output(*args):
    return subprocess.check_output(args, text=True)

def dependencies(path):
    lines = output('otool', '-L', path).splitlines()[1:]
    if path.suffix == '.dylib':
        lines = lines[1:]  # LC_ID_DYLIB
    return [line.strip().split(' (compatibility version')[0] for line in lines]

prefix = '@executable_path/../Frameworks/'
sources = {}
def install(source, dest):
    source = source.resolve(strict=True)
    if dest in sources:
        if sources[dest] != source:
            raise RuntimeError(f'duplicate install name {dest}')
        return
    sources[dest] = source
    shutil.copyfile(source, dest)
    dest.chmod(0o755)
    args = ['install_name_tool']
    if dest.suffix == '.dylib':
        args.extend(['-id', prefix + dest.name])
    for dep in dependencies(source):
        if dep.startswith(('/usr/lib/', '/System/Library/')):
            continue
        path = Path(dep.replace('@loader_path/', str(source.parent) + '/'))
        if not path.is_absolute():
            raise RuntimeError(f'unresolved dependency {dep} in {source}')
        install(path, frameworks / path.name)
        args.extend(['-change', dep, prefix + path.name])
    if len(args)>1:
        run(*args, dest)

tools = {name: (Path('/opt/homebrew/bin') / name).resolve(strict=True)
         for name in ('ffmpeg', 'ffprobe')}
root = tools['ffmpeg'].parent.parent
if tools['ffprobe'].parent.parent != root:
    raise RuntimeError('FFmpeg tools must come from the same installation')
texts = ['LICENSE.md', 'COPYING.GPLv2', 'COPYING.GPLv3',
         'COPYING.LGPLv2.1', 'COPYING.LGPLv3']
for name in texts:
    if not (root / name).is_file() or not (root / name).stat().st_size:
        raise RuntimeError(f'missing FFmpeg license material: {name}')

def inspect_tool(path):
    version = output(path, '-hide_banner', '-version').splitlines()
    config = next(line for line in version if line.startswith('configuration:'))
    options = shlex.split(config.partition(':')[2])
    info = output(path, '-hide_banner', '-L')
    if '--enable-nonfree' in options or 'nonfree' in info.lower():
        raise RuntimeError('refusing nonfree FFmpeg build')
    if 'General Public License' not in info:
        raise RuntimeError('unrecognized FFmpeg license output')
    # Omit local prefixes and compiler flags from the packaged configuration.
    flags = sorted(x for x in options if re.fullmatch(r'--(?:enable|disable)-[a-zA-Z0-9_-]+', x))
    return version[0], ' '.join(flags), info

for name, source in tools.items():
    inspect_tool(source)
    install(source, contents / 'MacOS' / name)
for dest in sources:
    if '/opt/homebrew' in output('otool','-L',dest):
        raise RuntimeError(f'Homebrew dependency in {dest}')
    run('codesign','--force','--sign','-',dest)
if set(frameworks.glob('*.dylib')) != {p for p in sources if p.parent == frameworks}:
    raise RuntimeError('unexpected libraries, build into a fresh app directory')

licenses = resources / 'Licenses' / 'FFmpeg'
licenses.mkdir(parents=True, exist_ok=True)
for name in texts:
    shutil.copyfile(root / name, licenses / name)
notice = resources / 'THIRD-PARTY-FFMPEG.txt'
with notice.open('w', encoding='utf-8') as f:
    print('Local build only. Corresponding source has not been supplied by this script.', file=f)
    print('See THIRD-PARTY-NOTICES.md and Licenses/FFmpeg. https://ffmpeg.org/legal.html', file=f)
    for name in tools:
        print(*inspect_tool(contents / 'MacOS' / name), sep='\n', file=f)
    print('Bundled media tools and libraries (SHA-256 after relinking and ad hoc signing)', file=f)
    for dest in sorted(sources):
        print(hashlib.sha256(dest.read_bytes()).hexdigest(), dest.relative_to(contents), file=f)
print(f'Checked {len(sources)} Mach-O files, Homebrew references = 0')
PY
