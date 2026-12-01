import { afterEach, expect, jest, test } from '@jest/globals';
import request from 'supertest';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat, rename } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { validateConfig } from '../src/config.js';
import { queryLogs, reverseLines } from '../src/log-query.js';
import { createLogger, pruneLogs } from '../src/logger.js';
import { projects, settings } from '../config/projects.js';

const cleanups = [];

afterEach(async () => {
  // 先关闭子进程和日志流，再删除临时目录，避免 Windows 文件占用。
  while (cleanups.length) {
    await cleanups.pop()();
  }
});

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ooverse-server-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const config = {
    ...settings, logDirectory: path.join(root, 'logs'),
    projects: projects.map((project) => ({ ...project, directory: path.join(root, project.name), prefix: `/ooverse/${project.name}/` }))
  };
  for (const project of config.projects) {
    await mkdir(project.directory);
    for (const entry of project.entries) {
      await writeFile(path.join(project.directory, entry), `<html>${project.name}/${entry}</html>`);
    }
    await writeFile(path.join(project.directory, 'app.1234567890123.js'), 'console.log(\'test\');\n'.repeat(1000));
    await writeFile(path.join(project.directory, 'plain.js'), 'test');
    await writeFile(path.join(project.directory, '.secret'), 'hidden');
  }
  await validateConfig(config);
  return { root, config };
}

function startServer(args, options) {
  const child = spawn(process.execPath, args, options);
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  });
  return child;
}

test('HTTP: project entries, cache, compression, HEAD, 404 and readiness', async () => {
  const { config } = await fixture();
  const logger = { access: { info: jest.fn() }, application: { error: jest.fn() } };
  const state = { ready: true };
  const client = request(createApp(config, logger, state));
  for (const project of config.projects) {
    for (const entry of project.entries) {
      const response = await client.get(`${project.prefix}${entry}`).expect(200);
      expect(response.headers['cache-control']).toBe('no-cache');
      expect(response.text).toContain(project.name);
    }
  }
  const resource = '/ooverse/ioc/app.1234567890123.js';
  const response = await client.get(resource).set('Accept-Encoding', 'gzip').expect(200);
  expect(response.headers['cache-control']).toMatch(/immutable/);
  expect(response.headers['content-encoding']).toBe('gzip');
  expect(response.headers.vary).toMatch(/Accept-Encoding/);
  await client.get(resource).set('If-None-Match', response.headers.etag).expect(304);
  const head = await client.head(resource).expect(200);
  expect(head.text).toBeUndefined();
  await client.get('/ooverse/ioc/plain.js').expect('Cache-Control', 'no-cache').expect(200);
  await client.get('/ooverse/ioc').expect(301);
  for (const url of ['/', '/ooverse/ioc/missing.js', '/ooverse/ioc/route', '/ooverse/ioc/.secret']) {
    await client.get(url).expect(404);
  }
  const page = await client.get('/admin/logs/').expect(200);
  expect(page.headers['content-security-policy']).toMatch(/script-src 'self'/);
  await client.get('/admin/api/logs').query({ date: 'invalid', category: 'access' }).expect(400);
  await client.get('/healthz').expect(200);
  await client.get('/readyz').expect(200);
  state.ready = false;
  await client.get('/readyz').expect(503);
  state.ready = true;
  await rm(path.join(config.projects[0].directory, 'index.html'));
  await client.get('/readyz').expect(503);
  await client.get('/ooverse/ioc/').query({ password: 'PRIVATE_CREDENTIAL' })
    .set('Authorization', 'PRIVATE_CREDENTIAL').set('Cookie', 'PRIVATE_CREDENTIAL').expect(200);
  const accesses = logger.access.info.mock.calls.map(([entry]) => entry);
  expect(accesses.length).toBeGreaterThan(0);
  expect(JSON.stringify(accesses)).not.toContain('PRIVATE_CREDENTIAL');
  expect(accesses.some((entry) => entry.path.startsWith('/admin/'))).toBe(false);
  expect(logger.application.error).not.toHaveBeenCalled();
});

test('configuration rejects missing entry, invalid port, duplicate prefixes and unwritable log destination', async () => {
  const { root, config } = await fixture();
  await expect(validateConfig({ ...config, port: 0 })).rejects.toThrow(/8165/);
  await expect(validateConfig({ ...config, projects: [config.projects[0], config.projects[0]] })).rejects.toThrow(/Invalid project/);
  const file = path.join(root, 'file');
  await writeFile(file, 'not a directory');
  await expect(validateConfig({ ...config, logDirectory: file })).rejects.toThrow();
  await rm(path.join(config.projects[0].directory, 'index.html'));
  await expect(validateConfig(config)).rejects.toThrow(/ENOENT/);
});

test('reverse reader preserves UTF-8 across blocks and byte offsets', async () => {
  const { root } = await fixture();
  const file = path.join(root, 'reverse.log');
  const values = ['首条', '中'.repeat(30000), '末条'];
  await writeFile(file, `${values.join('\n')}\n`);
  const result = [];
  for await (const item of reverseLines(file)) {
    result.push(item);
  }
  expect(result.map((item) => item.line)).toEqual([...values].reverse());
  const remaining = [];
  for await (const item of reverseLines(file, result[0].offset)) {
    remaining.push(item.line);
  }
  expect(remaining).toEqual(values.slice(0, 2).reverse());
});

