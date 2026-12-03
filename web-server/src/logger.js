import path from 'node:path';
import { readdir, stat, unlink, rename, open } from 'node:fs/promises';

export const categories = ['access', 'application'];
export const logFilename = /^(access|application)\.\d{4}-\d{2}-\d{2}(?:\.\d+)?\.log$/;

const levels = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'];
const levelValues = new Map(levels.map((level, index) => [level, index]));
const maximumRecordBytes = 1024 * 1024;
const maximumQueuedBytes = 8 * 1024 * 1024;

function isMissing(error) {
  return error.code === 'ENOENT';
}

async function removeIfPresent(filename) {
  try {
    await unlink(filename);
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
  }
}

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
  const channels = new Map(categories.map((category) => [category, {
    category,
    date: null,
    filename: null,
    handle: null,
    size: 0
  }]));
  let queue = Promise.resolve();
  let queuedBytes = 0;
  let accepting = true;
  let failed = false;
  let failureHandler = () => {};
  let failureReported = false;
  let shutdownPromise;

  const reportFailure = (error) => {
    failed = true;
    if (failureReported) {
      return;
    }
    failureReported = true;
    console.error('web-server logger failure:', error);
    try {
      failureHandler(error);
    } catch (handlerError) {
      console.error('web-server logger failure handler failed:', handlerError);
    }
  };

  const closeChannel = async (channel) => {
    if (!channel.handle) {
      return;
    }
    const handle = channel.handle;
    channel.handle = null;
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  };

  const openChannel = async (channel, date) => {
    const filename = path.join(config.logDirectory, `${channel.category}.${date}.log`);
    const handle = await open(filename, 'a', 0o640);
    const info = await handle.stat();
    channel.date = date;
    channel.filename = filename;
    channel.handle = handle;
    channel.size = info.size;
  };

  const rotateChannel = async (channel) => {
    await closeChannel(channel);
    for (let index = config.logs.backups; index >= 1; index -= 1) {
      const source = index === 1
        ? channel.filename
        : `${channel.filename.slice(0, -4)}.${index - 1}.log`;
      const destination = `${channel.filename.slice(0, -4)}.${index}.log`;
      await removeIfPresent(destination);
      try {
        await rename(source, destination);
      } catch (error) {
        if (!isMissing(error)) {
          throw error;
        }
      }
    }
    await openChannel(channel, channel.date);
    await pruneLogs(config.logDirectory, config.logs);
  };

  const prepareChannel = async (channel, date, lineBytes) => {
    if (channel.date !== date) {
      await closeChannel(channel);
      await openChannel(channel, date);
    }
    if (channel.size > 0 && channel.size + lineBytes > config.logs.maxBytes) {
      await rotateChannel(channel);
    }
  };

  const enqueue = (operation, bytes = 0) => {
    if (!accepting || failed) {
      return Promise.resolve(false);
    }
    if (queuedBytes + bytes > maximumQueuedBytes) {
      reportFailure(new Error(`Logger queue exceeds ${maximumQueuedBytes} bytes`));
      return Promise.resolve(false);
    }
    queuedBytes += bytes;
    const result = queue.then(operation).catch((error) => {
      reportFailure(error);
      return false;
    }).finally(() => {
      queuedBytes -= bytes;
    });
    queue = result.then(() => undefined);
    return result;
  };

  const write = (category, level, data) => {
    if (levelValues.get(level) < levelValues.get('INFO')) {
      return Promise.resolve(false);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      const error = new TypeError('Log data must be an object');
      reportFailure(error);
      return Promise.resolve(false);
    }
    let line;
    try {
      line = `${JSON.stringify({ ...data, time: new Date().toISOString(), level, category })}\n`;
    } catch (error) {
      reportFailure(error);
      return Promise.resolve(false);
    }
    const bytes = Buffer.byteLength(line);
    if (bytes > maximumRecordBytes) {
      reportFailure(new Error(`Log record exceeds ${maximumRecordBytes} bytes`));
      return Promise.resolve(false);
    }
    return enqueue(async () => {
      const channel = channels.get(category);
      const date = new Date().toISOString().slice(0, 10);
      await prepareChannel(channel, date, bytes);
      await channel.handle.write(line);
      channel.size += bytes;
      return true;
    }, bytes);
  };

  const loggers = {};
  for (const category of categories) {
    const logger = {};
    for (const level of levels) {
      logger[level.toLowerCase()] = (data) => write(category, level, data);
    }
    loggers[category] = logger;
  }

  return {
    ...loggers,
    initialize: async () => {
      for (const channel of channels.values()) {
        await openChannel(channel, new Date().toISOString().slice(0, 10));
      }
    },
    cleanup: () => enqueue(() => pruneLogs(config.logDirectory, config.logs)),
    onFailure: (handler) => {
      if (typeof handler !== 'function') {
        throw new TypeError('Logger failure handler must be a function');
      }
      failureHandler = handler;
    },
    shutdown: () => {
      if (!shutdownPromise) {
        accepting = false;
        shutdownPromise = queue.then(async () => {
          let closeError;
          for (const channel of channels.values()) {
            try {
              await closeChannel(channel);
            } catch (error) {
              closeError ??= error;
            }
          }
          if (closeError) {
            reportFailure(closeError);
            throw closeError;
          }
        });
      }
      return shutdownPromise;
    }
  };
}
