"""Download the pinned, MIT-licensed source. Never fetch main at runtime.

Each file must match the SHA256 recorded in public/motion/source.json; a
mismatch stops the script and removes the downloaded file.
"""
import urllib.request, pathlib, json, hashlib, sys
ROOT=pathlib.Path(__file__).resolve().parents[1]
DEST=ROOT/'tools/desk-break'
PINNED=json.loads((ROOT/'public/motion/source.json').read_text())
COMMIT='8d475aa476b2c0e9ec6d09d8558faf17161e19ef'
assert PINNED['commit']==COMMIT, 'public/motion/source.json is pinned to another commit'
FILES=['README.md','LICENSE','library/exercises.json','library/exercises.glb']
DEST.mkdir(parents=True,exist_ok=True)
for name in FILES:
    path=DEST/pathlib.Path(name).name
    if not path.exists():
        with urllib.request.urlopen('https://raw.githubusercontent.com/shlomorsh/desk-break/'+COMMIT+'/'+name,timeout=120) as response:
            path.write_bytes(response.read())
    digest=hashlib.sha256(path.read_bytes()).hexdigest()
    if digest!=PINNED['files'][name]:
        path.unlink()
        sys.exit(f'{name}: SHA256 {digest} does not match the pinned {PINNED["files"][name]}; file removed')
    print(name,path.stat().st_size,digest,flush=True)
(DEST/'source.json').write_text(json.dumps({'repository':'https://github.com/shlomorsh/desk-break','commit':COMMIT,'files':{f:hashlib.sha256((DEST/pathlib.Path(f).name).read_bytes()).hexdigest() for f in FILES}},indent=2))
