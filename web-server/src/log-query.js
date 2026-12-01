import path from 'node:path';
import { open, readdir, stat } from 'node:fs/promises';
import { categories, logFilename } from './logger.js';

const levels = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'];
const chunkSize = 64 * 1024;

function badQuery() {
  const error = new Error('Invalid log query');
  error.status = 400;
  return error;
}

function parseQuery(query) {
  for (const [key, value] of Object.entries(query)) {
    if (!['date', 'category', 'level', 'keyword', 'cursor'].includes(key) || typeof value !== 'string') {
      throw badQuery();
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(query.date)
    || !Number.isFinite(Date.parse(`${query.date}T00:00:00Z`))
    || new Date(`${query.date}T00:00:00Z`).toISOString().slice(0, 10) !== query.date
    || !categories.includes(query.category)
    || (query.level !== undefined && !levels.includes(query.level))
    || (query.keyword !== undefined && query.keyword.length > 200)) {
    throw badQuery();
  }
  let cursor;
  if (query.cursor !== undefined) {
    try {
      if (query.cursor.length > 1024) {
        throw badQuery();
      }
      cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8'));
      if (cursor.date !== query.date || cursor.category !== query.category || cursor.level !== query.level
        || cursor.keyword !== query.keyword || !logFilename.test(cursor.file)
        || !cursor.file.startsWith(`${query.category}.${query.date}`)
        || typeof cursor.identity !== 'string' || cursor.identity.length > 100
        || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0) {
        throw badQuery();
      }
    } catch {
      throw badQuery();
    }
  }
  return { ...query, cursor };
}

// 从文件尾部按块读取；游标记录字节位置，新增日志不会导致后续翻页重复。
export async function* reverseLines(filename, end, identity) {
  const handle = await open(filename, 'r');
  try {
    const info = await handle.stat();
    if (identity !== undefined && `${info.dev}:${info.ino}` !== identity) {
      const error = new Error('Log file rotated; refresh the query');
      error.status = 409;
      throw error;
    }
    let position = info.size;
    if (end !== undefined) {
      position = Math.min(end, info.size);
    }
    let pending = Buffer.alloc(0);
    while (position > 0) {
      const size = Math.min(position, chunkSize);
      position -= size;
      const buffer = Buffer.alloc(size);
      const { bytesRead } = await handle.read(buffer, 0, size, position);
      pending = Buffer.concat([buffer.subarray(0, bytesRead), pending]);
      let index = pending.lastIndexOf(10);
      while (index >= 0) {
        const start = position + index + 1;
        const line = pending.subarray(index + 1).toString('utf8');
        if (line.length) {
          yield { line, offset: start };
        }
        pending = pending.subarray(0, index);
        index = pending.lastIndexOf(10);
      }
      // 单条记录过大或文件损坏时停止，防止无界内存增长。
      if (pending.length > 1024 * 1024) {
        throw new Error('Log record exceeds 1 MiB');
      }
    }
    if (pending.length) {
      yield { line: pending.toString('utf8'), offset: 0 };
    }
  } finally {
    await handle.close();
  }
}

export async function queryLogs(directory, rawQuery) {
  const query = parseQuery(rawQuery);
  const prefix = `${query.category}.${query.date}`;
  const files = (await readdir(directory)).filter((name) => logFilename.test(name) && name.startsWith(prefix));
  // 当前文件最新，滚动序号越小越新；不依赖相同精度的文件修改时间。
  files.sort((a, b) => {
    const sequence = (name) => {
      const suffix = name.slice(prefix.length);
      if (suffix === '.log') {
        return 0;
      }
      return Number(suffix.split('.')[1]);
    };
    return sequence(a) - sequence(b);
  });
  const identities = new Map();
  for (const file of files) {
    try {
      const info = await stat(path.join(directory, file));
      identities.set(file, `${info.dev}:${info.ino}`);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
  }
  if (query.cursor) {
    // 滚动会改名，通过文件身份定位原文件，避免翻页重复或跳过记录。
    query.cursor.file = files.find((file) => identities.get(file) === query.cursor.identity);
  }
  if (query.cursor && !query.cursor.file) {
    const error = new Error('Log cursor expired; refresh the query');
    error.status = 409;
    throw error;
  }
  const items = [];
  let started = !query.cursor;
  let scanned = 0;
  for (const file of files) {
    if (!identities.has(file)) {
      continue;
    }
    if (!started && file !== query.cursor.file) {
      continue;
    }
    started = true;
    let end;
    if (query.cursor && file === query.cursor.file) {
      end = query.cursor.offset;
    }
    for await (const { line, offset } of reverseLines(path.join(directory, file), end, identities.get(file))) {
      scanned += Buffer.byteLength(line);
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        record = null;
      }
      if (record && (!query.level || record.level === query.level) && (!query.keyword || line.includes(query.keyword))) {
        items.push(record);
      }
      // 限制单次扫描量；无匹配记录时也可通过游标继续搜索。
      if (items.length === 100 || scanned >= 8 * 1024 * 1024) {
        const cursor = Buffer.from(JSON.stringify({
          date: query.date, category: query.category, level: query.level,
          keyword: query.keyword, file, offset, identity: identities.get(file)
        })).toString('base64url');
        return { items, nextCursor: cursor };
      }
    }
  }
  return { items, nextCursor: null };
}
