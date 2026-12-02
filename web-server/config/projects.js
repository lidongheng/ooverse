export const projects = [
  { name: 'cost-operation', entries: ['index.html'] },
  { name: 'digital-map-cost', entries: ['index.html'] },
  { name: 'ioc', entries: ['index.html', 'cost.html', 'asset.html', 'express.html'] },
  { name: 'operation-map', entries: ['index.html'] }
];

export const settings = {
  host: '0.0.0.0',
  port: 8165,
  mountPaths: ['/'],
  headersTimeout: 15000,
  requestTimeout: 60000,
  keepAliveTimeout: 5000,
  shutdownTimeout: 10000,
  logs: { maxBytes: 50 * 1024 * 1024, backups: 100, days: 14 }
};
