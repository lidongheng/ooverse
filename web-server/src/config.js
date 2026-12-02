import path from 'node:path';
import { constants } from 'node:fs';
import { access, mkdir, stat, open, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export async function checkEntries(config) {
  for (const project of config.projects) {
    for (const entry of project.entries) {
      const filename = path.join(project.directory, entry);
      await access(filename, constants.R_OK);
      if (!(await stat(filename)).isFile()) {
        throw new Error(`Entry is not a file: ${filename}`);
      }
    }
  }
}

export async function validateConfig(config) {
  if (config.host !== '0.0.0.0' || config.port !== 8165) {
    throw new Error('The server must listen on 0.0.0.0:8165');
  }
  for (const key of ['headersTimeout', 'requestTimeout', 'keepAliveTimeout', 'shutdownTimeout']) {
    if (!Number.isSafeInteger(config[key]) || config[key] <= 0) {
      throw new Error(`Invalid configuration: ${key}`);
    }
  }
  if (!path.isAbsolute(config.logDirectory) || !Array.isArray(config.projects) || !config.projects.length) {
    throw new Error('Absolute log directory and projects are required');
  }
  const prefixes = new Set();
  if (!Array.isArray(config.mountPaths) || !config.mountPaths.length
    || config.mountPaths.some((prefix) => prefix !== '/' && !/^\/[a-zA-Z\d_-]+(?:\/[a-zA-Z\d_-]+)*$/.test(prefix))
    || new Set(config.mountPaths).size !== config.mountPaths.length
    || (config.mountPaths.includes('/') && config.mountPaths.at(-1) !== '/')) {
    throw new Error('Invalid mount paths; root must be registered last');
  }
  for (const project of config.projects) {
    if (!/^\/ooverse\/([a-z-]+)\/(?:\1\/)?$/.test(project.prefix) || prefixes.has(project.prefix)
      || !path.isAbsolute(project.directory) || !Array.isArray(project.entries) || !project.entries.length
      || project.entries.some((entry) => !/^[a-z-]+\.html$/.test(entry))) {
      throw new Error(`Invalid project configuration: ${project.name}`);
    }
    prefixes.add(project.prefix);
  }
  for (const key of ['maxBytes', 'backups', 'days']) {
    if (!Number.isSafeInteger(config.logs[key]) || config.logs[key] <= 0) {
      throw new Error(`Invalid log configuration: ${key}`);
    }
  }
  await checkEntries(config);
  await mkdir(config.logDirectory, { recursive: true, mode: 0o750 });
  await access(config.logDirectory, constants.R_OK | constants.W_OK);
  const probe = path.join(config.logDirectory, `.write-check-${randomUUID()}`);
  const handle = await open(probe, 'wx', 0o600);
  await handle.close();
  await unlink(probe);
}

export async function loadConfig(filename) {
  if (!filename) {
    throw new Error('--config is required');
  }
  const { default: config } = await import(pathToFileURL(path.resolve(filename)).href);
  await validateConfig(config);
  return config;
}
