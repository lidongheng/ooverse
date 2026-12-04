import { afterEach, expect, jest, test } from '@jest/globals';
import request from 'supertest';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat, rename, copyFile, cp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
      await writeFile(path.join(project.directory, entry), `<html><head><link rel="stylesheet" href="./style.css"></head><body>${project.name}/${entry}<script src="./app.1234567890123.js"></script></body></html>`);
    }
    await writeFile(path.join(project.directory, 'app.1234567890123.js'), 'console.log(\'test\');\n'.repeat(1000));
    await writeFile(path.join(project.directory, 'plain.js'), 'test');
    await writeFile(path.join(project.directory, 'style.css'), 'body { color: black; }');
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
  await client.get('/ooverse/operation-map/operation-map/index.html').expect(404);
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
  await expect(validateConfig({ ...config, mountPaths: ['/', '/esee-page'] })).rejects.toThrow(/Invalid mount paths/);
  const file = path.join(root, 'file');
  await writeFile(file, 'not a directory');
  await expect(validateConfig({ ...config, logDirectory: file })).rejects.toThrow();
  await rm(path.join(config.projects[0].directory, 'index.html'));
  await expect(validateConfig(config)).rejects.toThrow(/ENOENT/);
});

test('production double paths work with a preserved or stripped gateway prefix and relative assets', async () => {
  const { config } = await fixture();
  const production = {
    ...config,
    mountPaths: ['/esee-page', '/esee-pageC', '/'],
    projects: config.projects.map((project) => ({ ...project, prefix: `/ooverse/${project.name}/${project.name}/` }))
  };
  await validateConfig(production);
  const logger = { access: { info: jest.fn() }, application: { error: jest.fn() } };
  const client = request(createApp(production, logger, { ready: true }));
  for (const gatewayPrefix of ['/esee-page', '/esee-pageC', '']) {
    for (const project of production.projects) {
      for (const entry of project.entries) {
        const address = new URL(`${gatewayPrefix}${project.prefix}${entry}#/roleSelect`, 'http://example.com');
        // Hash 路由由浏览器处理，服务器只接收 # 之前的路径。
        const page = await client.get(address.pathname).expect(200);
        expect(page.text).toContain(project.name);
        for (const match of page.text.matchAll(/(?:src|href)="([^"]+)"/g)) {
          const resource = new URL(match[1], address);
          const response = await client.get(resource.pathname).expect(200);
          expect(response.headers['content-type']).not.toMatch(/text\/html/);
        }
      }
      const pagePath = `${gatewayPrefix}${project.prefix}`;
      const redirect = await client.get(pagePath.slice(0, -1)).query({ example: '1' }).expect(301);
      const externalPath = `${gatewayPrefix}${project.prefix}`;
      const redirected = new URL(redirect.headers.location, `https://example.com${externalPath.slice(0, -1)}`);
      expect(redirected.pathname).toBe(externalPath);
      expect(redirected.search).toBe('?example=1');
      await client.get(`${pagePath}missing.js`).expect(404);
    }
    await client.get(`${gatewayPrefix}/readyz`).expect(200);
    const logs = await client.get(`${gatewayPrefix}/admin/logs/`).expect(200);
    expect(logs.text).toContain('href="./style.css"');
    expect(logs.text).toContain('src="./app.js"');
    const script = await client.get(`${gatewayPrefix}/admin/logs/app.js`).expect(200);
    expect(script.text).toContain("new URL('../api/logs', window.location.href)");
    await client.get(`${gatewayPrefix}/admin/api/logs`).query({ date: '2026-12-01', category: 'application' }).expect(200);
  }
  await client.get('/esee-page/ooverse/cost-operation/').expect(404);
  await client.get('/esee-page/ooverse/operation-map/operation-map/').expect(404);
  await client.get('/pathA/ooverse/cost-operation/cost-operation/').expect(404);
  expect(logger.application.error).not.toHaveBeenCalled();
});

