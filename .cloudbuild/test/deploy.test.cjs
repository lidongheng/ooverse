const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const deploy = fs.readFileSync(path.join(__dirname, '../deploy.sh'), 'utf8');

function write(root, name, content) {
  const filename = path.join(root, name);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, content);
  return filename.replaceAll('\\', '/');
}

for (const environment of ['html/esee-page', 'htmlC/esee-pageC']) {
  for (const valid of [true, false]) {
    test(`${environment}: ${valid ? 'replace both directories and remove old assets' : 'missing entry preserves old service and files'}`, (t) => {
      const testRoot = path.resolve(__dirname, '../package');
      fs.mkdirSync(testRoot, { recursive: true });
      const temp = fs.mkdtempSync(path.join(testRoot, 'deploy-test-'));
      t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
      const root = path.join(temp, environment);
      const packageRoot = path.join(temp, 'package');
      const service = '#!/bin/sh\nprintf "%s\\n" "$1" >> "$2/events"\nif [ "$1" = start ]; then\n  test -f "$2/ooverse/new.txt" && test -f "$2/network_resource/index.html"\nfi\n';
      write(root, 'ooverse/old.txt', 'old app');
      write(root, 'network_resource/old.js', 'old resource');
      write(root, 'logs/keep.txt', 'logs');
      write(root, 'supervisor/service.sh', service);
      write(packageRoot, 'ooverse/new.txt', 'new app');
      write(packageRoot, 'ooverse/service.sh', service);
      write(packageRoot, 'ooverse/ndop-ops-console/ndop-ops-console/static/app.js', 'new resource');
      if (valid) {
        write(packageRoot, 'ooverse/ndop-ops-console/ndop-ops-console/index.html', '<html>new</html>');
      }
      const zip = path.join(temp, 'release.zip');
      const archive = spawnSync('python', ['-c', 'import pathlib,sys,zipfile\np=pathlib.Path(sys.argv[1])\nwith zipfile.ZipFile(sys.argv[2], "w") as z:\n for f in p.rglob("*"):\n  if f.is_file(): z.write(f,f.relative_to(p).as_posix())', packageRoot, zip], { encoding: 'utf8' });
      assert.equal(archive.status, 0, archive.stderr);
      // 仅移除入口调用以复用真实发布函数；系统账户和固定 Linux Node 路径另行上线验收。
      const functions = write(temp, 'functions.sh', deploy.replace(/^main "\$@"\s*$/m, ''));
      const node = write(temp, 'node-check', '#!/bin/sh\nexit 0\n');
      fs.chmodSync(node, 0o755);
      const result = spawnSync(bash, ['-c', 'set -e; . "$1"; ROOT="$2"; ZIP="$3"; NODE="$4"; unpack_package; stop_old_service; replace_package; start_new_service', 'test', functions, root.replaceAll('\\', '/'), zip.replaceAll('\\', '/'), node], { encoding: 'utf8' });
      assert.equal(result.status, valid ? 0 : 1, result.stdout + result.stderr);
      assert.equal(fs.readFileSync(path.join(root, 'logs/keep.txt'), 'utf8'), 'logs');
      if (valid) {
        assert.equal(fs.readFileSync(path.join(root, 'events'), 'utf8'), 'stop\nstart\n');
        assert.equal(fs.existsSync(path.join(root, 'ooverse/old.txt')), false);
        assert.equal(fs.existsSync(path.join(root, 'network_resource/old.js')), false);
        assert.equal(fs.existsSync(path.join(root, 'network_resource/static/app.js')), true);
        assert.equal(fs.existsSync(path.join(root, '.incoming')), false);
        assert.equal(fs.existsSync(path.join(root, 'ooverse/ndop-ops-console')), false);
      } else {
        assert.match(result.stdout, /发布包必须包含/);
        assert.equal(fs.existsSync(path.join(root, 'events')), false);
        assert.equal(fs.readFileSync(path.join(root, 'ooverse/old.txt'), 'utf8'), 'old app');
        assert.equal(fs.readFileSync(path.join(root, 'network_resource/old.js'), 'utf8'), 'old resource');
      }
    });
  }
}
