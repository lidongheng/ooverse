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

function createChannels() {
  return new Map(categories.map((category) => [category, {
    category,
    date: null,
    filename: null,
    handle: null,
    size: 0
  }]));
}

function createFailureReporter(state) {
  return (error) => {
    state.failed = true;
    if (state.failureReported) {
      return;
    }
    state.failureReported = true;
    console.error('web-server logger failure:', error);
    try {
      state.failureHandler(error);
    } catch (handlerError) {
      console.error('web-server logger failure handler failed:', handlerError);
    }
  };
}

async function closeChannel(channel) {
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
}

async function openChannel(state, channel, date) {
  const filename = path.join(state.config.logDirectory, `${channel.category}.${date}.log`);
  const handle = await open(filename, 'a', 0o640);
  const info = await handle.stat();
  channel.date = date;
  channel.filename = filename;
  channel.handle = handle;
  channel.size = info.size;
}

async function rotateChannel(state, channel) {
  await closeChannel(channel);
  for (let index = state.config.logs.backups; index >= 1; index -= 1) {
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
  await openChannel(state, channel, channel.date);
  await pruneLogs(state.config.logDirectory, state.config.logs);
}

async function prepareChannel(state, channel, date, lineBytes) {
  if (channel.date !== date) {
    await closeChannel(channel);
    await openChannel(state, channel, date);
  }
  if (channel.size > 0 && channel.size + lineBytes > state.config.logs.maxBytes) {
    await rotateChannel(state, channel);
  }
}

function createQueue(state, reportFailure) {
  return (operation, bytes = 0) => {
    if (!state.accepting || state.failed) {
      return Promise.resolve(false);
    }
    if (state.queuedBytes + bytes > maximumQueuedBytes) {
      reportFailure(new Error(`Logger queue exceeds ${maximumQueuedBytes} bytes`));
      return Promise.resolve(false);
    }
    state.queuedBytes += bytes;
    const result = state.queue.then(operation).catch((error) => {
      reportFailure(error);
      return false;
    }).finally(() => {
      state.queuedBytes -= bytes;
    });
    state.queue = result.then(() => undefined);
    return result;
  };
}

function serializeRecord(data, level, category, reportFailure) {
  try {
    return `${JSON.stringify({ ...data, time: new Date().toISOString(), level, category })}\n`;
  } catch (error) {
    reportFailure(error);
    return null;
  }
}

function writeLog(state, enqueue, reportFailure, category, level, data) {
  if (levelValues.get(level) < levelValues.get('INFO')) {
    return Promise.resolve(false);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    reportFailure(new TypeError('Log data must be an object'));
    return Promise.resolve(false);
  }
  const line = serializeRecord(data, level, category, reportFailure);
  if (line === null) {
    return Promise.resolve(false);
  }
  const bytes = Buffer.byteLength(line);
  if (bytes > maximumRecordBytes) {
    reportFailure(new Error(`Log record exceeds ${maximumRecordBytes} bytes`));
    return Promise.resolve(false);
  }
  return enqueue(async () => {
    const channel = state.channels.get(category);
    const date = new Date().toISOString().slice(0, 10);
    await prepareChannel(state, channel, date, bytes);
    await channel.handle.write(line);
    channel.size += bytes;
    return true;
  }, bytes);
}

function createCategoryLoggers(state, enqueue, reportFailure) {
  const loggers = {};
  for (const category of categories) {
    const logger = {};
    for (const level of levels) {
      logger[level.toLowerCase()] = (data) => writeLog(state, enqueue, reportFailure, category, level, data);
    }
    loggers[category] = logger;
  }
  return loggers;
}

async function initializeChannels(state) {
  const today = new Date().toISOString().slice(0, 10);
  for (const channel of state.channels.values()) {
    await openChannel(state, channel, today);
  }
}

async function closeChannels(state, reportFailure) {
  let closeError;
  for (const channel of state.channels.values()) {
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
}

function createShutdown(state, reportFailure) {
  let shutdownPromise;
  return () => {
    if (!shutdownPromise) {
      state.accepting = false;
      shutdownPromise = state.queue.then(() => closeChannels(state, reportFailure));
    }
    return shutdownPromise;
  };
}

export function createLogger(config) {
  const state = {
    config,
    channels: createChannels(),
    queue: Promise.resolve(),
    queuedBytes: 0,
    accepting: true,
    failed: false,
    failureHandler: () => {},
    failureReported: false
  };
  const reportFailure = createFailureReporter(state);
  const enqueue = createQueue(state, reportFailure);
  const loggers = createCategoryLoggers(state, enqueue, reportFailure);
  const shutdown = createShutdown(state, reportFailure);

  return {
    ...loggers,
    initialize: () => initializeChannels(state),
    cleanup: () => enqueue(() => pruneLogs(config.logDirectory, config.logs)),
    onFailure: (handler) => {
      if (typeof handler !== 'function') {
        throw new TypeError('Logger failure handler must be a function');
      }
      state.failureHandler = handler;
    },
    shutdown
  };
}
