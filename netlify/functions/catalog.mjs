/**
 * Shared movie/series catalog stored in Netlify Blobs (serverless database).
 * No separate server required. Admin writes are protected by MOVIEHUB_ADMIN_PASSCODE.
 */
import { getStore } from '@netlify/blobs';

const STORE_NAME = 'moviehub';
const CATALOG_KEY = 'catalog';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, x-admin-passcode',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Cache-Control': 'no-store'
};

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

async function readCatalog(store) {
  const raw = await store.get(CATALOG_KEY, { type: 'text' });
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const store = getStore({ name: STORE_NAME, consistency: 'strong' });

  try {
    if (req.method === 'GET') {
      const movies = await readCatalog(store);
      return json(200, { movies, admin: isAdmin(req) });
    }

    if (!isAdmin(req)) {
      return json(401, { error: 'Incorrect admin passcode.' });
    }

    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (body.action === 'verify') return json(200, { ok: true });
      const movie = body.movie;
      if (!movie || !movie.title || !movie.link) {
        return json(400, { error: 'A movie needs a title and a link.' });
      }
      const movies = await readCatalog(store);
      const idx = movies.findIndex((m) => String(m.id) === String(movie.id));
      if (idx >= 0) movies[idx] = movie;
      else movies.unshift(movie);
      await store.set(CATALOG_KEY, JSON.stringify(movies));
      return json(200, { movies });
    }

    if (req.method === 'PUT') {
      const body = await req.json().catch(() => ({}));
      if (!Array.isArray(body.movies)) return json(400, { error: 'Expected a movies array.' });
      await store.set(CATALOG_KEY, JSON.stringify(body.movies));
      return json(200, { movies: body.movies });
    }

    if (req.method === 'DELETE') {
      const id = new URL(req.url).searchParams.get('id');
      const movies = (await readCatalog(store)).filter((m) => String(m.id) !== String(id));
      await store.set(CATALOG_KEY, JSON.stringify(movies));
      return json(200, { movies });
    }

    return json(405, { error: 'Method not allowed.' });
  } catch (err) {
    return json(500, { error: 'Storage error: ' + (err && err.message ? err.message : String(err)) });
  }
};