test('external static files appear without restart and do not participate in readiness checks', async () => {
  const { root, config } = await fixture();
  const directory = path.join(root, 'network-resource');
  config.mountPaths = ['/esee-page', '/'];
  config.externalStatic = [{ prefix: '/network-resource/', directory }];
  // 外部项目尚未部署，也必须能通过启动配置校验与就绪检查。
  await validateConfig(config);
  const logger = { access: { info: jest.fn() }, application: { error: jest.fn() } };
  const client = request(createApp(config, logger, { ready: true }));
  for (const prefix of ['/esee-page', '']) {
    await client.get(`${prefix}/network-resource/`).expect(404);
    await client.get(`${prefix}/readyz`).expect(200);
  }

  // 模拟外部项目独立发布；继续使用同一个 Express 实例，不重启。
  await mkdir(path.join(directory, 'assets'), { recursive: true });
  await mkdir(path.join(directory, 'empty'));
  await writeFile(path.join(directory, 'index.html'), '<link rel="stylesheet" href="./assets/style.css"><script src="./assets/app.1234567890123.js"></script>');
  await writeFile(path.join(directory, 'assets', 'style.css'), 'body { color: green; }');
  await writeFile(path.join(directory, 'assets', 'app.1234567890123.js'), 'console.log(\'external\');\n'.repeat(1000));
  await writeFile(path.join(directory, '.secret'), 'hidden');

  for (const prefix of ['/esee-page', '']) {
    const address = new URL(`${prefix}/network-resource`, 'https://example.com');
    const redirect = await client.get(address.pathname).query({ example: '1' }).expect(301);
    const redirected = new URL(redirect.headers.location, address);
    expect(redirected.pathname).toBe(`${prefix}/network-resource/`);
    expect(redirected.search).toBe('?example=1');
    const page = await client.get(redirected.pathname).expect('Cache-Control', 'no-cache').expect(200);
    for (const match of page.text.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const resource = new URL(match[1], redirected);
      const response = await client.get(resource.pathname).expect(200);
      expect(response.headers['content-type']).not.toMatch(/text\/html/);
    }
    const resource = `${prefix}/network-resource/assets/app.1234567890123.js`;
    const script = await client.get(resource).set('Accept-Encoding', 'gzip').expect(200);
    expect(script.headers['content-encoding']).toBe('gzip');
    expect(script.headers['cache-control']).toMatch(/immutable/);
    await client.get(resource).set('If-None-Match', script.headers.etag).expect(304);
    const head = await client.head(resource).expect(200);
    expect(head.text).toBeUndefined();
    for (const missing of ['missing.html', 'missing.js', 'some-route', '.secret', 'empty/']) {
      await client.get(`${prefix}/network-resource/${missing}`).expect(404);
    }
    await client.get(`${prefix}/ooverse/cost-operation/`).expect(200);
    await client.get(`${prefix}/admin/logs/`).expect(200);
  }

  // 外部发布删除资源时，同样不影响本服务就绪。
  await rm(directory, { recursive: true });
  await validateConfig(config);
  await client.get('/esee-page/network-resource/').expect(404);
  await client.get('/esee-page/readyz').expect(200);
  const accessEntries = logger.access.info.mock.calls.map(([entry]) => entry);
  expect(accessEntries.some((entry) => entry.path.startsWith('/network-resource'))).toBe(true);
  expect(accessEntries.find((entry) => entry.path === '/network-resource/missing.html')).toMatchObject({
    filePath: path.join(directory, 'missing.html')
  });
  expect(logger.application.error).not.toHaveBeenCalled();
});

