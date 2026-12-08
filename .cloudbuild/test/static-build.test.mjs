import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, cp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { createApp } from '../../web-server/src/app.js';

const require = createRequire(new URL('../../web-server/package.json', import.meta.url));
const request = require('supertest');
const built = new URL('../../network_resource/dist/network_resource/', import.meta.url);

for (const environment of ['html/esee-page', 'htmlC/esee-pageC']) {
  test(`real build HTML, JS, CSS and logs: ${environment}`, async (t) => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'ooverse-built-'));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const root = path.join(temp, environment);
    const configDirectory = path.join(root, 'ooverse/web-server/config');
    await mkdir(configDirectory, { recursive: true });
    await cp(new URL('../../web-server/package.json', import.meta.url), path.join(root, 'ooverse/web-server/package.json'));
    for (const name of ['production.js', 'projects.js']) {
      await cp(new URL(`../../web-server/config/${name}`, import.meta.url), path.join(configDirectory, name));
    }
    await cp(built, path.join(root, 'network_resource'), { recursive: true });
    const { default: config } = await import(pathToFileURL(path.join(configDirectory, 'production.js')).href);
    const logs = [];
    const logger = { access: { info: (entry) => logs.push(entry) }, application: { error: assert.fail } };
    const client = request(createApp(config, logger, { ready: true }));
    for (const prefix of ['/esee-page', '/esee-pageC', '']) {
      const address = new URL(`${prefix}/network_resource/`, 'https://example.com');
      const page = await client.get(address.pathname).expect(200);
      const resources = [...page.text.matchAll(/(?:src|href)="([^"#]+\.(?:js|css))"/g)].map((match) => match[1]);
      assert.ok(resources.some((resource) => resource.endsWith('.js')));
      assert.ok(resources.some((resource) => resource.endsWith('.css')));
      for (const resource of resources) {
        assert.doesNotMatch(resource, /^(?:\/|[a-z][a-z\d+.-]*:)/i);
        const response = await client.get(new URL(resource, address).pathname).expect(200);
        assert.doesNotMatch(response.headers['content-type'], /text\/html/);
      }
      const redirect = await client.get(`${prefix}/network_resource`).expect(301);
      assert.equal(new URL(redirect.headers.location, address.href.slice(0, -1)).pathname, address.pathname);
      await client.get(`${prefix}/network_resource/missing.js`).expect(404);
      await client.get(`${prefix}/network_resource/some-route`).expect(404);
      await client.get(`${prefix}/network-resource/`).expect(404);
    }
    assert.ok(logs.some((entry) => entry.filePath === path.join(root, 'network_resource/index.html')));
    const { default: local } = await import('../../web-server/config/local.js');
    const localClient = request(createApp(local, logger, { ready: true }));
    const localPage = await localClient.get('/network_resource/').expect(200);
    assert.equal(localPage.text, await readFile(new URL('index.html', built), 'utf8'));
  });
}
