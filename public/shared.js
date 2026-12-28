/**
 * MovieHub static helpers — no API, no server, no database.
 * All data lives in data/movies.js (default catalog) and this browser's localStorage.
 */
window.MovieHubStatic = (function () {
  'use strict';

  const CATALOG_KEY = 'moviehub_catalog';
  const REMOTE_KEY = 'moviehub_remote_catalog';
  const FAV_KEY = 'moviehub_favorites';
  const PROFILE_KEY = 'moviehub_profile';
  const EVENTS_KEY = 'moviehub_events';
  const ADMIN_KEY = 'moviehub_admin_unlocked';
  const ADMIN_PASS_KEY = 'moviehub_admin_pass';
  // Works on Cloudflare Pages (/api/*) and Netlify (/.netlify/functions/*)
  const API_BASE = (window.location.hostname.endsWith('netlify.app') || window.location.hostname === 'localhost' && window.__MOVIEHUB_NETLIFY__)
    ? '/.netlify/functions'
    : '/api';

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (e) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isImageUrl(url) {
    const s = String(url || '').trim();
    return /^(https?:\/\/|data:image\/|\.?\/?uploads\/|\/\.netlify\/functions\/media|\/api\/media)/i.test(s);
  }

  // Validates outbound links before rendering them (blocks javascript:, data:, etc.).
  function isSafeLink(url) {
    const s = String(url || '').trim();
    if (!s) return false;
    if (/^(\/api\/media\?key=|\/\.netlify\/functions\/media\?key=|\.?\/?uploads\/)/i.test(s)) return true;
    try {
      const u = new URL(s);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (e) {
      return false;
    }
  }

  // Returns validated, movie-specific download links (new array + legacy downloadUrl).
  function getDownloadLinks(movie) {
    if (!movie || typeof movie !== 'object') return [];
    const out = [];
    const seen = Object.create(null);
    const list = Array.isArray(movie.downloadLinks) ? movie.downloadLinks : [];
    list.forEach(function (d, i) {
      const url = d && d.url;
      if (!isSafeLink(url)) return;
      const clean = String(url).trim();
      if (seen[clean]) return;
      seen[clean] = true;
      out.push({
        label: String((d && d.label) || ('Download ' + (i + 1))).trim(),
        url: clean
      });
    });
    if (movie.downloadUrl && isSafeLink(movie.downloadUrl)) {
      const clean = String(movie.downloadUrl).trim();
      if (!seen[clean]) out.push({ label: 'Download', url: clean });
    }
    return out;
  }

  function moviePageUrl(movie) {
    return 'movie.html?id=' + encodeURIComponent(String((movie && movie.id) || ''));
  }

  function slugify(str) {
    return String(str || '').toLowerCase().trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  // ----------------------------
  // Catalog (base file + local overrides)
  // ----------------------------
  function getMovies() {
    const remote = readJson(REMOTE_KEY, null);
    if (Array.isArray(remote)) return remote;
    const local = readJson(CATALOG_KEY, null);
    if (Array.isArray(local)) return local;
    return Array.isArray(window.MOVIEHUB_MOVIES) ? window.MOVIEHUB_MOVIES.slice() : [];
  }

  function saveMovies(list) {
    return writeJson(CATALOG_KEY, Array.isArray(list) ? list : []);
  }

  function setRemoteCatalog(list) {
    if (!Array.isArray(list)) return false;
    writeJson(CATALOG_KEY, list); // mirror as offline fallback
    return writeJson(REMOTE_KEY, list);
  }

  function hasCustomCatalog() {
    try { return localStorage.getItem(CATALOG_KEY) !== null; } catch (e) { return false; }
  }

  function resetCatalog() {
    try {
      localStorage.removeItem(CATALOG_KEY);
      localStorage.removeItem(REMOTE_KEY);
      return true;
    } catch (e) { return false; }
  }

  function makeId() {
    return 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function downloadCatalog() {
    const movies = getMovies();
    const content =
      '/**\n' +
      ' * MovieHub movie catalog (static site - no API required).\n' +
      ' * Generated ' + new Date().toISOString() + '\n' +
      ' */\n' +
      'window.MOVIEHUB_MOVIES = ' + JSON.stringify(movies, null, 2) + ';\n';
    const blob = new Blob([content], { type: 'application/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'movies.js';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function parseCatalogFile(text, fileName) {
    if (/\.js$/i.test(fileName || '')) {
      const sandbox = { window: {} };
      const fn = new Function('window', text.replace(/^\uFEFF/, ''));
      fn(sandbox.window);
      const list = sandbox.window.MOVIEHUB_MOVIES;
      if (!Array.isArray(list)) throw new Error('The file does not contain window.MOVIEHUB_MOVIES.');
      return list;
    }
    const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.movies)) return parsed.movies;
    throw new Error('The file does not contain a movie list.');
  }

  // ----------------------------
  // Favorites & local profile
  // ----------------------------
  function getFavorites() {
    const favs = readJson(FAV_KEY, []);
    return Array.isArray(favs) ? favs : [];
  }

  function isFavorite(id) {
    return getFavorites().indexOf(id) !== -1;
  }

  function toggleFavorite(id) {
    const favs = getFavorites();
    const idx = favs.indexOf(id);
    let added;
    if (idx === -1) { favs.push(id); added = true; }
    else { favs.splice(idx, 1); added = false; }
    writeJson(FAV_KEY, favs);
    return added;
  }

  function getProfile() {
    const p = readJson(PROFILE_KEY, null);
    const profile = p && typeof p === 'object' ? p : {};
    return {
      name: String(profile.name || '').trim(),
      email: String(profile.email || '').trim().toLowerCase(),
      loggedIn: Boolean(profile.loggedIn && profile.email),
      createdAt: profile.createdAt || new Date().toISOString()
    };
  }

  function logout() {
    const p = getProfile();
    p.loggedIn = false;
    return setProfile(p);
  }

  function setProfile(profile) {
    return writeJson(PROFILE_KEY, profile);
  }

  // ----------------------------
  // Local analytics (this browser only)
  // ----------------------------
  function getEvents() {
    const ev = readJson(EVENTS_KEY, []);
    return Array.isArray(ev) ? ev : [];
  }

  function track(event, movieId, source, meta) {
    try {
      const events = getEvents();
      events.push({
        type: String(event || ''),
        movieId: movieId || null,
        source: source || null,
        meta: meta || null,
        created_at: new Date().toISOString()
      });
      // Keep the most recent 1000 events
      if (events.length > 1000) events.splice(0, events.length - 1000);
      writeJson(EVENTS_KEY, events);
    } catch (e) { /* analytics should never break the UI */ }
  }

  // ----------------------------
  // Admin passcode (client-side lock only)
  // ----------------------------
  function unlockAdmin(passcode) {
    const expected = window.MOVIEHUB_ADMIN_PASSCODE || '';
    if (!expected || String(passcode) !== expected) return false;
    try { sessionStorage.setItem(ADMIN_KEY, '1'); } catch (e) { /* ignore */ }
    return true;
  }

  function isAdmin() {
    try { return sessionStorage.getItem(ADMIN_KEY) === '1'; } catch (e) { return false; }
  }

  function lockAdmin() {
    try { sessionStorage.removeItem(ADMIN_KEY); } catch (e) { /* ignore */ }
  }

  // ----------------------------
  // Client-side link analysis (port of the old /api/analyze-link logic)
  // ----------------------------
  function analyzeLink(input) {
    let parsed;
    try {
      parsed = new URL(String(input || '').trim());
    } catch (e) {
      return { error: 'Invalid link (e.g. https://drive.google.com/...).' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { error: 'Link must start with http:// or https://.' };
    }

    const host = parsed.hostname.toLowerCase();
    const url = parsed.toString();
    const result = {
      link: url,
      source: 'Direct Link',
      embedUrl: null,
      embedType: 'external',
      requiresNewTab: true
    };

    // Google Drive
    if (host === 'drive.google.com' || host.endsWith('.drive.google.com')) {
      result.source = 'Google Drive';
      const fileMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      const openIdMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
      const fileId = fileMatch ? fileMatch[1] : (openIdMatch ? openIdMatch[1] : null);
      if (fileId) {
        result.fileId = fileId;
        result.embedUrl = 'https://drive.google.com/file/d/' + fileId + '/preview';
        result.embedType = 'iframe';
        result.requiresNewTab = false;
      }
      return result;
    }

    // Mega (blocks iframe embedding)
    if (host === 'mega.nz' || host.endsWith('.mega.nz')) {
      result.source = 'Mega';
      return result;
    }

    // YouTube
    if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
      result.source = 'YouTube';
      let videoId = null;
      if (host === 'youtu.be') {
        videoId = parsed.pathname.replace(/^\//, '').split('/')[0];
      } else if (parsed.pathname === '/watch') {
        videoId = parsed.searchParams.get('v');
      } else if (parsed.pathname.startsWith('/embed/') || parsed.pathname.startsWith('/shorts/')) {
        videoId = parsed.pathname.split('/')[2];
      }
      if (videoId && /^[a-zA-Z0-9_-]+$/.test(videoId)) {
        result.embedUrl = 'https://www.youtube.com/embed/' + videoId;
        result.embedType = 'iframe';
        result.requiresNewTab = false;
      }
      return result;
    }

    // Vimeo
    if (host === 'vimeo.com' || host === 'www.vimeo.com') {
      result.source = 'Vimeo';
      const idMatch = parsed.pathname.match(/\/(\d+)/);
      if (idMatch) {
        result.embedUrl = 'https://player.vimeo.com/video/' + idMatch[1];
        result.embedType = 'iframe';
        result.requiresNewTab = false;
      }
      return result;
    }

    // Direct video file
    if (/\.(mp4|webm|ogg|m4v)$/i.test(parsed.pathname)) {
      result.source = 'Direct Video';
      result.embedUrl = url;
      result.embedType = 'video';
      result.requiresNewTab = false;
    }

    return result;
  }

  // ----------------------------
  // Shared storage (Cloudflare Pages Functions + KV / Netlify fallback)
  // ----------------------------
  function getAdminPasscode() {
    try { return sessionStorage.getItem(ADMIN_PASS_KEY) || ''; } catch (e) { return ''; }
  }

  function setAdminPasscode(passcode) {
    try { sessionStorage.setItem(ADMIN_PASS_KEY, String(passcode || '')); } catch (e) { /* ignore */ }
    return true;
  }

  function clearAdminPasscode() {
    try { sessionStorage.removeItem(ADMIN_PASS_KEY); } catch (e) { /* ignore */ }
  }

  async function api(path, options) {
    const opts = Object.assign({ cache: 'no-store' }, options || {});
    const headers = Object.assign({}, opts.headers || {});
    const pass = getAdminPasscode();
    if (pass) headers['x-admin-passcode'] = pass;
    opts.headers = headers;
    const res = await fetch(API_BASE + path, opts);
    let data;
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok) throw new Error(data.error || ('Storage request failed (' + res.status + ').'));
    return data;
  }

  async function refreshCatalog() {
    try {
      let data = await api('/catalog');
      // Retry briefly if a transient edge response looks empty.
      if (Array.isArray(data.movies) && !data.movies.length && readJson(REMOTE_KEY, []).length) {
        for (let i = 0; i < 3; i++) {
          await new Promise((r) => setTimeout(r, 700));
          data = await api('/catalog');
          if (data.movies && data.movies.length) break;
        }
      }
      if (Array.isArray(data.movies)) {
        setRemoteCatalog(data.movies);
        return { movies: data.movies, online: true };
      }
    } catch (e) { /* fall back to local cache */ }
    return { movies: getMovies(), online: false };
  }

  async function verifyAdminPasscode(passcode) {
    try {
      await api('/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-passcode': String(passcode || '') },
        body: JSON.stringify({ action: 'verify' })
      });
      return true;
    } catch (err) {
      if (err && err.message === 'Incorrect admin passcode.') return false;
      // Functions unavailable (e.g. opened as plain local file): optional local dev passcode only
      return Boolean(window.MOVIEHUB_ADMIN_PASSCODE) && String(passcode) === window.MOVIEHUB_ADMIN_PASSCODE;
    }
  }

  async function saveRemoteMovie(movie, passcode) {
    const data = await api('/catalog', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-passcode': String(passcode || getAdminPasscode())
      },
      body: JSON.stringify({ movie: movie })
    });
    setRemoteCatalog(data.movies);
    return data.movies;
  }

  async function deleteRemoteMovie(id, passcode) {
    const data = await api('/catalog?id=' + encodeURIComponent(id), {
      method: 'DELETE',
      headers: { 'x-admin-passcode': String(passcode || getAdminPasscode()) }
    });
    setRemoteCatalog(data.movies);
    return data.movies;
  }

  async function putRemoteCatalog(movies, passcode) {
    const data = await api('/catalog', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-passcode': String(passcode || getAdminPasscode())
      },
      body: JSON.stringify({ movies: Array.isArray(movies) ? movies : [] })
    });
    setRemoteCatalog(data.movies);
    return data.movies;
  }

  async function uploadImage(dataUrl, passcode) {
    const data = await api('/media', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-passcode': String(passcode || getAdminPasscode())
      },
      body: JSON.stringify({ dataUrl: dataUrl })
    });
    return data.url;
  }

  return {
    CATALOG_KEY: CATALOG_KEY,
    REMOTE_KEY: REMOTE_KEY,
    FAV_KEY: FAV_KEY,
    PROFILE_KEY: PROFILE_KEY,
    EVENTS_KEY: EVENTS_KEY,
    escapeHtml: escapeHtml,
    isImageUrl: isImageUrl,
    isSafeLink: isSafeLink,
    getDownloadLinks: getDownloadLinks,
    moviePageUrl: moviePageUrl,
    slugify: slugify,
    getMovies: getMovies,
    saveMovies: saveMovies,
    hasCustomCatalog: hasCustomCatalog,
    resetCatalog: resetCatalog,
    makeId: makeId,
    downloadCatalog: downloadCatalog,
    parseCatalogFile: parseCatalogFile,
    setRemoteCatalog: setRemoteCatalog,
    getAdminPasscode: getAdminPasscode,
    setAdminPasscode: setAdminPasscode,
    clearAdminPasscode: clearAdminPasscode,
    refreshCatalog: refreshCatalog,
    verifyAdminPasscode: verifyAdminPasscode,
    saveRemoteMovie: saveRemoteMovie,
    deleteRemoteMovie: deleteRemoteMovie,
    putRemoteCatalog: putRemoteCatalog,
    uploadImage: uploadImage,
    getFavorites: getFavorites,
    isFavorite: isFavorite,
    toggleFavorite: toggleFavorite,
    getProfile: getProfile,
    setProfile: setProfile,
    logout: logout,
    getEvents: getEvents,
    track: track,
    unlockAdmin: unlockAdmin,
    isAdmin: isAdmin,
    lockAdmin: lockAdmin,
    analyzeLink: analyzeLink
  };
})();
