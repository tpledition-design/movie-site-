/**
 * Shared movie/series catalog stored in Cloudflare D1 (strongly consistent SQL database).
 * Admin writes are protected by MOVIEHUB_ADMIN_PASSCODE (Pages secret/env var).
 * Additional server-side validation + draft/scheduled visibility filtering for public visitors.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, x-admin-passcode',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Cache-Control': 'no-store'
};

const MAX_STRINGS = {
  title: 160, description: 4000, genre: 80, category: 80, language: 80,
  country: 80, director: 160, cast: 600, ageRating: 20, quality: 40,
  source: 80, poster: 2000, backdrop: 2000, thumbnail: 2000,
  trailerUrl: 2000, downloadUrl: 2000, id: 80
};

const VALID_STATUS = ['published', 'draft', 'scheduled'];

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

function isInternalMediaUrl(s) {
  return /^(\/api\/media\?key=|\/\.netlify\/functions\/media\?key=|\/?uploads\/)/i.test(s);
}

function isAllowedUrl(value) {
  const s = String(value || '').trim();
  if (!s) return true;
  if (isInternalMediaUrl(s)) return true;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function cleanStr(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function cleanNum(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function isBool(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function validateMovie(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Expected a movie object.');
  }
  const movie = Object.assign({}, raw);
  movie.id = cleanStr(movie.id, MAX_STRINGS.id) || ('m_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
  movie.title = cleanStr(movie.title, MAX_STRINGS.title);
  if (!movie.title) throw new Error('A movie needs a title.');

  Object.keys(MAX_STRINGS).forEach((field) => {
    if (field === 'id' || field === 'title') return;
    if (movie[field] != null) movie[field] = cleanStr(movie[field], MAX_STRINGS[field]);
  });

  ['poster', 'backdrop', 'thumbnail', 'trailerUrl', 'downloadUrl'].forEach((field) => {
    if (movie[field] && !isAllowedUrl(movie[field])) throw new Error('Invalid URL in ' + field + '.');
  });

  movie.year = Math.round(cleanNum(movie.year, 1900, 2100, new Date().getFullYear()));
  movie.rating = cleanNum(movie.rating, 0, 10, 0);
  if (movie.imdbRating !== '' && movie.imdbRating != null) {
    movie.imdbRating = cleanNum(movie.imdbRating, 0, 10, null);
  } else {
    movie.imdbRating = null;
  }
  if (movie.duration !== '' && movie.duration != null) {
    movie.duration = cleanNum(movie.duration, 0, 1000, null);
  } else {
    movie.duration = null;
  }
  movie.views = Math.max(0, Math.round(cleanNum(movie.views, 0, 1000000000, 0)));
  movie.featured = isBool(movie.featured);
  movie.trending = isBool(movie.trending);
  movie.recommended = isBool(movie.recommended);
  movie.isSeries = isBool(movie.isSeries);

  const status = VALID_STATUS.includes(movie.status) ? movie.status : 'published';
  movie.status = status;
  if (status === 'scheduled') {
    const t = Date.parse(movie.publishAt || '');
    if (!Number.isFinite(t)) throw new Error('Scheduled movies need a valid publish date.');
    movie.publishAt = new Date(t).toISOString();
  } else {
    movie.publishAt = null;
  }

  // Validate multiple video sources
  const sources = Array.isArray(movie.videoSources) ? movie.videoSources.slice(0, 30) : [];
  movie.videoSources = sources.map((src, i) => {
    if (!src || typeof src !== 'object') throw new Error('Invalid video source #' + (i + 1) + '.');
    const url = cleanStr(src.url, 2000);
    if (!url || !isAllowedUrl(url)) throw new Error('Invalid URL in video source #' + (i + 1) + '.');
    return {
      id: cleanStr(src.id, 60) || ('src_' + i),
      label: cleanStr(src.label, 80) || ('Source ' + (i + 1)),
      type: cleanStr(src.type, 40) || 'external',
      url,
      isDefault: Boolean(src.isDefault),
      embedUrl: src.embedUrl ? cleanStr(src.embedUrl, 2000) : null,
      embedType: src.embedType ? cleanStr(src.embedType, 20) : null,
      requiresNewTab: isBool(src.requiresNewTab),
      fileId: src.fileId ? cleanStr(src.fileId, 120) : null
    };
  });
  if (movie.downloadUrl && !isAllowedUrl(movie.downloadUrl)) {
    throw new Error('Invalid download URL.');
  }
  const downloads = Array.isArray(movie.downloadLinks) ? movie.downloadLinks.slice(0, 20) : [];
  movie.downloadLinks = downloads.map((d, i) => {
    const url = cleanStr(d && d.url, 2000);
    if (!url || !isAllowedUrl(url)) throw new Error('Invalid download link #' + (i + 1) + '.');
    return { label: cleanStr(d && d.label, 80) || ('Download ' + (i + 1)), url };
  });

  // Validate series seasons/episodes
  if (movie.isSeries) {
    const seasons = Array.isArray(movie.seasons) ? movie.seasons.slice(0, 60) : [];
    movie.seasons = seasons.map((season, si) => {
      const eps = Array.isArray(season && season.episodes) ? season.episodes.slice(0, 300) : [];
      return {
        season: si + 1,
        name: cleanStr(season && season.name, 80) || ('Season ' + (si + 1)),
        episodes: eps.map((ep, ei) => {
          const link = cleanStr(ep && ep.link, 2000);
          if (!link || !isAllowedUrl(link)) {
            throw new Error('Invalid link in Season ' + (si + 1) + ', Episode ' + (ei + 1) + '.');
          }
          return Object.assign({}, ep, {
            number: ei + 1,
            title: cleanStr(ep && ep.title, 160) || ('Episode ' + (ei + 1)),
            link
          });
        })
      };
    });
    movie.seasonCount = movie.seasons.length;
    movie.episodeCount = movie.seasons.reduce((sum, s) => sum + s.episodes.length, 0);
  } else {
    movie.seasons = [];
    movie.seasonCount = 0;
    movie.episodeCount = 0;
  }

  // Primary link required unless video sources or series episodes exist
  const hasSources = movie.videoSources.length > 0;
  const hasEpisodes = movie.episodeCount > 0;
  if (!movie.link) {
    if (movie.isSeries) {
      if (!hasEpisodes) throw new Error('A TV series needs at least one episode link.');
      const first = movie.seasons[0].episodes[0];
      movie.link = first.link;
    } else if (hasSources) {
      const def = movie.videoSources.find((s) => s.isDefault) || movie.videoSources[0];
      movie.link = def.url;
    } else {
      throw new Error('A movie needs a video link or an uploaded video source.');
    }
  } else if (!isAllowedUrl(movie.link)) {
    throw new Error('Invalid primary video link.');
  }

  return movie;
}

function isPublicVisible(movie) {
  const status = movie.status || 'published';
  if (status === 'draft') return false;
  if (status === 'scheduled') {
    const t = Date.parse(movie.publishAt || '');
    return Number.isFinite(t) && t <= Date.now();
  }
  return true;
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
    const admin = isAdmin(request, env);

    if (request.method === 'GET') {
      const movies = await readCatalog(env);
      return json(200, { movies: admin ? movies : movies.filter(isPublicVisible), admin });
    }

    if (!admin) {
      return json(401, { error: 'Incorrect admin passcode.' });
    }

    if (request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      if (body.action === 'verify') return json(200, { ok: true });
      const movie = validateMovie(body.movie);
      const existing = await env.MOVIEHUB_DB.prepare('SELECT sort_order FROM catalog WHERE id = ?').bind(movie.id).first();
      if (existing) {
        await env.MOVIEHUB_DB.prepare('UPDATE catalog SET data = ? WHERE id = ?')
          .bind(JSON.stringify(movie), movie.id).run();
      } else {
        const min = await env.MOVIEHUB_DB.prepare('SELECT MIN(sort_order) AS min_order FROM catalog').first();
        const order = (min && typeof min.min_order === 'number') ? min.min_order - 1 : 0;
        await env.MOVIEHUB_DB.prepare('INSERT INTO catalog (id, sort_order, data) VALUES (?, ?, ?)')
          .bind(movie.id, order, JSON.stringify(movie)).run();
      }
      return json(200, { movies: await readCatalog(env) });
    }

    if (request.method === 'PUT') {
      const body = await request.json().catch(() => ({}));
      if (!Array.isArray(body.movies)) return json(400, { error: 'Expected a movies array.' });
      const movies = body.movies.map(validateMovie);
      const statements = [env.MOVIEHUB_DB.prepare('DELETE FROM catalog')];
      movies.forEach((movie, index) => {
        statements.push(
          env.MOVIEHUB_DB.prepare('INSERT INTO catalog (id, sort_order, data) VALUES (?, ?, ?)')
            .bind(String(movie.id), index, JSON.stringify(movie))
        );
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
    return json(400, { error: err && err.message ? err.message : 'Storage error.' });
  }
}
