/**
 * Serves the built site (dist/) with the SAME security headers as Firebase Hosting
 * (read from firebase.json), so the Content Security Policy can be tested locally.
 */
import { createServer } from 'http';
import { existsSync, readFileSync, statSync } from 'fs';
import path from 'path';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.txt': 'text/plain'
};

export function serveDist(port, root = 'dist') {
  const hosting = JSON.parse(readFileSync('firebase.json', 'utf8')).hosting;
  const globalHeaders = hosting.headers.find((h) => h.source === '**').headers;
  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.join(root, urlPath);
    if (!file.startsWith(path.resolve(root)) && !file.startsWith(root)) file = path.join(root, 'index.html');
    if (!existsSync(file) || statSync(file).isDirectory()) file = path.join(root, 'index.html'); // SPA rewrite
    for (const h of globalHeaders) res.setHeader(h.key, h.value);
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
