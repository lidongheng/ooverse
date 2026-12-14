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

function validateServer(config) {
  if (config.host !== '0.0.0.0' || config.port !== 8165) {
    throw new Error('The server must listen on 0.0.0.0:8165');
  }
  for (const key of ['headersTimeout', 'requestTimeout', 'keepAliveTimeout', 'shutdownTimeout']) {
    if (!Number.isSafeInteger(config[key]) || config[key] <= 0) {
      throw new Error(`Invalid configuration: ${key}`);
    }
  }
}

function validateRequiredPaths(config) {
  if (!path.isAbsolute(config.logDirectory) || !Array.isArray(config.projects) || !config.projects.length) {
    throw new Error('Absolute log directory and projects are required');
  }
}

function validateMountPaths(config) {
  const validFormat = Array.isArray(config.mountPaths)
    && config.mountPaths.length > 0
    && config.mountPaths.every((prefix) => prefix === '/' || /^\/[a-zA-Z\d_-]+(?:\/[a-zA-Z\d_-]+)*$/.test(prefix));
  if (!validFormat) {
    throw new Error('Invalid mount paths; root must be registered last');
  }
  const unique = new Set(config.mountPaths);
  const validOrder = !config.mountPaths.includes('/') || config.mountPaths.at(-1) === '/';
  if (unique.size !== config.mountPaths.length || !validOrder) {
    throw new Error('Invalid mount paths; root must be registered last');
  }
}

function validateProject(project, prefixes) {
  const validPrefix = /^\/ooverse\/([a-z-]+)\/(?:\1\/)?$/.test(project.prefix);
  const validDirectory = path.isAbsolute(project.directory);
  const validEntries = Array.isArray(project.entries)
    && project.entries.length > 0
    && project.entries.every((entry) => /^[a-z-]+\.html$/.test(entry));
  if (!validPrefix || prefixes.has(project.prefix) || !validDirectory || !validEntries) {
    throw new Error(`Invalid project configuration: ${project.name}`);
  }
  prefixes.add(project.prefix);
}

function validateProjects(config) {
  const prefixes = new Set();
  for (const project of config.projects) {
    validateProject(project, prefixes);
  }
}

function validateLogs(config) {
  for (const key of ['maxBytes', 'backups', 'days']) {
    if (!Number.isSafeInteger(config.logs[key]) || config.logs[key] <= 0) {
      throw new Error(`Invalid configuration: ${key}`);
    }
  }
}

async function prepareLogDirectory(directory) {
  await mkdir(directory, { recursive: true, mode: 0o750 });
  await access(directory, constants.R_OK | constants.W_OK);
  const probe = path.join(directory, `.write-check-${randomUUID()}`);
  const handle = await open(probe, 'wx', 0o600);
  await handle.close();
  await unlink(probe);
}

export async function validateConfig(config) {
  validateServer(config);
  validateRequiredPaths(config);
  validateMountPaths(config);
  validateProjects(config);
  validateLogs(config);
  await checkEntries(config);
  await prepareLogDirectory(config.logDirectory);
}

export async function loadConfig(filename) {
  if (!filename) {
    throw new Error('--config is required');
  }
  const { default: config } = await import(pathToFileURL(path.resolve(filename)).href);
  await validateConfig(config);
  return config;
}
