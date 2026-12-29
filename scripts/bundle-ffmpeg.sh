#!/bin/bash
set -euo pipefail
app=${1:?app path required}
python3 - "$app" <<'PY'
import pathlib, subprocess, shutil, sys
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

for name in ['ffmpeg','ffprobe']:
    install(Path('/opt/homebrew/bin') / name, contents / 'MacOS' / name)
for dest in sources:
    if '/opt/homebrew' in output('otool','-L',dest):
        raise RuntimeError(f'Homebrew dependency in {dest}')
    run('codesign','--force','--sign','-',dest)
print(f'Checked {len(sources)} Mach-O files, Homebrew references = 0')
ff = contents / 'MacOS/ffmpeg'
notice = resources / 'THIRD-PARTY-FFMPEG.txt'
with notice.open('w') as f:
    f.write('FFmpeg and FFprobe, copyright the FFmpeg developers.\n')
    f.write(output(ff,'-version'))
    f.write(output(ff,'-L'))
    f.write('Bundled libraries (upstream Homebrew paths)\n')
    for dest, source in sources.items():
        f.write(f'{dest.name} {source}\n')
    f.write('Before redistribution provide corresponding source including build scripts for GPL components (including x264 where enabled), and satisfy each dependency license. https://ffmpeg.org/legal.html\n')
PY
