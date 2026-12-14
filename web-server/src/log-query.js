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

function validateQueryKeys(query) {
  for (const [key, value] of Object.entries(query)) {
    if (!['date', 'category', 'level', 'keyword', 'cursor'].includes(key) || typeof value !== 'string') {
      throw badQuery();
    }
  }
}

function validateDate(date) {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(`${date}T00:00:00Z`))
    && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
  if (!valid) {
    throw badQuery();
  }
}

function validateQueryOptions(query) {
  if (!categories.includes(query.category)) {
    throw badQuery();
  }
  if (query.level !== undefined && !levels.includes(query.level)) {
    throw badQuery();
  }
  if (query.keyword !== undefined && query.keyword.length > 200) {
    throw badQuery();
  }
}

function parseCursor(rawCursor) {
  if (rawCursor === undefined) {
    return undefined;
  }
  if (rawCursor.length > 1024) {
    throw badQuery();
  }
  try {
    return JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'));
  } catch {
    throw badQuery();
  }
}

function validateCursor(cursor, query) {
  if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) {
    throw badQuery();
  }
  const matchesQuery = cursor.date === query.date
    && cursor.category === query.category
    && cursor.level === query.level
    && cursor.keyword === query.keyword;
  const validFile = typeof cursor.file === 'string'
    && logFilename.test(cursor.file)
    && cursor.file.startsWith(`${query.category}.${query.date}`);
  const validIdentity = typeof cursor.identity === 'string' && cursor.identity.length <= 100;
  const validOffset = Number.isSafeInteger(cursor.offset) && cursor.offset >= 0;
  if (!matchesQuery || !validFile || !validIdentity || !validOffset) {
    throw badQuery();
  }
}

function parseQuery(query) {
  validateQueryKeys(query);
  validateDate(query.date);
  validateQueryOptions(query);
  const cursor = parseCursor(query.cursor);
  if (query.cursor !== undefined) {
    validateCursor(cursor, query);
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

function sequenceForFile(name, prefix) {
  const suffix = name.slice(prefix.length);
  if (suffix === '.log') {
    return 0;
  }
  return Number(suffix.split('.')[1]);
}

async function findLogFiles(directory, prefix) {
  const names = (await readdir(directory)).filter((name) => logFilename.test(name) && name.startsWith(prefix));
  // 当前文件最新，滚动序号越小越新；不依赖相同精度的文件修改时间。
  names.sort((a, b) => sequenceForFile(a, prefix) - sequenceForFile(b, prefix));
  return names;
}

async function identifyFiles(directory, files) {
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
  return identities;
}

function resolveCursorFile(query, files, identities) {
  if (!query.cursor) {
    return;
  }
  // 滚动会改名，通过文件身份定位原文件，避免翻页重复或跳过记录。
  query.cursor.file = files.find((file) => identities.get(file) === query.cursor.identity);
  if (!query.cursor.file) {
    const error = new Error('Log cursor expired; refresh the query');
    error.status = 409;
    throw error;
  }
}

function makeCursor(query, file, offset, identity) {
  return Buffer.from(JSON.stringify({
    date: query.date,
    category: query.category,
    level: query.level,
    keyword: query.keyword,
    file,
    offset,
    identity
  })).toString('base64url');
}

async function collectFilePage(directory, file, end, identity, query, page) {
  for await (const { line, offset } of reverseLines(path.join(directory, file), end, identity)) {
    page.scanned += Buffer.byteLength(line);
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      record = null;
    }
    if (record && (!query.level || record.level === query.level) && (!query.keyword || line.includes(query.keyword))) {
      page.items.push(record);
    }
    // 限制单次扫描量；无匹配记录时也可通过游标继续搜索。
    if (page.items.length === 100 || page.scanned >= 8 * 1024 * 1024) {
      return makeCursor(query, file, offset, identity);
    }
  }
  return null;
}

export async function queryLogs(directory, rawQuery) {
  const query = parseQuery(rawQuery);
  const prefix = `${query.category}.${query.date}`;
  const files = await findLogFiles(directory, prefix);
  const identities = await identifyFiles(directory, files);
  resolveCursorFile(query, files, identities);
  const page = { items: [], scanned: 0 };
  let started = !query.cursor;
  for (const file of files) {
    if (!identities.has(file)) {
      continue;
    }
    if (!started && file !== query.cursor.file) {
      continue;
    }
    started = true;
    const end = query.cursor && file === query.cursor.file ? query.cursor.offset : undefined;
    const nextCursor = await collectFilePage(directory, file, end, identities.get(file), query, page);
    if (nextCursor) {
      return { items: page.items, nextCursor };
    }
  }
  return { items: page.items, nextCursor: null };
}
