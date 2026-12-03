import http from 'node:http';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { createLogger, pruneLogs } from './logger.js';

process.env.TZ = 'UTC';
const args = process.argv.slice(2);
let logger;
try {
  if (process.versions.node !== '22.23.5') {
    throw new Error(`Node.js 22.23.5 is required; received ${process.version}`);
  }
  const index = args.indexOf('--config');
  if (index < 0 || !args[index + 1] || args.some((arg, position) =>
    position !== index && position !== index + 1 && arg !== '--check')) {
    throw new Error('Usage: node src/server.js --config <file> [--check]');
  }
  const config = await loadConfig(args[index + 1]);
  if (args.includes('--check')) {
    console.log('Configuration and project entries verified');
  } else {
    logger = createLogger(config);
    await pruneLogs(config.logDirectory, config.logs);
    await logger.initialize();
    const state = { ready: false };
    const server = http.createServer({
      headersTimeout: config.headersTimeout,
      requestTimeout: config.requestTimeout,
      keepAliveTimeout: config.keepAliveTimeout
    }, createApp(config, logger, state));
    const sockets = new Set();
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    let stopping = false;
    let shutdownPromise;
    const cleanup = setInterval(() => {
      logger.cleanup();
    }, 3600000);
    cleanup.unref();

    const shutdown = async (reason, code) => {
      if (stopping) {
        return shutdownPromise;
      }
      stopping = true;
      state.ready = false;
      clearInterval(cleanup);
      logger.application.info({ message: 'Server stopping', reason });
      if (!server.listening) {
        shutdownPromise = logger.shutdown().finally(() => process.exit(code));
        return shutdownPromise;
      }
      let forcedShutdown = false;
      const deadline = setTimeout(() => {
        forcedShutdown = true;
        for (const socket of sockets) {
          socket.destroy();
        }
      }, config.shutdownTimeout);
      shutdownPromise = new Promise((resolve) => {
        server.close(async () => {
          try {
            await logger.shutdown();
            clearTimeout(deadline);
            process.exit(forcedShutdown ? 1 : code);
          } catch (error) {
            console.error(error);
            process.exit(1);
          } finally {
            resolve();
          }
        });
        server.closeIdleConnections();
      });
      return shutdownPromise;
    };

    logger.onFailure((error) => {
      console.error(error);
      shutdown('loggerFailure', 1);
    });
    process.on('SIGTERM', () => shutdown('SIGTERM', 0));
    process.on('SIGINT', () => shutdown('SIGINT', 0));
    process.on('uncaughtException', (error) => {
      logger.application.fatal({ message: error.message, stack: error.stack });
      shutdown('uncaughtException', 1);
    });
    process.on('unhandledRejection', (error) => {
      logger.application.fatal({ message: String(error), stack: error?.stack });
      shutdown('unhandledRejection', 1);
    });
    server.on('error', (error) => {
      logger.application.fatal({ message: error.message, stack: error.stack });
      shutdown('serverError', 1);
    });
    server.listen(config.port, config.host, () => {
      state.ready = true;
      logger.application.info({ message: 'Server started', host: config.host, port: config.port, node: process.version });
    });
  }
} catch (error) {
  console.error(error);
  if (logger) {
    await logger.shutdown();
  }
  process.exitCode = 1;
}
