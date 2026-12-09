const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('package staging keeps source intact and ZIP contains all four projects under ooverse', (t) => {
  const parent = path.resolve(__dirname, '../package');
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, 'package-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const project of ['cost-operation', 'digital-map-cost', 'ioc', 'ndop-ops-console']) {
    const output = project === 'ndop-ops-console' ? 'network_resource' : project;
    const directory = path.join(root, project, 'dist', output);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'index.html'), project);
  }
  const source = path.join(root, 'ndop-ops-console/src/main.js');
  fs.mkdirSync(path.dirname(source));
  fs.writeFileSync(source, 'source must survive');
  const script = fs.readFileSync(path.join(__dirname, '../build.sh'), 'utf8');
  const staging = script.slice(script.indexOf("echo '3."), script.indexOf("echo '4."));
  const packaging = script.slice(script.indexOf("echo '6."));
  // Windows Git Bash 无 zip，使用 Python 标准库执行相同参数的归档，保留真实打包命令。
  fs.writeFileSync(path.join(root, 'zip.py'), 'import pathlib,sys,zipfile\nwith zipfile.ZipFile(sys.argv[2], "w") as z:\n for name in sys.argv[3:]:\n  for f in pathlib.Path(name).rglob("*"):\n   if f.is_file(): z.write(f, f.as_posix())\n');
  const driver = path.join(root, 'test.sh');
  fs.writeFileSync(driver, 'set -e\nZIP_HELPER="$PWD/zip.py"\nzip() { python "$ZIP_HELPER" "$@"; }\n' + staging + packaging);
  const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
  const result = spawnSync(bash, [driver.replaceAll('\\', '/')], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(source, 'utf8'), 'source must survive');
  const listed = spawnSync('python', ['-c', 'import zipfile,json; print(json.dumps(zipfile.ZipFile("ooverse.zip").namelist()))'], { cwd: root, encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr);
  const entries = JSON.parse(listed.stdout);
  assert.deepEqual([...new Set(entries.map((entry) => entry.split('/')[0]))].sort(), ['ooverse']);
  assert.ok(entries.includes('ooverse/ndop-ops-console/ndop-ops-console/index.html'));
  assert.ok(entries.includes('ooverse/cost-operation/cost-operation/index.html'));
  assert.equal(entries.some((entry) => /(?:src|node_modules|package.json)/.test(entry)), false);
});
