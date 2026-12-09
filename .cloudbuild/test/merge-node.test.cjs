const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const archive = 'node-v22.23.5-linux-x64.tar.xz';

for (const scenario of ['complete', 'missing', 'empty']) {
  test(`merge script-directory part000 through part033: ${scenario}`, (t) => {
    const parent = path.resolve(__dirname, '../package');
    fs.mkdirSync(parent, { recursive: true });
    const root = fs.mkdtempSync(path.join(parent, 'merge-test-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const script = path.join(root, 'merge-node.cjs');
    fs.copyFileSync(path.join(__dirname, '../merge-node.cjs'), script);
    const parts = [];
    // 倒序写入文件，验证合并由编号决定，而不是目录枚举顺序。
    for (let index = 33; index >= 0; index -= 1) {
      const bytes = Buffer.from(`part-${index}\n`);
      parts[index] = bytes;
      const filename = path.join(root, `${archive}.part${String(index).padStart(3, '0')}`);
      if (scenario === 'missing' && index === 5) {
        continue;
      }
      if (scenario === 'empty' && index === 33) {
        fs.writeFileSync(filename, '');
      } else {
        fs.writeFileSync(filename, bytes);
      }
    }
    // 调用工作目录与分片目录不同，仍应从脚本同目录读取。
    const result = spawnSync(process.execPath, [script], { cwd: __dirname, encoding: 'utf8' });
    const target = path.join(root, 'node-runtime', archive);
    if (scenario === 'complete') {
      assert.equal(result.status, 0, result.stderr);
      const expected = Buffer.concat(parts);
      assert.deepEqual(fs.readFileSync(target), expected);
      const hash = crypto.createHash('sha256').update(expected).digest('hex');
      assert.equal(fs.readFileSync(`${target}.sha256`, 'utf8'), `${hash}  ${archive}\n`);
      assert.match(result.stdout, /34 片/);
    } else {
      assert.equal(result.status, 1);
      assert.match(result.stderr, scenario === 'missing' ? /part005/ : /分片为空.*part033/);
      assert.equal(fs.existsSync(`${target}.sha256`), false);
    }
  });
}
