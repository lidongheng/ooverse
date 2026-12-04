import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import express from 'express';
import compression from 'compression';
import { checkEntries } from './config.js';
import { queryLogs } from './log-query.js';

export function createApp(config, logger, state) {
  const app = express();
  const router = express.Router();
  const staticDirectories = [...config.projects, ...config.externalStatic];
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  router.use((request, response, next) => {
    request.requestId = randomUUID();
    response.setHeader('X-Request-ID', request.requestId);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    if (request.path.startsWith('/admin/')) {
      response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    }
    const started = process.hrtime.bigint();
    if (!request.path.startsWith('/admin/') && !['/healthz', '/readyz'].includes(request.path)) {
      response.once('finish', () => {
        const entry = {
          requestId: request.requestId,
          method: request.method,
          path: request.path.slice(0, 2048),
          status: response.statusCode,
          durationMs: Number(process.hrtime.bigint() - started) / 1e6
        };
        const staticProject = staticDirectories.find((project) => {
          const prefix = project.prefix.slice(0, -1);
          return request.path === prefix || request.path.startsWith(`${prefix}/`);
        });
        if (staticProject) {
          try {
            const prefix = staticProject.prefix.slice(0, -1);
            const relativePath = decodeURIComponent(request.path.slice(prefix.length));
            const directory = path.resolve(staticProject.directory);
            let filePath = path.resolve(directory, `.${relativePath}`);
            if (relativePath.endsWith('/') || filePath === directory) {
              filePath = path.join(filePath, 'index.html');
            }
            if (filePath === directory || filePath.startsWith(`${directory}${path.sep}`)) {
              entry.filePath = filePath;
            }
          } catch {
            // 路径无法解码时只记录 URL，避免日志处理影响请求响应。
          }
        }
        logger.access.info(entry);
      });
    }
    next();
  });
  router.use(compression());
  // 外部目录只参与请求映射；启动和就绪检查仍只读取 config.projects。
  const directoryPaths = new Set(['/admin/logs', ...staticDirectories.map((project) => project.prefix.slice(0, -1))]);
  router.use((request, response, next) => {
    if (['GET', 'HEAD'].includes(request.method) && directoryPaths.has(request.path)) {
      const query = new URL(request.url, 'http://localhost').search;
      // 相对重定向保留浏览器上的网关前缀，即使网关转发时移除了前缀。
      response.redirect(301, `${request.path.split('/').at(-1)}/${query}`);
      return;
    }
    next();
  });
  router.get('/healthz', (request, response) => {
    response.set('Cache-Control', 'no-store').json({ status: 'ok' });
  });
  router.get('/readyz', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    if (!state.ready) {
      response.status(503).json({ status: 'not-ready' });
      return;
    }
    try {
      await checkEntries(config);
      response.json({ status: 'ready' });
    } catch {
      response.status(503).json({ status: 'not-ready' });
    }
  });
  router.get('/admin/api/logs', async (request, response) => {
    response.set('Cache-Control', 'no-store').json(await queryLogs(config.logDirectory, request.query));
  });
  router.use('/admin/logs', express.static(fileURLToPath(new URL('../public/', import.meta.url)), {
    dotfiles: 'deny',
    setHeaders: (response) => response.setHeader('Cache-Control', 'no-store')
  }));
  for (const project of staticDirectories) {
    router.use(project.prefix.slice(0, -1), express.static(project.directory, {
      dotfiles: 'deny',
      setHeaders: (response, filename) => {
        const basename = path.basename(filename);
        // 仅对包含构建时间戳或哈希的资源开启不可变缓存。
        const versioned = /[.-](?:\d{13}|[a-z\d_-]{8,64})\./i.test(basename);
        let cache = 'no-cache';
        if (path.extname(filename) !== '.html' && versioned) {
          cache = 'public, max-age=31536000, immutable';
        }
        response.setHeader('Cache-Control', cache);
      }
    }));
  }
  router.use((request, response) => {
    response.status(404).set('Cache-Control', 'no-store').json({ error: 'Not found' });
  });
  router.use((error, request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    let status = 500;
    if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
      status = error.status;
    }
    if (status === 500) {
      logger.application.error({ message: error.message, stack: error.stack, requestId: request.requestId });
    }
    let message = 'Internal server error';
    if (status < 500) {
      message = error.message;
    }
    response.status(status).set('Cache-Control', 'no-store').json({ error: message, requestId: request.requestId });
  });
  for (const mountPath of config.mountPaths) {
    app.use(mountPath, router);
  }
  return app;
}
