/**
 * Uploaded poster/backdrop/thumbnail images and small video files stored in Netlify Blobs.
 * Uploads/listing/deletion require MOVIEHUB_ADMIN_PASSCODE; files are publicly readable by URL.
 * Deletion is blocked while any catalog movie still references the file.
 */
import { getStore } from '@netlify/blobs';

const STORE_NAME = 'moviehub-media';
const CATALOG_STORE = 'moviehub';
const CATALOG_KEY = 'catalog';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, x-admin-passcode, Range',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS'
};

const IMAGE_MAX_B64 = 4 * 1024 * 1024;   // ~3 MB binary
const VIDEO_MAX_B64 = 16 * 1024 * 1024;  // ~12 MB binary

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function isAdmin(req) {
  const expected = String(process.env.MOVIEHUB_ADMIN_PASSCODE || '');
  const provided = String(req.headers.get('x-admin-passcode') || '');
  return Boolean(expected) && provided === expected;
}

async function readCatalog() {
  const store = getStore({ name: CATALOG_STORE, consistency: 'strong' });
  const raw = await store.get(CATALOG_KEY, { type: 'text' });
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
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

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const store = getStore({ name: STORE_NAME, consistency: 'strong' });
  const url = new URL(req.url);

  try {
    if (req.method === 'GET' && url.searchParams.get('list') === '1') {
      if (!isAdmin(req)) return json(401, { error: 'Incorrect admin passcode.' });
      const listed = await store.list();
      const blobs = Array.isArray(listed) ? listed : (listed.blobs || []);
      const items = await Promise.all(blobs.map(async (entry) => {
        const key = entry.key || entry.name;
        const metaRes = await store.getWithMetadata(key, { type: 'text' });
        const meta = (metaRes && metaRes.metadata) || {};
        return {
          key,
          url: '/.netlify/functions/media?key=' + key,
          contentType: meta.contentType || 'application/octet-stream',
          size: Number(meta.size) || Number(entry.size) || 0,
          createdAt: meta.createdAt || null,
          kind: String(meta.contentType || '').startsWith('video/') ? 'video' : 'image'
        };
      }));
      return json(200, { items });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      const key = url.searchParams.get('key') || '';
      if (!/^[a-zA-Z0-9_-]{4,80}$/.test(key)) return json(400, { error: 'Invalid media key.' });
      const entry = await store.getWithMetadata(key, { type: 'text' });
      if (!entry || !entry.data) return json(404, { error: 'Media file not found.' });
      const contentType = (entry.metadata && entry.metadata.contentType) || 'image/jpeg';
      const bytes = Uint8Array.from(Buffer.from(entry.data, 'base64'));
      return new Response(bytes, {
        status: 200,
        headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=31536000, immutable' }
      });
    }

    if (!isAdmin(req)) return json(401, { error: 'Incorrect admin passcode.' });

    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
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
      await store.set(key, base64, { metadata: { contentType, size: approxSize, createdAt: new Date().toISOString() } });
      return json(200, { url: '/.netlify/functions/media?key=' + key, key, contentType, size: approxSize });
    }

    if (req.method === 'DELETE') {
      const key = url.searchParams.get('key') || '';
      if (!/^[a-zA-Z0-9_-]{4,80}$/.test(key)) return json(400, { error: 'Invalid media key.' });
      const refs = collectReferencedUrls(await readCatalog());
      const inUse = refs.some((ref) => ref.indexOf('key=' + key) !== -1 || ref.indexOf('/' + key) !== -1);
      if (inUse) return json(409, { error: 'This file is used by an existing movie. Remove it from the movie before deleting.' });
      await store.delete(key);
      return json(200, { ok: true, key });
    }

    return json(405, { error: 'Method not allowed.' });
  } catch (err) {
    return json(400, { error: 'Storage error: ' + (err && err.message ? err.message : String(err)) });
  }
};
