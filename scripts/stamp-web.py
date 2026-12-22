"""Stamp the staged viewer and its discovery endpoint from the same inputs."""
import hashlib
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def identity(version):
    if not re.fullmatch(r'(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}', version):
        raise SystemExit(f'Expected a stable semantic version, got {version!r}')
    digest = hashlib.sha256(version.encode())
    for path in sorted((ROOT / 'web').iterdir()):
        if path.is_file():
            digest.update(path.name.encode())
            digest.update(hashlib.sha256(path.read_bytes()).digest())
    return dict(channel='custom-ui', version=version, build=digest.hexdigest()[:16])


def stamp(directory, info):
    if directory.resolve() == (ROOT / 'web').resolve():
        raise SystemExit('Stamp a staged copy, never the source tree')
    payload = json.dumps(info, separators=(',', ':'))
    key = info['build']
    index = directory / 'index.html'
    html = index.read_text(encoding='utf-8')
    html = html.replace('<head>', f'<head>\n    <meta name="tailremote-build" content="{key}" />')
    # CI bundles link to their corresponding source, including test builds.
    # Never copy a remote URL or credentials from a developer's git config.
    repo = os.environ.get('GITHUB_REPOSITORY', '')
    sha = os.environ.get('TRT_SOURCE_SHA', os.environ.get('GITHUB_SHA', ''))
    if re.fullmatch(r'[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+', repo) and re.fullmatch(r'[0-9a-f]{40}', sha):
        html = html.replace('https://github.com/sillyjade83/tailremote-touch/tree/main',
                            f'https://github.com/{repo}/tree/{sha}')
    # Version module imports as well as the entry point for unbundled builds.
    html = re.sub(r'"/([\w.-]+\.(?:js|css))"', rf'"/\1?build={key}"', html)
    for module in directory.glob('*.js'):
        source = module.read_text(encoding='utf-8')
        stamped = re.sub(r"""(from ['"]\./[\w.-]+\.js)(?=['"])""", rf'\1?build={key}', source)
        if repo == 'sillyjade83/tailremote':
            stamped = stamped.replace('https://github.com/sillyjade83/tailremote-touch/blob/main/',
                                      f'https://github.com/{repo}/blob/main/')
        if source != stamped:
            module.write_text(stamped, encoding='utf-8')
    index.write_text(html, encoding='utf-8')
    # A cached importScripts dependency could otherwise resurrect an old worker.
    (directory / 'service-worker.js').write_bytes((directory / 'sw.js').read_bytes())
    (directory / 'build.js').write_text(f'export const running = {payload};\n', encoding='utf-8')
    (directory / 'version.json').write_text(payload + '\n', encoding='utf-8')


if __name__ == '__main__':
    info = identity(sys.argv[2])
    if sys.argv[1] == '--hash':
        print(info['build'])
    else:
        stamp(Path(sys.argv[1]), info)
