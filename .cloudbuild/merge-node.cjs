const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// 校验逻辑使用熟悉的 JavaScript，build.sh 只负责调用。
const source = path.join(__dirname, 'offline-node');
const name = 'node-v22.23.5-linux-x64.tar.xz';
const manifest = JSON.parse(fs.readFileSync(path.join(source, `${name}.manifest.json`), 'utf8'));
const output = path.join(__dirname, 'node-runtime');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

if (manifest.archiveName !== name || manifest.parts.length !== manifest.totalParts) {
  throw new Error('Node 分片清单不正确');
}
fs.mkdirSync(output, { recursive: true });
const target = path.join(output, name);
fs.writeFileSync(target, '');
const archiveHash = crypto.createHash('sha256');
let size = 0;

// 每次只读取一个 900 KiB 分片；缺片或哈希不符会停止构建。
for (const [index, part] of manifest.parts.entries()) {
  const filename = `${name}.part${String(index + 1).padStart(6, '0')}`;
  const bytes = fs.readFileSync(path.join(source, filename));
  if (part.name !== filename || bytes.length !== part.size || hash(bytes) !== part.sha256) {
    throw new Error(`Node 分片校验失败：${filename}`);
  }
  fs.appendFileSync(target, bytes);
  archiveHash.update(bytes);
  size += bytes.length;
}
if (size !== manifest.totalBytes || archiveHash.digest('hex') !== manifest.sha256) {
  throw new Error('合并后的 Node 安装包校验失败');
}
fs.writeFileSync(`${target}.sha256`, `${manifest.sha256}  ${name}\n`);
console.log(`Node 安装包已合并并校验：${name}`);