test('log query validates input, paginates without duplicates and filters text safely', async () => {
  const { config } = await fixture();
  const date = '2026-12-01';
  const entries = Array.from({ length: 205 }, (_, id) => ({
    time: `${date}T00:00:00Z`, category: 'application', level: 'INFO', message: `记录 ${id} <script>alert(1)</script>`, id
  }));
  const filename = path.join(config.logDirectory, `application.${date}.log`);
  await writeFile(filename, `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`);
  const query = { date, category: 'application' };
  // 查询接口使用真实临时日志，验证 HTTP 参数、响应及文件读取的完整流程。
  const logger = { access: { info: jest.fn() }, application: { error: jest.fn() } };
  const client = request(createApp(config, logger, { ready: true }));
  const { body: first } = await client.get('/admin/api/logs').query(query).expect(200);
  expect(first.items).toHaveLength(100);
  expect(first.items[0].id).toBe(204);
  const { body: second } = await client.get('/admin/api/logs').query({ ...query, cursor: first.nextCursor }).expect(200);
  expect(second.items[0].id).toBe(104);
  const { body: third } = await client.get('/admin/api/logs').query({ ...query, cursor: second.nextCursor }).expect(200);
  expect(third.items.map((item) => item.id)).toEqual([4, 3, 2, 1, 0]);
  expect(third.nextCursor).toBeNull();
  await rename(filename, path.join(config.logDirectory, `application.${date}.1.log`));
  await writeFile(filename, `${JSON.stringify({ ...entries[0], id: 999 })}\n`);
  const { body: afterRotation } = await client.get('/admin/api/logs').query({ ...query, cursor: first.nextCursor }).expect(200);
  expect(afterRotation.items[0].id).toBe(104);
  const filtered = await client.get('/admin/api/logs').query({ ...query, keyword: '记录 204' }).expect(200);
  expect(filtered.body.items).toHaveLength(1);
  const empty = await client.get('/admin/api/logs').query({ ...query, level: 'ERROR' }).expect(200);
  expect(empty.body.items).toHaveLength(0);
  for (const changes of [{ date: '2026-02-30' }, { date: ['2026-12-01', '2026-12-02'] }, { category: '../../src' }, { level: 'NO' }, { cursor: 'bad' }, { extra: 'bad' }]) {
    await client.get('/admin/api/logs').query({ ...query, ...changes }).expect(400);
  }
  const pageSource = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  expect(pageSource).not.toContain('innerHTML');
  expect(pageSource).toContain('cell.textContent = value');
});

test('Log4js writes JSON, rolls by size, cleans old archives and flushes shutdown', async () => {
  process.env.TZ = 'UTC';
  const { config } = await fixture();
  config.logs = { maxBytes: 1024, backups: 3, days: 14 };
  const logger = createLogger(config);
  cleanups.push(() => logger.shutdown());
  for (let id = 0; id < 60; id += 1) {
    logger.application.info({ message: 'rolling 中文'.repeat(10), id });
  }
  await logger.shutdown();
  cleanups.pop();
  const files = (await readdir(config.logDirectory)).filter((name) => name.startsWith('application.'));
  expect(files.length).toBeGreaterThan(1);
  expect(files.length).toBeLessThanOrEqual(4);
  const today = new Date().toISOString().slice(0, 10);
  const result = await queryLogs(config.logDirectory, { date: today, category: 'application' });
  expect(result.items[0].id).toBe(59);
  for (const file of files) {
    for (const line of (await readFile(path.join(config.logDirectory, file), 'utf8')).trim().split('\n').filter(Boolean)) {
      expect(JSON.parse(line).category).toBe('application');
    }
  }
  const old = path.join(config.logDirectory, 'application.2020-01-01.log');
  await writeFile(old, 'old');
  await pruneLogs(config.logDirectory, config.logs);
  await expect(stat(old)).rejects.toThrow(/ENOENT/);
});

test('server startup failure and graceful PM2 shutdown flush real logs', async () => {
  const { root, config } = await fixture();
  const configFile = path.join(root, 'config.mjs');
  await writeFile(configFile, `export default ${JSON.stringify(config)};`);
  const serverFile = fileURLToPath(new URL('../src/server.js', import.meta.url));
  const child = startServer([serverFile, '--config', configFile], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let stderr = '';
  child.stderr.on('data', (data) => { stderr += data; });
  const ready = await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(() => { throw new Error(`Server exited before ready: ${stderr}`); })
  ]);
  expect(ready[0]).toBe('ready');
  const occupied = startServer([serverFile, '--config', configFile], { stdio: 'ignore' });
  expect((await once(occupied, 'exit'))[0]).toBe(1);
  const exit = once(child, 'exit');
  child.send('shutdown');
  expect((await exit)[0]).toBe(0);
  const result = await queryLogs(config.logDirectory, { date: new Date().toISOString().slice(0, 10), category: 'application' });
  expect(result.items.some((entry) => entry.message === 'Server stopping')).toBe(true);
});
