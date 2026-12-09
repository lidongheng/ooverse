const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// 分片与 build.sh 同级，按 part000～part033 的编号顺序合并。
const source = __dirname;
const name = 'node-v22.23.5-linux-x64.tar.xz';
const output = path.join(__dirname, 'node-runtime');
fs.mkdirSync(output, { recursive: true });
const target = path.join(output, name);
fs.writeFileSync(target, '');
const archiveHash = crypto.createHash('sha256');

// 每次只读取一片；缺片或空分片立即报错，不生成替代数据。
for (let index = 0; index < 34; index += 1) {
  const filename = `${name}.part${String(index).padStart(3, '0')}`;
  const bytes = fs.readFileSync(path.join(source, filename));
  if (bytes.length === 0) {
    throw new Error(`Node 分片为空：${filename}`);
  }
  fs.appendFileSync(target, bytes);
  archiveHash.update(bytes);
}
// 记录合并包的哈希，供宿主机安装时检查传输前后是否一致。
fs.writeFileSync(`${target}.sha256`, `${archiveHash.digest('hex')}  ${name}\n`);
console.log(`Node 安装包已按顺序合并 34 片：${name}`);
