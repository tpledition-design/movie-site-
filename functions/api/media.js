/**
 * Uploaded poster/backdrop/thumbnail images and small video files stored in Cloudflare Pages KV.
 * Uploads/listing/deletion require MOVIEHUB_ADMIN_PASSCODE; files are publicly readable by URL.
 * Deletion is blocked while any catalog movie still references the file.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, x-admin-passcode, Range',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS'
};

const IMAGE_MAX_B64 = 4 * 1024 * 1024;   // ~3 MB binary
const VIDEO_MAX_B64 = 16 * 1024 * 1024;  // ~12 MB binary (KV value limit is 25 MB)

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function isAdmin(request, env) {
  const expected = String(env.MOVIEHUB_ADMIN_PASSCODE || '');
  const provided = String(request.headers.get('x-admin-passcode') || '');
  return Boolean(expected) && provided === expected;
}

function bytesFromBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function readCatalog(env) {
  const result = await env.MOVIEHUB_DB.prepare('SELECT data FROM catalog').all();
  const movies = [];
  for (const row of result.results || []) {
    try {
      const parsed = JSON.parse(row.data);
      if (parsed && typeof parsed === 'object') movies.push(parsed);
    } catch {
      /* skip */
    }
  }
  return movies;
}

function collectReferencedUrls(movies) {
  const out = [];
  (movies || []).forEach((movie) => {
    ['poster', 'backdrop', 'thumbnail', 'link', 'trailerUrl', 'downloadUrl'].forEach((f) => {
      if (movie && movie[f]) out.push(String(movie[f]));
    });
    (movie && movie.videoSources || []).forEach((s) => s && s.url && out.push(String(s.url)));
    (movie && movie.downloadLinks || []).forEach((d) => d && d.url && out.push(String(d.url)));
    (movie && movie.seasons || []).forEach((season) => {
      (season && season.episodes || []).forEach((ep) => ep && ep.link && out.push(String(ep.link)));
    });
  });
  return out;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  try {
    if (request.method === 'GET' && url.searchParams.get('list') === '1') {
      if (!isAdmin(request, env)) return json(401, { error: 'Incorrect admin passcode.' });
      const listed = await env.MOVIEHUB_KV.list({ prefix: 'img_', limit: 1000 });
      const items = (listed.keys || []).map((entry) => {
        const meta = entry.metadata || {};
        return {
          key: entry.name,
          url: '/api/media?key=' + entry.name,
          contentType: meta.contentType || 'application/octet-stream',
          size: Number(meta.size) || 0,
          createdAt: meta.createdAt || null,
          kind: String(meta.contentType || '').startsWith('video/') ? 'video' : 'image'
        };
      });
      return json(200, { items });
    }

    if (request.method === 'GET' || request.method === 'HEAD') {
      const key = url.searchParams.get('key') || '';
      if (!/^[a-zA-Z0-9_-]{4,80}$/.test(key)) return json(400, { error: 'Invalid media key.' });
      const entry = await env.MOVIEHUB_KV.getWithMetadata(key, { type: 'text' });
      if (!entry || !entry.value) return json(404, { error: 'Media file not found.' });
      const contentType = (entry.metadata && entry.metadata.contentType) || 'image/jpeg';
      const bytes = bytesFromBase64(entry.value);
      return new Response(bytes, {
        status: 200,
        headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=31536000, immutable' }
      });
    }

    if (!isAdmin(request, env)) return json(401, { error: 'Incorrect admin passcode.' });

    if (request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const match = String(body.dataUrl || '').match(/^data:((?:image\/(?:png|jpeg|webp|gif))|(?:video\/(?:mp4|webm)));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) return json(400, { error: 'Expected a base64 image (PNG/JPEG/WebP/GIF) or video (MP4/WebM) data URL.' });
      const contentType = match[1];
      const base64 = match[2];
      const isVideo = contentType.startsWith('video/');
      const max = isVideo ? VIDEO_MAX_B64 : IMAGE_MAX_B64;
      if (base64.length > max) {
        return json(400, { error: isVideo ? 'Video too large (max 12 MB). Host larger videos on Google Drive or an external URL.' : 'Image too large (max 3 MB).' });
      }
      const approxSize = Math.floor(base64.length * 3 / 4);
      const key = 'img_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      await env.MOVIEHUB_KV.put(key, base64, {
        metadata: { contentType, size: approxSize, createdAt: new Date().toISOString() }
      });
      return json(200, { url: '/api/media?key=' + key, key, contentType, size: approxSize });
    }

    if (request.method === 'DELETE') {
      const key = url.searchParams.get('key') || '';
      if (!/^[a-zA-Z0-9_-]{4,80}$/.test(key)) return json(400, { error: 'Invalid media key.' });
      const refs = collectReferencedUrls(await readCatalog(env));
      const inUse = refs.some((ref) => ref.indexOf('key=' + key) !== -1 || ref.indexOf('/' + key) !== -1);
      if (inUse) return json(409, { error: 'This file is used by an existing movie. Remove it from the movie before deleting.' });
      await env.MOVIEHUB_KV.delete(key);
      return json(200, { ok: true, key });
    }

    return json(405, { error: 'Method not allowed.' });
  } catch (err) {
    return json(400, { error: 'Storage error: ' + (err && err.message ? err.message : String(err)) });
  }
}
