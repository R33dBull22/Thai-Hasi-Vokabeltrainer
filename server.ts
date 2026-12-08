import express from 'express';
import type { Request, Response } from 'express';
import { createServer as createHttpServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { handleAdminAuthPayload } from './api/admin-auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TTS_CACHE_MAX = 250;
const ttsCache = new Map<string, Buffer>();

function splitTtsChunks(text: string, maxLen = 180): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxLen) {
    let splitIdx = remaining.lastIndexOf(',', maxLen);
    if (splitIdx < 40) splitIdx = remaining.lastIndexOf(' ', maxLen);
    if (splitIdx < 40) splitIdx = maxLen;
    const part = remaining.slice(0, splitIdx).trim();
    if (part) chunks.push(part);
    remaining = remaining.slice(splitIdx).replace(/^[,\s]+/, '').trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function fetchThaiTtsChunk(chunk: string): Promise<Buffer> {
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=th&client=tw-ob&q=${encodeURIComponent(chunk)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ThaiHasisApp/1.0)',
        'Accept': 'audio/mpeg, audio/*;q=0.9, */*;q=0.5',
      },
    });
    if (!response.ok) {
      throw new Error(`TTS upstream failed (${response.status})`);
    }
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('audio') && !contentType.includes('octet-stream')) {
      throw new Error('Unexpected TTS content type');
    }
    const arr = await response.arrayBuffer();
    const buf = Buffer.from(arr);
    if (buf.length === 0) {
      throw new Error('Empty TTS audio buffer');
    }
    return buf;
  } finally {
    clearTimeout(timeout);
  }
}

async function getThaiTtsAudio(text: string): Promise<Buffer> {
  const cached = ttsCache.get(text);
  if (cached) {
    // Refresh insertion order for LRU behavior
    ttsCache.delete(text);
    ttsCache.set(text, cached);
    return cached;
  }

  const chunks = splitTtsChunks(text);
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    buffers.push(await fetchThaiTtsChunk(chunk));
  }
  const combined = buffers.length === 1 ? buffers[0] : Buffer.concat(buffers);

  if (ttsCache.size >= TTS_CACHE_MAX) {
    const oldestKey = ttsCache.keys().next().value;
    if (oldestKey !== undefined) {
      ttsCache.delete(oldestKey);
    }
  }
  ttsCache.set(text, combined);
  return combined;
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.get('/api/tts', async (req: Request, res: Response) => {
    const rawText = typeof req.query.text === 'string' ? req.query.text.trim() : '';
    if (!rawText) {
      res.status(400).json({ error: 'Missing text parameter' });
      return;
    }
    if (rawText.length > 500) {
      res.status(400).json({ error: 'Text exceeds maximum length' });
      return;
    }

    try {
      const audioBuffer = await getThaiTtsAudio(rawText);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Length', String(audioBuffer.length));
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.status(200).send(audioBuffer);
    } catch {
      res.status(502).json({ error: 'Audio synthesis unavailable' });
    }
  });

  app.post('/api/admin-auth', express.json({ limit: '16kb' }), async (req: Request, res: Response) => {
    try {
      const result = await handleAdminAuthPayload(req.body);
      res.setHeader('Cache-Control', 'no-store');
      res.status(result.status).json(result.json);
    } catch {
      res.status(500).json({ error: 'Authentication service unavailable' });
    }
  });

  const httpServer = createHttpServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
