import path from 'node:path';
import { readdir, stat, unlink } from 'node:fs/promises';
import log4js from 'log4js';

export const categories = ['access', 'application'];
export const logFilename = /^(access|application)\.\d{4}-\d{2}-\d{2}(?:\.\d+)?\.log$/;

export async function pruneLogs(directory, settings, now = Date.now()) {
  const names = (await readdir(directory)).filter((name) => logFilename.test(name));
  const files = await Promise.all(names.map(async (name) => ({ name, info: await stat(path.join(directory, name)) })));
  const today = new Date(now).toISOString().slice(0, 10);
  for (const category of categories) {
    const archives = files.filter(({ name }) => name.startsWith(`${category}.`)
      && name !== `${category}.${today}.log`).sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
    for (const [index, file] of archives.entries()) {
      const day = file.name.slice(category.length + 1, category.length + 11);
      if (index >= settings.backups || Date.parse(`${day}T00:00:00Z`) < now - settings.days * 86400000) {
        await unlink(path.join(directory, file.name));
      }
    }
  }
}

export function createLogger(config) {
  log4js.addLayout('jsonLine', () => (event) => JSON.stringify({
    time: event.startTime.toISOString(),
    level: event.level.levelStr,
    category: event.categoryName,
    ...event.data[0]
  }));
  const appenders = {};
  const categoryConfig = { default: { appenders: ['application'], level: 'info' } };
  for (const category of categories) {
    appenders[category] = {
      type: 'dateFile',
      filename: path.join(config.logDirectory, `${category}.log`),
      pattern: 'yyyy-MM-dd',
      alwaysIncludePattern: true,
      keepFileExt: true,
      maxLogSize: config.logs.maxBytes,
      numBackups: config.logs.backups,
      daysToKeep: config.logs.days,
      compress: false,
      layout: { type: 'jsonLine' }
    };
    categoryConfig[category] = { appenders: [category], level: 'info' };
  }
  log4js.configure({ appenders, categories: categoryConfig });
  return {
    access: log4js.getLogger('access'),
    application: log4js.getLogger('application'),
    shutdown: () => new Promise((resolve, reject) => {
      log4js.shutdown((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    })
  };
}