test.each([
  ['other environments', 'html', 'esee-page'],
  ['UAT', 'htmlC', 'esee-pageC']
])('unpacked %s configuration reads sibling external files without environment paths', async (environment, htmlDirectory, pageDirectory) => {
  const { root, config } = await fixture();
  const deployment = path.join(root, htmlDirectory, pageDirectory);
  const packageDirectory = path.join(deployment, 'ooverse');
  const serverDirectory = path.join(packageDirectory, 'web-server');
  const directory = path.join(serverDirectory, 'config');
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(serverDirectory, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const filename of ['production.js', 'projects.js']) {
    await copyFile(new URL(`../config/${filename}`, import.meta.url), path.join(directory, filename));
  }
  for (const project of config.projects) {
    await cp(project.directory, path.join(packageDirectory, project.name, project.name), { recursive: true });
  }
  for (const name of ['WEB_SERVER_ASSET_ROOT', 'WEB_SERVER_LOG_DIRECTORY']) {
    const previous = process.env[name];
    process.env[name] = 'unused-invalid-path';
    cleanups.push(() => {
      if (previous === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = previous;
      }
    });
  }
  const { default: production } = await import(pathToFileURL(path.join(directory, 'production.js')).href);
  expect(production.externalStatic).toEqual([{
    prefix: '/network-resource/',
    directory: path.join(deployment, 'network-resource', path.sep)
  }]);
  expect(production.logDirectory).toBe(path.join(deployment, 'logs', path.sep));
  for (const project of production.projects) {
    expect(project.directory).toBe(path.join(packageDirectory, project.name, project.name, path.sep));
  }
  await validateConfig(production);
  const logger = { access: { info: jest.fn() }, application: { error: jest.fn() } };
  const client = request(createApp(production, logger, { ready: true }));
  for (const prefix of ['/esee-page', '/esee-pageC']) {
    await client.get(`${prefix}/ooverse/cost-operation/cost-operation/`).expect(200);
  }
  // 使用部署位置选出的同级目录；目录缺失不影响就绪，放入文件后立即可读。
  await client.get(`/${pageDirectory}/readyz`).expect(200);
  const externalDirectory = path.join(deployment, 'network-resource');
  await mkdir(externalDirectory);
  await writeFile(path.join(externalDirectory, 'index.html'), `<html>${environment}</html>`);
  await client.get(`/${pageDirectory}/network-resource/index.html`).expect(200).expect(`<html>${environment}</html>`);
  await client.get('/network-resource/index.html').expect(200).expect(`<html>${environment}</html>`);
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

test('custom logger writes JSON, rolls by size, cleans old archives and flushes shutdown', async () => {
  process.env.TZ = 'UTC';
  const { config } = await fixture();
  config.logs = { maxBytes: 1024, backups: 3, days: 14 };
  const logger = createLogger(config);
  await logger.initialize();
  cleanups.push(() => logger.shutdown());
  for (let id = 0; id < 60; id += 1) {
    await logger.application.info({ message: 'rolling 中文'.repeat(10), id });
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

test('server startup failure and graceful signal shutdown flush real logs', async () => {
  const { root, config } = await fixture();
  const configFile = path.join(root, 'config.mjs');
  await writeFile(configFile, `export default ${JSON.stringify(config)};`);
  const serverFile = fileURLToPath(new URL('../src/server.js', import.meta.url));
  const bootstrap = [
    `process.argv = ${JSON.stringify([process.execPath, serverFile, '--config', configFile])};`,
    `await import(${JSON.stringify(pathToFileURL(serverFile).href)});`,
    "process.on('message', (message) => { if (message === 'test-sigterm') process.emit('SIGTERM'); });"
  ].join('\n');
  const child = startServer(['--input-type=module', '-e', bootstrap], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let stderr = '';
  child.stderr.on('data', (data) => { stderr += data; });
  const client = request('http://127.0.0.1:8165');
  let ready = false;
  for (let attempt = 0; attempt < 20 && !ready; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited before ready: ${stderr}`);
    }
    const response = await client.get('/readyz').catch(() => null);
    ready = response?.status === 200;
    if (!ready) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  expect(ready).toBe(true);
  const occupied = startServer([serverFile, '--config', configFile], { stdio: 'ignore' });
  expect((await once(occupied, 'exit'))[0]).toBe(1);
  const exit = once(child, 'exit');
  child.send('test-sigterm');
  expect((await exit)[0]).toBe(0);
  const result = await queryLogs(config.logDirectory, { date: new Date().toISOString().slice(0, 10), category: 'application' });
  expect(result.items.some((entry) => entry.message === 'Server stopping')).toBe(true);
});
