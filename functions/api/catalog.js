/**
 * Shared movie/series catalog stored in Cloudflare D1 (strongly consistent SQL database).
 * Admin writes are protected by MOVIEHUB_ADMIN_PASSCODE (Pages secret/env var).
 */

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

function isAdmin(request, env) {
  const expected = String(env.MOVIEHUB_ADMIN_PASSCODE || '');
  const provided = String(request.headers.get('x-admin-passcode') || '');
  return Boolean(expected) && provided === expected;
}

async function readCatalog(env) {
  const result = await env.MOVIEHUB_DB.prepare('SELECT data FROM catalog ORDER BY sort_order ASC').all();
  const movies = [];
  for (const row of result.results || []) {
    try {
      const parsed = JSON.parse(row.data);
      if (parsed && typeof parsed === 'object') movies.push(parsed);
    } catch {
      /* skip corrupt row */
    }
  }
  return movies;
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  try {
    if (request.method === 'GET') {
      const movies = await readCatalog(env);
      return json(200, { movies, admin: isAdmin(request, env) });
    }

    if (!isAdmin(request, env)) {
      return json(401, { error: 'Incorrect admin passcode.' });
    }

    if (request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      if (body.action === 'verify') return json(200, { ok: true });
      const movie = body.movie;
      if (!movie || !movie.title || !movie.link) {
        return json(400, { error: 'A movie needs a title and a link.' });
      }
      const id = String(movie.id || '');
      if (!id) return json(400, { error: 'A movie needs an id.' });
      const existing = await env.MOVIEHUB_DB.prepare('SELECT sort_order FROM catalog WHERE id = ?').bind(id).first();
      if (existing) {
        await env.MOVIEHUB_DB.prepare('UPDATE catalog SET data = ? WHERE id = ?')
          .bind(JSON.stringify(movie), id).run();
      } else {
        const min = await env.MOVIEHUB_DB.prepare('SELECT MIN(sort_order) AS min_order FROM catalog').first();
        const order = (min && typeof min.min_order === 'number') ? min.min_order - 1 : 0;
        await env.MOVIEHUB_DB.prepare('INSERT INTO catalog (id, sort_order, data) VALUES (?, ?, ?)')
          .bind(id, order, JSON.stringify(movie)).run();
      }
      return json(200, { movies: await readCatalog(env) });
    }

    if (request.method === 'PUT') {
      const body = await request.json().catch(() => ({}));
      if (!Array.isArray(body.movies)) return json(400, { error: 'Expected a movies array.' });
      const statements = [env.MOVIEHUB_DB.prepare('DELETE FROM catalog')];
      body.movies.forEach((movie, index) => {
        if (movie && movie.id != null) {
          statements.push(
            env.MOVIEHUB_DB.prepare('INSERT INTO catalog (id, sort_order, data) VALUES (?, ?, ?)')
              .bind(String(movie.id), index, JSON.stringify(movie))
          );
        }
      });
      await env.MOVIEHUB_DB.batch(statements);
      return json(200, { movies: await readCatalog(env) });
    }

    if (request.method === 'DELETE') {
      const id = new URL(request.url).searchParams.get('id') || '';
      await env.MOVIEHUB_DB.prepare('DELETE FROM catalog WHERE id = ?').bind(id).run();
      return json(200, { movies: await readCatalog(env) });
    }

    return json(405, { error: 'Method not allowed.' });
  } catch (err) {
    return json(500, { error: 'Storage error: ' + (err && err.message ? err.message : String(err)) });
  }
}
