import http from 'node:http';
import { log } from '../util/logger.js';

export interface HealthServer {
  close: () => Promise<void>;
  port: number;
}

export function startHealthServer(port: number): Promise<HealthServer> {
  const start = Date.now();
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      const body = JSON.stringify({ ok: true, uptime_s: Math.floor((Date.now() - start) / 1000) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(body);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'not_found' }));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      log('health.listen', { port: boundPort });
      resolve({
        port: boundPort,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}
