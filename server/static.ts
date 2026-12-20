import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ApiError } from './http.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
};

/**
 * Статика готовой сборки (dist/), чтобы сайт и API жили на одном origin.
 * /путь → файл, /путь/index.html или /путь.html. Файлы из /assets/ (с хешем в имени) кэшируются навсегда,
 * HTML — с проверкой. Точечные файлы и выход за корень — 404.
 */
export async function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL, root: string): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    throw new ApiError(405, 'method_not_allowed', 'Use GET', undefined, { Allow: 'GET, HEAD' });
  }
  let rel: string;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    rel = '\0';
  }
  const found = rel.includes('\0') || rel.split('/').some((seg) => seg.startsWith('.')) ? null : await find(root, rel);
  if (!found) {
    const page = await find(root, '/404.html');
    if (page) return send(req, res, root, page, 404);
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const since = Date.parse(String(req.headers['if-modified-since'] ?? ''));
  if (!Number.isNaN(since) && Math.floor(found.stat.mtimeMs / 1000) <= Math.floor(since / 1000)) {
    res.writeHead(304);
    res.end();
    return;
  }
  return send(req, res, root, found, 200);
}

interface Found {
  file: string;
  stat: fs.Stats;
}

async function find(root: string, rel: string): Promise<Found | null> {
  const base = path.join(root, rel);
  if (base !== root && !base.startsWith(root + path.sep)) return null;
  const candidates = rel.endsWith('/')
    ? [path.join(base, 'index.html')]
    : [base, path.join(base, 'index.html'), `${base}.html`];
  for (const file of candidates) {
    try {
      const stat = await fs.promises.stat(file);
      if (stat.isFile()) return { file, stat };
    } catch {
      // нет такого файла — следующий вариант
    }
  }
  return null;
}

async function send(
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
  { file, stat }: Found,
  status: number,
): Promise<void> {
  const ext = path.extname(file).toLowerCase();
  const hashed = path.relative(root, file).startsWith(`assets${path.sep}`);
  res.writeHead(status, {
    'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    'Content-Length': stat.size,
    'Last-Modified': stat.mtime.toUTCString(),
    'Cache-Control':
      ext === '.html' ? 'no-cache' : hashed ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  await pipeline(fs.createReadStream(file), res);
}
