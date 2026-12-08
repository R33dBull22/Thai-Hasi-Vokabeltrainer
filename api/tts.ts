const TTS_CACHE_MAX = 200;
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

export default async function handler(req: any, res: any) {
  let rawText = '';
  if (typeof req?.query?.text === 'string') {
    rawText = req.query.text.trim();
  } else if (typeof req?.url === 'string') {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      rawText = (parsed.searchParams.get('text') || '').trim();
    } catch {}
  }

  if (!rawText) {
    res.status(400).json({ error: 'Missing text parameter' });
    return;
  }
  if (rawText.length > 500) {
    res.status(400).json({ error: 'Text exceeds maximum length' });
    return;
  }

  try {
    let audioBuffer = ttsCache.get(rawText);
    if (!audioBuffer) {
      const chunks = splitTtsChunks(rawText);
      const buffers: Buffer[] = [];
      for (const chunk of chunks) {
        buffers.push(await fetchThaiTtsChunk(chunk));
      }
      audioBuffer = buffers.length === 1 ? buffers[0] : Buffer.concat(buffers);

      if (ttsCache.size >= TTS_CACHE_MAX) {
        const oldestKey = ttsCache.keys().next().value;
        if (oldestKey !== undefined) {
          ttsCache.delete(oldestKey);
        }
      }
      ttsCache.set(rawText, audioBuffer);
    }

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', String(audioBuffer.length));
    res.setHeader('Cache-Control', 'public, s-maxage=86400, max-age=86400');
    res.status(200).send(audioBuffer);
  } catch {
    res.status(502).json({ error: 'Audio synthesis unavailable' });
  }
}
