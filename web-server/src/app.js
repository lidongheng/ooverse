import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import express from 'express';
import compression from 'compression';
import { checkEntries } from './config.js';
import { queryLogs } from './log-query.js';

function matchesStaticPath(requestPath, staticDirectories) {
  return staticDirectories.find((project) => {
    const prefix = project.prefix.slice(0, -1);
    return requestPath === prefix || requestPath.startsWith(`${prefix}/`);
  });
}

function resolveStaticFilePath(requestPath, project) {
  try {
    const prefix = project.prefix.slice(0, -1);
    const relativePath = decodeURIComponent(requestPath.slice(prefix.length));
    const directory = path.resolve(project.directory);
    let filePath = path.resolve(directory, `.${relativePath}`);
    if (relativePath.endsWith('/') || filePath === directory) {
      filePath = path.join(filePath, 'index.html');
    }
    if (filePath === directory || filePath.startsWith(`${directory}${path.sep}`)) {
      return filePath;
    }
  } catch {
    // 路径无法解码时只记录 URL，避免日志处理影响请求响应。
  }
  return undefined;
}

function logCompletedRequest(request, response, started, staticDirectories, logger) {
  const entry = {
    requestId: request.requestId,
    method: request.method,
    path: request.path.slice(0, 2048),
    status: response.statusCode,
    durationMs: Number(process.hrtime.bigint() - started) / 1e6
  };
  const project = matchesStaticPath(request.path, staticDirectories);
  if (project) {
    const filePath = resolveStaticFilePath(request.path, project);
    if (filePath) {
      entry.filePath = filePath;
    }
  }
  logger.access.info(entry);
}

function shouldLogAccess(requestPath) {
  return !requestPath.startsWith('/admin/') && !['/healthz', '/readyz'].includes(requestPath);
}

function createRequestMiddleware(staticDirectories, logger) {
  return (request, response, next) => {
    request.requestId = randomUUID();
    response.setHeader('X-Request-ID', request.requestId);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    if (request.path.startsWith('/admin/')) {
      response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    }
    if (shouldLogAccess(request.path)) {
      const started = process.hrtime.bigint();
      response.once('finish', () => logCompletedRequest(request, response, started, staticDirectories, logger));
    }
    next();
  };
}

function createDirectoryRedirectMiddleware(directoryPaths) {
  return (request, response, next) => {
    const shouldRedirect = ['GET', 'HEAD'].includes(request.method) && directoryPaths.has(request.path);
    if (!shouldRedirect) {
      next();
      return;
    }
    const query = new URL(request.url, 'http://localhost').search;
    // 相对重定向保留浏览器上的网关前缀，即使网关转发时移除了前缀。
    response.redirect(301, `${request.path.split('/').at(-1)}/${query}`);
  };
}

function registerHealthRoutes(router, config, state) {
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
}

function registerLogRoutes(router, config) {
  router.get('/admin/api/logs', async (request, response) => {
    response.set('Cache-Control', 'no-store').json(await queryLogs(config.logDirectory, request.query));
  });
  router.use('/admin/logs', express.static(fileURLToPath(new URL('../public/', import.meta.url)), {
    dotfiles: 'deny',
    setHeaders: (response) => response.setHeader('Cache-Control', 'no-store')
  }));
}

function setStaticCacheHeaders(response, filename) {
  const basename = path.basename(filename);
  // 仅对包含构建时间戳或哈希的资源开启不可变缓存。
  const versioned = /[.-](?:\d{13}|[a-z\d_-]{8,64})\./i.test(basename);
  let cache = 'no-cache';
  if (path.extname(filename) !== '.html' && versioned) {
    cache = 'public, max-age=31536000, immutable';
  }
  response.setHeader('Cache-Control', cache);
}

function registerStaticRoutes(router, staticDirectories) {
  for (const project of staticDirectories) {
    router.use(project.prefix.slice(0, -1), express.static(project.directory, {
      dotfiles: 'deny',
      setHeaders: setStaticCacheHeaders
    }));
  }
}

function createErrorMiddleware(logger) {
  return (error, request, response, next) => {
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
  };
}

export function createApp(config, logger, state) {
  const app = express();
  const router = express.Router();
  const staticDirectories = [...config.projects, ...config.externalStatic];
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  router.use(createRequestMiddleware(staticDirectories, logger));
  router.use(compression());
  // 外部目录只参与请求映射；启动和就绪检查仍只读取 config.projects。
  const directoryPaths = new Set(['/admin/logs', ...staticDirectories.map((project) => project.prefix.slice(0, -1))]);
  router.use(createDirectoryRedirectMiddleware(directoryPaths));
  registerHealthRoutes(router, config, state);
  registerLogRoutes(router, config);
  registerStaticRoutes(router, staticDirectories);
  router.use((request, response) => {
    response.status(404).set('Cache-Control', 'no-store').json({ error: 'Not found' });
  });
  router.use(createErrorMiddleware(logger));
  for (const mountPath of config.mountPaths) {
    app.use(mountPath, router);
  }
  return app;
}
