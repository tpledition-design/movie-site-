/**
 * MOVIEHUB — Premium Streaming CMS
 * Admin-only controller: passcode gate, full movie/series metadata,
 * multi-image upload with previews, multi-source video & download links,
 * draft/publish/schedule workflow, library filtering/pagination/bulk actions,
 * upload history, storage usage, missing-media detection and safe deletion.
 * Reuses window.MovieHubStatic for catalog & image uploads (no duplicate upload system).
 */
(function () {
  'use strict';

  var S = window.MovieHubStatic;
  var $ = function (id) { return document.getElementById(id); };
  var ACTIVITY_KEY = 'moviehub_admin_activity';
  var UPLOAD_KEY = 'moviehub_admin_uploads';
  var TOAST_MS = 4200;
  var PAGE_SIZE = 10;
  var API_BASE = (window.location.hostname.endsWith('netlify.app') ||
    (window.location.hostname === 'localhost' && window.__MOVIEHUB_NETLIFY__))
    ? '/.netlify/functions' : '/api';

  var VIEW_TITLES = {
    overview: 'Overview', upload: 'Add / Edit Content', library: 'Movie Library',
    media: 'Media & Uploads', activity: 'Activity & History', settings: 'Storage & Backup'
  };

  var onlineStorage = true;
  var catalog = [];
  var mediaItems = [];
  var editingId = null;
  var editingCreatedAt = null;
  var selectedIds = {};
  var builderSeasons = [];
  var builderSources = [];
  var builderDownloads = [];
  var imageState = {
    poster: { url: '', pending: '' },
    backdrop: { url: '', pending: '' },
    thumbnail: { url: '', pending: '' }
  };
  var currentPage = 1;
  var currentView = 'overview';
  var confirmResolver = null;

  function escapeHtml(str) { return S.escapeHtml(str); }

  function readJson(key, fallback) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }
    catch (e) { return fallback; }
  }
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }

  function toast(message, type) {
    var stack = $('toastStack');
    if (!stack) return;
    var el = document.createElement('div');
    el.className = 'toast' + (type ? ' ' + type : '');
    el.textContent = message;
    stack.appendChild(el);
    window.setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, TOAST_MS);
  }

  function showAlert(containerId, type, message) {
    var el = $(containerId);
    if (el) el.innerHTML = '<div class="cms-alert ' + type + '">' + escapeHtml(message) + '</div>';
  }
  function clearAlert(containerId) { var el = $(containerId); if (el) el.innerHTML = ''; }

  function logActivity(action, detail) {
    var list = readJson(ACTIVITY_KEY, []);
    if (!Array.isArray(list)) list = [];
    list.unshift({ action: action, detail: String(detail || ''), at: new Date().toISOString() });
    writeJson(ACTIVITY_KEY, list.slice(0, 40));
    renderActivity();
  }

  function logUpload(name, kind, status, detail) {
    var list = readJson(UPLOAD_KEY, []);
    if (!Array.isArray(list)) list = [];
    list.unshift({ name: name, kind: kind, status: status, detail: String(detail || ''), at: new Date().toISOString() });
    writeJson(UPLOAD_KEY, list.slice(0, 40));
    renderUploadHistory();
  }

  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function formatDate(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function statusOf(movie) {
    return movie && movie.status ? String(movie.status) : 'published';
  }

  // ----------------------------
  // Confirmation modal (replaces native confirm)
  // ----------------------------
  function confirmDialog(title, message, okLabel) {
    return new Promise(function (resolve) {
      $('confirmTitle').textContent = title || 'Confirm Action';
      $('confirmMessage').textContent = message || '';
      $('confirmOkBtn').textContent = okLabel || 'Confirm';
      $('confirmModal').hidden = false;
      confirmResolver = resolve;
    });
  }
  function closeConfirm(result) {
    $('confirmModal').hidden = true;
    var fn = confirmResolver;
    confirmResolver = null;
    if (fn) fn(result);
  }
  $('confirmCancelBtn').addEventListener('click', function () { closeConfirm(false); });
  $('confirmOkBtn').addEventListener('click', function () { closeConfirm(true); });
  $('confirmModal').addEventListener('click', function (e) { if (e.target === $('confirmModal')) closeConfirm(false); });

  // ----------------------------
  // Navigation
  // ----------------------------
  function switchView(view) {
    if (!VIEW_TITLES[view]) return;
    currentView = view;
    $('pageTitle').textContent = VIEW_TITLES[view];
    $('crumbLabel').textContent = VIEW_TITLES[view];
    document.querySelectorAll('.cms-nav-item').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-view') === view);
    });
    document.querySelectorAll('[data-view-panel]').forEach(function (panel) {
      panel.classList.toggle('active', panel.getAttribute('data-view-panel') === view);
    });
    $('cmsSidebar').classList.remove('open');
    if (view === 'media' && S.isAdmin() && onlineStorage) loadMediaList();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  $('cmsNav').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-view]');
    if (btn) switchView(btn.getAttribute('data-view'));
  });
  $('menuToggleBtn').addEventListener('click', function () { $('cmsSidebar').classList.toggle('open'); });
  document.addEventListener('click', function (e) {
    var go = e.target.closest('[data-go]');
    if (go) switchView(go.getAttribute('data-go'));
  });
  $('quickAddBtn').addEventListener('click', function () {
    if (editingId) exitEditMode();
    switchView('upload');
    $('formPanelTitle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // ----------------------------
  // Login / session
  // ----------------------------
  function setLoggedIn(loggedIn) {
    $('loginPanel').hidden = loggedIn;
    $('dashboard').hidden = !loggedIn;
    $('logoutBtn').hidden = !loggedIn;
    $('refreshBtn').hidden = !loggedIn;
    $('quickAddBtn').hidden = !loggedIn;
    $('viewSiteLink').hidden = !loggedIn;
    if (loggedIn) loadMovies();
  }

  $('loginForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    clearAlert('loginAlert');
    $('loginBtn').disabled = true;
    $('loginBtn').textContent = 'Checking...';
    try {
      var passcode = $('password').value;
      var ok = await S.verifyAdminPasscode(passcode);
      if (!ok) throw new Error('Incorrect passcode.');
      S.setAdminPasscode(passcode);
      S.unlockAdmin(passcode);
      $('password').value = '';
      var check = await S.refreshCatalog();
      onlineStorage = Boolean(check && check.online);
      setLoggedIn(true);
      await loadMovies(false);
      await loadMediaList();
      toast('Welcome to the MOVIEHUB CMS.', 'success');
    } catch (err) {
      showAlert('loginAlert', 'error', err.message);
    } finally {
      $('loginBtn').disabled = false;
      $('loginBtn').textContent = 'Unlock Dashboard';
    }
  });

  $('logoutBtn').addEventListener('click', function () {
    S.lockAdmin();
    S.clearAdminPasscode();
    exitEditMode();
    setLoggedIn(false);
    toast('Admin locked.');
  });

  $('refreshBtn').addEventListener('click', async function () {
    $('refreshBtn').disabled = true;
    try {
      var res = await S.refreshCatalog();
      onlineStorage = Boolean(res && res.online);
      await loadMovies(false);
      await loadMediaList();
      toast(onlineStorage ? 'Catalog refreshed from shared storage.' : 'Shared storage unreachable; showing local cache.', onlineStorage ? 'success' : 'error');
    } finally {
      $('refreshBtn').disabled = false;
    }
  });

  function renderLocalStatus() {
    $('localStatus').hidden = onlineStorage;
    $('storagePill').classList.toggle('offline', !onlineStorage);
    $('storagePillText').textContent = onlineStorage ? 'Shared storage · Live' : 'Local-only mode';
    if (!onlineStorage) {
      $('statusTitle').textContent = 'Shared storage unavailable';
      $('statusText').textContent = 'Running in local-only mode (storage API not reachable). Changes stay in this browser until served with Cloudflare Pages / Netlify Functions.';
    }
    var barPct = Math.min(100, Math.max(2, Math.round((JSON.stringify(catalog).length / (5 * 1024 * 1024)) * 100)));
    $('sidebarStorageText').textContent = onlineStorage ? 'D1 / KV or Blobs connected' : 'Browser cache only';
    $('sidebarStorageBar').style.width = barPct + '%';
  }

  // ----------------------------
  // Media API helpers (reuse shared passcode + endpoint)
  // ----------------------------
  async function mediaApi(path, options) {
    var opts = Object.assign({ cache: 'no-store' }, options || {});
    var headers = Object.assign({}, opts.headers || {});
    var pass = S.getAdminPasscode();
    if (pass) headers['x-admin-passcode'] = pass;
    opts.headers = headers;
    var res = await fetch(API_BASE + '/media' + path, opts);
    var data = {};
    try { data = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok) throw new Error(data.error || ('Media request failed (' + res.status + ').'));
    return data;
  }

  async function reconcileReferencedMedia() {
    var missing = getMissingMedia();
    if (!missing.length) return;
    var checked = {};
    for (var i = 0; i < missing.length; i++) {
      var key = mediaKeyFromUrl(missing[i].url);
      if (!key || checked[key]) continue;
      checked[key] = true;
      try {
        var res = await fetch(API_BASE + '/media?key=' + encodeURIComponent(key), { cache: 'no-store' });
        if (res.ok) {
          var contentType = res.headers.get('content-type') || 'application/octet-stream';
          var size = Number(res.headers.get('content-length')) || 0;
          if (res.body && res.body.cancel) await res.body.cancel();
          mediaItems.push({
            key: key,
            url: API_BASE + '/media?key=' + key,
            contentType: contentType,
            size: size,
            createdAt: null,
            kind: contentType.indexOf('video/') === 0 ? 'video' : 'image'
          });
        }
      } catch (e) { /* keep as missing if lookup fails */ }
    }
  }

  async function loadMediaList() {
    if (!onlineStorage) { mediaItems = []; renderMedia(); renderStorage(); return; }
    for (var attempt = 0; attempt < 3; attempt++) {
      try {
        var data = await mediaApi('?list=1');
        mediaItems = Array.isArray(data.items) ? data.items : [];
        // Cloudflare KV list() is eventually consistent: retry briefly if freshly
        // uploaded files referenced by the catalog are not listed yet.
        if (!mediaItems.length && getMissingMedia().length && attempt < 2) {
          await new Promise(function (r) { window.setTimeout(r, 600); });
          continue;
        }
      } catch (e) {
        mediaItems = [];
        break;
      }
      break;
    }
    await reconcileReferencedMedia();
    renderMedia();
    renderStorage();
  }

  function mediaKeyFromUrl(url) {
    var m = String(url || '').match(/(?:key=)([a-zA-Z0-9_-]{4,80})/);
    return m ? m[1] : null;
  }

  function collectCatalogMediaRefs() {
    var refs = [];
    catalog.forEach(function (m) {
      ['poster', 'backdrop', 'thumbnail', 'link', 'trailerUrl', 'downloadUrl'].forEach(function (f) {
        if (m[f]) refs.push({ url: String(m[f]), title: m.title, field: f });
      });
      (m.videoSources || []).forEach(function (s) { if (s && s.url) refs.push({ url: String(s.url), title: m.title, field: 'video source' }); });
      (m.downloadLinks || []).forEach(function (d) { if (d && d.url) refs.push({ url: String(d.url), title: m.title, field: 'download' }); });
      (m.seasons || []).forEach(function (season) {
        (season.episodes || []).forEach(function (ep) { if (ep && ep.link) refs.push({ url: String(ep.link), title: m.title, field: 'episode' }); });
      });
    });
    return refs;
  }

  function getMissingMedia() {
    var keys = {};
    mediaItems.forEach(function (it) { keys[it.key] = true; });
    return collectCatalogMediaRefs().filter(function (ref) {
      var key = mediaKeyFromUrl(ref.url);
      return key && !keys[key];
    });
  }

  function getInUseKeys() {
    var used = {};
    collectCatalogMediaRefs().forEach(function (ref) {
      var key = mediaKeyFromUrl(ref.url);
      if (key) used[key] = ref.title;
    });
    return used;
  }

  // ----------------------------
  // Link validation & preview
  // ----------------------------
  function isAllowedUrl(s) {
    var v = String(s || '').trim();
    if (!v) return true;
    if (/^(\/api\/media\?key=|\/\.netlify\/functions\/media\?key=|\/?uploads\/)/i.test(v)) return true;
    return /^https?:\/\//i.test(v);
  }

  function analyzeVideoUrl(url) {
    var v = String(url || '').trim();
    if (!v) return { error: 'Enter a video link.' };
    if (/^(\/api\/media\?key=|\/\.netlify\/functions\/media\?key=)/i.test(v)) {
      return { link: v, source: 'Uploaded Video', embedUrl: v, embedType: 'video', requiresNewTab: false, fileId: null };
    }
    if (/^uploads\//i.test(v)) {
      return { link: v, source: 'Uploaded Video', embedUrl: v, embedType: 'video', requiresNewTab: false, fileId: null };
    }
    return S.analyzeLink(v);
  }

  function linkPreviewHtml(info) {
    if (info.error) return '<span style="color:var(--cms-red);">' + escapeHtml(info.error) + '</span>';
    var mode = info.embedType === 'iframe' || info.embedType === 'video'
      ? 'Plays inside the site'
      : 'Opens on ' + info.source + ' (external)';
    return '<span>Source: <strong>' + escapeHtml(info.source) + '</strong></span>' +
      '<span>· ' + escapeHtml(mode) + '</span>' +
      '<a class="cms-btn cms-btn-ghost cms-btn-sm" href="' + escapeHtml(info.link) + '" target="_blank" rel="noopener noreferrer">Test Link ↗</a>';
  }

  function renderLinkPreview(url, targetId) {
    var el = $(targetId);
    if (!el) return null;
    var v = String(url || '').trim();
    if (!v) { el.innerHTML = ''; return null; }
    var info = analyzeVideoUrl(v);
    el.innerHTML = linkPreviewHtml(info);
    return info;
  }

  var timers = {};
  ['link', 'trailerLink'].forEach(function (id) {
    var previewId = id === 'link' ? 'linkPreview' : 'trailerPreview';
    $(id).addEventListener('input', function () {
      window.clearTimeout(timers[id]);
      timers[id] = window.setTimeout(function () { renderLinkPreview($(id).value, previewId); }, 250);
    });
  });

  // ----------------------------
  // Progress bar helper
  // ----------------------------
  function setProgress(boxId, label, pct, state) {
    var box = $(boxId);
    if (!box) return;
    box.hidden = false;
    var color = state === 'error' ? 'var(--cms-red)' : (state === 'done' ? 'var(--cms-green)' : 'linear-gradient(90deg, #c99a3e, #e8c36a)');
    box.innerHTML = '<div style="display:flex;justify-content:space-between;gap:8px;">' +
      '<span>' + escapeHtml(label) + '</span><span>' + Math.round(pct) + '%</span></div>' +
      '<div class="cms-progress-track"><span style="width:' + Math.max(0, Math.min(100, pct)) + '%;background:' + color + ';"></span></div>';
  }

  function clearProgress(boxId) {
    var box = $(boxId);
    if (box) { box.hidden = true; box.innerHTML = ''; }
  }

  function readFileAsDataUrl(file, onProgress) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onprogress = function (e) {
        if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 70));
      };
      reader.onload = function () { resolve(String(reader.result)); };
      reader.onerror = function () { reject(new Error('Could not read file.')); };
      reader.readAsDataURL(file);
    });
  }

  function compressImageDataUrl(rawDataUrl, onProgress) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        try {
          var maxSide = 1200;
          var scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          var canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round((img.width || 1) * scale));
          canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          var out = canvas.toDataURL('image/jpeg', 0.82);
          if (onProgress) onProgress(100);
          resolve(out);
        } catch (e) {
          if (onProgress) onProgress(100);
          resolve(rawDataUrl);
        }
      };
      img.onerror = function () { resolve(rawDataUrl); };
      img.src = rawDataUrl;
    });
  }

  function normalizeImageUrl(url, label) {
    var v = String(url || '').trim();
    if (!v) return '';
    if (!isAllowedUrl(v)) throw new Error(label + ' must be an https:// URL or an uploaded media path.');
    return v;
  }

  // ----------------------------
  // Image slots (poster / backdrop / thumbnail)
  // ----------------------------
  function renderImageSlot(field) {
    var box = $(field + 'PreviewBox');
    var display = imageState[field].pending || imageState[field].url;
    box.innerHTML = '';
    if (display) {
      var img = document.createElement('img');
      img.alt = field + ' preview';
      img.addEventListener('error', function () {
        if (img.parentNode === box) {
          box.innerHTML = '<span class="empty-label">Preview unavailable</span>';
        }
      });
      img.src = display;
      box.appendChild(img);
    } else {
      box.innerHTML = '<span class="empty-label">No ' + escapeHtml(field) + ' selected</span>';
    }
    $(field).value = String(imageState[field].url || '').startsWith('data:') ? '' : (imageState[field].url || '');
  }

  ['poster', 'backdrop', 'thumbnail'].forEach(function (field) {
    var input = $(field);
    var fileInput = $(field + 'File');
    var progressId = field + 'Progress';

    input.addEventListener('input', function () {
      imageState[field].url = input.value.trim();
      imageState[field].pending = '';
      fileInput.value = '';
      renderImageSlot(field);
    });

    fileInput.addEventListener('change', async function () {
      var file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
        toast('Please choose a PNG, JPEG, WebP or GIF image.', 'error');
        fileInput.value = '';
        return;
      }
      try {
        setProgress(progressId, 'Preparing ' + field + '...', 5, 'busy');
        var raw = await readFileAsDataUrl(file, function (p) { setProgress(progressId, 'Reading ' + file.name, p * 0.7, 'busy'); });
        var compressed = await compressImageDataUrl(raw, function () { setProgress(progressId, 'Optimizing ' + field + '...', 85, 'busy'); });
        imageState[field].pending = compressed;
        imageState[field].url = '';
        input.value = '';
        renderImageSlot(field);
        setProgress(progressId, 'Ready to save: ' + file.name + ' (' + formatBytes(compressed.length * 3 / 4) + ')', 100, 'done');
        logUpload(file.name, field, 'ready', 'Optimized image ready to save');
      } catch (err) {
        setProgress(progressId, 'Failed: ' + err.message, 100, 'error');
        logUpload(file.name, field, 'failed', err.message);
        toast(field + ' could not be read: ' + err.message, 'error');
      }
    });

    document.querySelectorAll('[data-remove-image="' + field + '"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        imageState[field] = { url: '', pending: '' };
        fileInput.value = '';
        input.value = '';
        renderImageSlot(field);
        clearProgress(progressId);
        toast(field.charAt(0).toUpperCase() + field.slice(1) + ' removed.');
      });
    });
  });

  async function uploadPendingImages() {
    var result = {};
    var labels = { poster: 'Poster URL', backdrop: 'Backdrop URL', thumbnail: 'Thumbnail URL' };
    var fields = ['poster', 'backdrop', 'thumbnail'];
    for (var i = 0; i < fields.length; i++) {
      var field = fields[i];
      var state = imageState[field];
      var url = normalizeImageUrl($(field).value, labels[field]);
      var progressId = field + 'Progress';
      if (state.pending) {
        if (!onlineStorage) {
          result[field] = state.pending;
          setProgress(progressId, 'Local-only mode: kept in this browser', 100, 'done');
          continue;
        }
        try {
          setProgress(progressId, 'Uploading ' + field + ' to shared storage...', 40, 'busy');
          var uploaded = await S.uploadImage(state.pending, S.getAdminPasscode());
          result[field] = uploaded;
          state.url = uploaded;
          state.pending = '';
          $(field).value = uploaded;
          renderImageSlot(field);
          setProgress(progressId, 'Uploaded ' + field + ' ✓', 100, 'done');
          logUpload(field + ' image', field, 'success', uploaded);
        } catch (err) {
          setProgress(progressId, 'Upload failed: ' + err.message, 100, 'error');
          logUpload(field + ' image', field, 'failed', err.message);
          throw new Error(field.charAt(0).toUpperCase() + field.slice(1) + ' upload failed: ' + err.message);
        }
      } else {
        result[field] = url;
      }
    }
    return result;
  }

  // ----------------------------
  // Video sources repeater
  // ----------------------------
  function blankSource(index, defaultFlag) {
    return { id: 'src_' + Date.now().toString(36) + '_' + index, label: 'Source ' + (index + 1), type: 'google_drive', url: '', isDefault: Boolean(defaultFlag) };
  }

  function renderSources() {
    var box = $('videoSourcesContainer');
    if (!builderSources.length) {
      box.innerHTML = '<div class="cms-empty">No extra video sources yet. Add Google Drive, Mega, external streaming URLs or upload a small video file.</div>';
      return;
    }
    box.innerHTML = builderSources.map(function (src, i) {
      var info = src.url ? analyzeVideoUrl(src.url) : null;
      var statusClass = !info ? '' : (info.error ? 'bad' : 'ok');
      var statusText = !info ? '' : (info.error ? info.error : (info.source + ' · ' + (info.requiresNewTab ? 'external' : 'in-site playback')));
      return '<div class="cms-source-row" data-source-row="' + i + '">' +
        '<select class="src-type" data-source-field="type" data-index="' + i + '" aria-label="Source type">' +
          ['google_drive', 'mega', 'external', 'upload', 'direct'].map(function (t) {
            var label = { google_drive: 'Google Drive', mega: 'Mega', external: 'External Stream', upload: 'Uploaded Video', direct: 'Direct Link' }[t];
            return '<option value="' + t + '"' + (src.type === t ? ' selected' : '') + '>' + label + '</option>';
          }).join('') +
        '</select>' +
        '<input type="url" class="src-url" data-source-field="url" data-index="' + i + '" value="' + escapeHtml(src.url) + '" placeholder="https://drive.google.com/file/d/... or /api/media?key=..." />' +
        '<input type="text" class="src-label" data-source-field="label" data-index="' + i + '" value="' + escapeHtml(src.label) + '" placeholder="Label" maxlength="80" style="max-width:130px;" />' +
        '<button type="button" class="cms-btn cms-btn-danger cms-btn-sm" data-remove-source="' + i + '" title="Remove source">×</button>' +
        '<div class="cms-source-status ' + statusClass + '" data-source-status="' + i + '">' + escapeHtml(statusText) + '</div>' +
        '<div class="cms-image-actions" style="grid-column:1 / -1;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
          '<label class="cms-file-label">Upload Video (MP4/WebM, max 12 MB)<input type="file" accept="video/mp4,video/webm" data-upload-source="' + i + '" /></label>' +
          '<label class="cms-check-row" style="font-size:0.76rem;"><input type="radio" name="defaultSource" value="' + i + '"' + (src.isDefault ? ' checked' : '') + ' /> Default source</label>' +
          (src.url ? '<a class="cms-btn cms-btn-ghost cms-btn-sm" href="' + escapeHtml(src.url) + '" target="_blank" rel="noopener noreferrer">Test ↗</a>' : '') +
        '</div>' +
      '</div>';
    }).join('');
  }

  $('addSourceBtn').addEventListener('click', function () {
    builderSources.push(blankSource(builderSources.length, builderSources.length === 0));
    renderSources();
  });

  $('videoSourcesContainer').addEventListener('input', function (e) {
    var field = e.target.getAttribute('data-source-field');
    var idx = Number(e.target.getAttribute('data-index'));
    if (field == null || !builderSources[idx]) return;
    builderSources[idx][field] = e.target.value;
    if (field === 'url') {
      var info = analyzeVideoUrl(e.target.value);
      var status = $('videoSourcesContainer').querySelector('[data-source-status="' + idx + '"]');
      if (status) {
        status.className = 'cms-source-status ' + (e.target.value.trim() ? (info.error ? 'bad' : 'ok') : '');
        status.textContent = e.target.value.trim() ? (info.error ? info.error : (info.source + ' · ' + (info.requiresNewTab ? 'external' : 'in-site playback'))) : '';
      }
    }
  });

  $('videoSourcesContainer').addEventListener('change', function (e) {
    if (e.target.name === 'defaultSource') {
      var idx = Number(e.target.value);
      builderSources.forEach(function (s, i) { s.isDefault = (i === idx); });
    }
    var uploadIdx = e.target.getAttribute('data-upload-source');
    if (uploadIdx != null) handleVideoUpload(Number(uploadIdx), e.target);
  });

  $('videoSourcesContainer').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-remove-source]');
    if (!btn) return;
    var idx = Number(btn.getAttribute('data-remove-source'));
    builderSources.splice(idx, 1);
    if (builderSources.length && !builderSources.some(function (s) { return s.isDefault; })) builderSources[0].isDefault = true;
    renderSources();
  });

  async function handleVideoUpload(index, input) {
    var file = input.files && input.files[0];
    if (!file || !builderSources[index]) return;
    if (!/^video\/(mp4|webm)$/i.test(file.type)) {
      toast('Only MP4 and WebM video files are supported.', 'error');
      input.value = '';
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      toast('Video exceeds 12 MB. Upload larger movies to Google Drive and paste the link instead.', 'error');
      input.value = '';
      return;
    }
    if (!onlineStorage) {
      toast('Shared storage unavailable: use an external streaming URL in local-only mode.', 'error');
      input.value = '';
      return;
    }
    try {
      setProgress('videoProgress', 'Reading ' + file.name + '...', 5, 'busy');
      var dataUrl = await readFileAsDataUrl(file, function (p) { setProgress('videoProgress', 'Reading ' + file.name, Math.round(p * 0.6), 'busy'); });
      setProgress('videoProgress', 'Uploading video to shared storage...', 70, 'busy');
      var url = await S.uploadImage(dataUrl, S.getAdminPasscode());
      builderSources[index].url = url;
      builderSources[index].type = 'upload';
      builderSources[index].label = file.name.slice(0, 80);
      logUpload(file.name, 'video', 'success', url);
      renderSources();
      setProgress('videoProgress', 'Uploaded ' + file.name + ' ✓ (' + formatBytes(file.size) + ')', 100, 'done');
      toast('Video uploaded to shared storage.', 'success');
      await loadMediaList();
    } catch (err) {
      setProgress('videoProgress', 'Video upload failed: ' + err.message, 100, 'error');
      logUpload(file.name, 'video', 'failed', err.message);
      toast('Video upload failed: ' + err.message, 'error');
    }
    input.value = '';
  }

  // ----------------------------
  // Download links repeater
  // ----------------------------
  function renderDownloads() {
    var box = $('downloadLinksContainer');
    if (!builderDownloads.length) builderDownloads.push({ label: 'Download', url: '' });
    box.innerHTML = builderDownloads.map(function (d, i) {
      return '<div class="cms-download-row" data-download-row="' + i + '">' +
        '<input type="text" class="dl-label" data-download-field="label" data-index="' + i + '" value="' + escapeHtml(d.label) + '" placeholder="Label (e.g. 1080p)" maxlength="80" />' +
        '<input type="url" class="dl-url" data-download-field="url" data-index="' + i + '" value="' + escapeHtml(d.url) + '" placeholder="https://drive.google.com/... or Mega or direct .mp4" />' +
        '<button type="button" class="cms-btn cms-btn-danger cms-btn-sm" data-remove-download="' + i + '" aria-label="Remove download link">×</button>' +
      '</div>';
    }).join('');
  }

  $('addDownloadBtn').addEventListener('click', function () {
    builderDownloads.push({ label: 'Download ' + (builderDownloads.length + 1), url: '' });
    renderDownloads();
  });
  $('downloadLinksContainer').addEventListener('input', function (e) {
    var field = e.target.getAttribute('data-download-field');
    var idx = Number(e.target.getAttribute('data-index'));
    if (field != null && builderDownloads[idx]) builderDownloads[idx][field] = e.target.value;
  });
  $('downloadLinksContainer').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-remove-download]');
    if (!btn) return;
    builderDownloads.splice(Number(btn.getAttribute('data-remove-download')), 1);
    renderDownloads();
  });

  // ----------------------------
  // Publishing tab
  // ----------------------------
  $('status').addEventListener('change', function () {
    $('publishAtField').hidden = $('status').value !== 'scheduled';
    updateSaveButtonLabel();
  });

  // Form tabs
  $('formTabs').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-form-tab]');
    if (!btn) return;
    var tab = btn.getAttribute('data-form-tab');
    document.querySelectorAll('.cms-tab').forEach(function (b) { b.classList.toggle('active', b === btn); });
    document.querySelectorAll('[data-form-pane]').forEach(function (p) {
      p.classList.toggle('active', p.getAttribute('data-form-pane') === tab);
    });
  });

  // ----------------------------
  // Seasons & Episodes builder (preserved)
  // ----------------------------
  function blankSeason(number) {
    return { name: 'Season ' + number, episodes: [{ number: 1, title: 'Episode 1', link: '' }] };
  }

  function updateSaveButtonLabel() {
    var noun = $('contentType').value === 'series' ? 'TV Series' : 'Movie';
    var status = $('status').value;
    var label = editingId
      ? 'Save ' + noun + ' Changes'
      : (status === 'draft' ? 'Save Draft' : (status === 'scheduled' ? 'Schedule ' + noun : 'Publish ' + noun));
    $('saveBtn').textContent = editingId ? 'Save Changes' : (status === 'draft' ? 'Save as Draft' : (status === 'scheduled' ? 'Schedule Publication' : 'Publish ' + noun));
    $('publishSubmitBtn').textContent = label;
  }

  function setContentType() {
    var isSeries = $('contentType').value === 'series';
    $('movieLinkField').hidden = isSeries;
    $('seriesBuilder').hidden = !isSeries;
    if (isSeries && !builderSeasons.length) {
      builderSeasons = [blankSeason(1)];
      renderSeasons();
    }
    $('linkPreview').innerHTML = '';
    updateSaveButtonLabel();
  }

  function syncSeasonsFromDom() {
    document.querySelectorAll('#seasonsContainer .season-block').forEach(function (block, si) {
      if (!builderSeasons[si]) return;
      var nameInput = block.querySelector('.season-name');
      if (nameInput) builderSeasons[si].name = nameInput.value;
      builderSeasons[si].episodes = Array.prototype.slice.call(block.querySelectorAll('.episode-edit-row')).map(function (row, ei) {
        return {
          number: ei + 1,
          title: row.querySelector('.episode-title-input').value,
          link: row.querySelector('.episode-link-input').value
        };
      });
    });
  }

  function renderSeasons() {
    $('seasonsContainer').innerHTML = builderSeasons.map(function (season, si) {
      var epList = Array.isArray(season.episodes) && season.episodes.length
        ? season.episodes : [{ number: 1, title: 'Episode 1', link: '' }];
      return '<div class="season-block" data-season="' + si + '">' +
        '<div class="season-block-head">' +
          '<div class="season-num">Season ' + (si + 1) + '</div>' +
          '<input type="text" class="season-name" value="' + escapeHtml(season.name) + '" placeholder="Season name (optional)" maxlength="80" />' +
          (builderSeasons.length > 1 ? '<button type="button" class="cms-btn cms-btn-danger cms-btn-sm" data-remove-season="' + si + '">Remove Season</button>' : '') +
        '</div>' +
        '<div class="episode-edit-list">' +
          epList.map(function (ep, ei) {
            return '<div class="episode-edit-row" data-episode="' + ei + '">' +
              '<span class="episode-edit-num">EP ' + (ei + 1) + '</span>' +
              '<input type="text" class="episode-title-input" value="' + escapeHtml(ep.title) + '" placeholder="Episode ' + (ei + 1) + ' title" maxlength="160" />' +
              '<input type="url" class="episode-link-input" value="' + escapeHtml(ep.link) + '" placeholder="https://drive.google.com/file/d/... or Mega / YouTube link" />' +
              '<button type="button" class="cms-btn cms-btn-danger cms-btn-sm" data-remove-episode="' + ei + '" title="Remove episode">×</button>' +
            '</div>';
          }).join('') +
        '</div>' +
        '<div class="season-actions">' +
          '<button type="button" class="cms-btn cms-btn-ghost cms-btn-sm" data-add-episode="' + si + '">+ Add Episode</button>' +
          '<button type="button" class="cms-btn cms-btn-ghost cms-btn-sm" data-toggle-bulk="' + si + '">Paste Multiple Links</button>' +
        '</div>' +
        '<div class="bulk-links" data-bulk-box="' + si + '" hidden>' +
          '<textarea class="bulk-links-input" rows="4" placeholder="Paste one episode link per line..."></textarea>' +
          '<p class="cms-hint">Each line becomes a new episode in Season ' + (si + 1) + '.</p>' +
          '<div class="form-actions" style="margin-top:8px;">' +
            '<button type="button" class="cms-btn cms-btn-gold cms-btn-sm" data-add-bulk="' + si + '">Add These Episodes</button>' +
          '</div>' +
          '<div class="bulk-alert"></div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function normalizeSeasonEpisodes(season, index) {
    var episodes = [];
    var seenLinks = {};
    (season.episodes || []).forEach(function (ep, ei) {
      var raw = String(ep.link || '').trim();
      if (!raw) return;
      var info = analyzeVideoUrl(raw);
      if (info.error) throw new Error('Season ' + (index + 1) + ', Episode ' + (ei + 1) + ': ' + info.error);
      if (seenLinks[info.link]) return;
      seenLinks[info.link] = true;
      episodes.push({
        number: episodes.length + 1,
        title: String(ep.title || '').trim() || ('Episode ' + (episodes.length + 1)),
        link: info.link,
        source: info.source,
        embedUrl: info.embedUrl,
        embedType: info.embedType,
        requiresNewTab: info.requiresNewTab,
        fileId: info.fileId || null
      });
    });
    return {
      season: index + 1,
      name: String(season.name || '').trim() || ('Season ' + (index + 1)),
      episodes: episodes
    };
  }

  $('contentType').addEventListener('change', setContentType);
  $('addSeasonBtn').addEventListener('click', function () {
    syncSeasonsFromDom();
    builderSeasons.push(blankSeason(builderSeasons.length + 1));
    renderSeasons();
  });

  $('seasonsContainer').addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-add-episode')) {
      syncSeasonsFromDom();
      var si = Number(btn.getAttribute('data-add-episode'));
      var list = builderSeasons[si].episodes;
      list.push({ number: list.length + 1, title: 'Episode ' + (list.length + 1), link: '' });
      renderSeasons();
      return;
    }
    if (btn.hasAttribute('data-remove-episode')) {
      syncSeasonsFromDom();
      var si2 = Number(btn.closest('.season-block').getAttribute('data-season'));
      var ei2 = Number(btn.getAttribute('data-remove-episode'));
      builderSeasons[si2].episodes.splice(ei2, 1);
      if (!builderSeasons[si2].episodes.length) builderSeasons[si2].episodes.push({ number: 1, title: 'Episode 1', link: '' });
      renderSeasons();
      return;
    }
    if (btn.hasAttribute('data-remove-season')) {
      syncSeasonsFromDom();
      builderSeasons.splice(Number(btn.getAttribute('data-remove-season')), 1);
      renderSeasons();
      return;
    }
    if (btn.hasAttribute('data-toggle-bulk')) {
      var box = $('seasonsContainer').querySelector('[data-bulk-box="' + btn.getAttribute('data-toggle-bulk') + '"]');
      if (box) box.hidden = !box.hidden;
      return;
    }
    if (btn.hasAttribute('data-add-bulk')) {
      var idx = Number(btn.getAttribute('data-add-bulk'));
      var block = $('seasonsContainer').querySelector('[data-season="' + idx + '"]');
      var textarea = block ? block.querySelector('.bulk-links-input') : null;
      var alertBox = block ? block.querySelector('.bulk-alert') : null;
      var lines = textarea ? textarea.value.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean) : [];
      if (!lines.length) {
        if (alertBox) alertBox.innerHTML = '<div class="cms-alert error">Paste at least one link (one per line).</div>';
        return;
      }
      syncSeasonsFromDom();
      var bad = 0;
      var added = 0;
      var list2 = builderSeasons[idx].episodes;
      if (list2.length === 1 && !String(list2[0].link || '').trim()) list2 = builderSeasons[idx].episodes = [];
      lines.forEach(function (line) {
        var info = analyzeVideoUrl(line);
        if (info.error) { bad++; return; }
        list2.push({ number: list2.length + 1, title: 'Episode ' + (list2.length + 1), link: info.link });
        added++;
      });
      if (bad && alertBox) alertBox.innerHTML = '<div class="cms-alert error">Skipped ' + bad + ' invalid link(s). Check they start with https://</div>';
      if (added) {
        renderSeasons();
        showAlert('formAlert', bad ? 'info' : 'success', 'Added ' + added + ' episode(s)' + (bad ? ' (' + bad + ' invalid skipped).' : '.'));
      }
    }
  });

  // ----------------------------
  // Build movie object from form
  // ----------------------------
  function buildMovieFromForm(images) {
    var isSeries = $('contentType').value === 'series';
    var title = $('title').value.trim();
    if (!title) throw new Error('Enter the movie title.');

    var link = '';
    var source = 'Link';
    var embedUrl = null;
    var embedType = 'external';
    var requiresNewTab = true;
    var fileId = null;
    var seasons = [];

    if (isSeries) {
      syncSeasonsFromDom();
      seasons = builderSeasons.map(normalizeSeasonEpisodes).filter(function (s) { return s.episodes.length > 0; });
      if (!seasons.length) throw new Error('Add at least one episode link in a season.');
      var first = seasons[0].episodes[0];
      link = first.link; source = first.source; embedUrl = first.embedUrl;
      embedType = first.embedType; requiresNewTab = first.requiresNewTab; fileId = first.fileId || null;
    } else {
      var primary = builderSources.find(function (s) { return s.isDefault && s.url; }) ||
        builderSources.find(function (s) { return s.url; });
      var primaryRaw = $('link').value.trim() || (primary ? primary.url : '');
      if (!primaryRaw) throw new Error('Enter the primary movie link or add a video source.');
      var info = analyzeVideoUrl(primaryRaw);
      if (info.error) throw new Error(info.error);
      link = info.link; source = info.source; embedUrl = info.embedUrl;
      embedType = info.embedType; requiresNewTab = info.requiresNewTab; fileId = info.fileId || null;
    }

    var trailerRaw = $('trailerLink').value.trim();
    var trailerInfo = trailerRaw ? analyzeVideoUrl(trailerRaw) : null;
    if (trailerInfo && trailerInfo.error) throw new Error('Trailer: ' + trailerInfo.error);

    var videoSources = builderSources.map(function (s, i) {
      if (!s.url) return null;
      var si = analyzeVideoUrl(s.url);
      if (si.error) throw new Error('Video source ' + (i + 1) + ': ' + si.error);
      return {
        id: s.id || ('src_' + i),
        label: String(s.label || '').trim() || ('Source ' + (i + 1)),
        type: s.type || 'external',
        url: si.link,
        isDefault: Boolean(s.isDefault),
        embedUrl: si.embedUrl,
        embedType: si.embedType,
        requiresNewTab: si.requiresNewTab,
        fileId: si.fileId || null
      };
    }).filter(Boolean);

    if (videoSources.length && !videoSources.some(function (s) { return s.isDefault; })) videoSources[0].isDefault = true;

    var downloadLinks = builderDownloads.map(function (d, i) {
      var u = String(d.url || '').trim();
      if (!u) return null;
      if (!S.isSafeLink(u)) {
        throw new Error('Download link ' + (i + 1) + ' must be a valid http(s), Google Drive, Mega, direct video or uploaded media URL.');
      }
      return { label: String(d.label || '').trim() || ('Download ' + (i + 1)), url: u };
    }).filter(Boolean);

    var status = $('status').value;
    var publishAt = null;
    if (status === 'scheduled') {
      var rawDate = $('publishAt').value;
      var parsed = Date.parse(rawDate);
      if (!Number.isFinite(parsed)) throw new Error('Choose a valid schedule date and time.');
      publishAt = new Date(parsed).toISOString();
    }

    var existing = editingId ? catalog.find(function (m) { return String(m.id) === editingId; }) : null;
    var imdbRaw = $('imdbRating').value.trim();
    var durationRaw = $('duration').value.trim();

    return Object.assign({}, existing || {}, {
      id: editingId || S.makeId(),
      title: title,
      description: $('description').value.trim(),
      genre: $('genre').value,
      category: $('category').value.trim(),
      year: Math.round(Math.min(2100, Math.max(1900, Number($('year').value) || new Date().getFullYear()))),
      language: $('language').value.trim(),
      country: $('country').value.trim(),
      duration: durationRaw ? Math.min(1000, Math.max(0, Number(durationRaw))) : null,
      director: $('director').value.trim(),
      cast: $('cast').value.trim(),
      ageRating: $('ageRating').value,
      imdbRating: imdbRaw ? Math.min(10, Math.max(0, Number(imdbRaw))) : null,
      quality: $('quality').value,
      rating: Math.min(10, Math.max(0, Number($('rating').value) || 0)),
      poster: images.poster || '',
      backdrop: images.backdrop || '',
      thumbnail: images.thumbnail || '',
      link: link,
      source: source,
      embedUrl: embedUrl,
      embedType: embedType,
      requiresNewTab: requiresNewTab,
      fileId: fileId,
      videoSources: videoSources,
      defaultSourceId: (videoSources.find(function (s) { return s.isDefault; }) || {}).id || null,
      trailerUrl: trailerInfo ? trailerInfo.link : null,
      trailerEmbedUrl: trailerInfo ? trailerInfo.embedUrl : null,
      trailerEmbedType: trailerInfo ? trailerInfo.embedType : null,
      downloadLinks: downloadLinks,
      downloadUrl: downloadLinks[0] ? downloadLinks[0].url : null,
      featured: $('featured').checked,
      trending: $('trending').checked,
      recommended: $('recommended').checked,
      status: status,
      publishAt: publishAt,
      views: Number(existing && existing.views) || 0,
      isSeries: isSeries,
      seasons: isSeries ? seasons : [],
      seasonCount: isSeries ? seasons.length : 0,
      episodeCount: isSeries ? seasons.reduce(function (a, s) { return a + s.episodes.length; }, 0) : 0,
      createdAt: (existing && existing.createdAt) || editingCreatedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
  }

  async function saveMovie(forcedStatus) {
    clearAlert('formAlert');
    var buttons = [$('saveBtn'), $('publishSubmitBtn'), $('saveDraftBtn'), $('draftSubmitBtn')];
    var wasDisabled = buttons.map(function (b) { return b.disabled; });
    buttons.forEach(function (b) { b.disabled = true; });
    try {
      if (forcedStatus) {
        $('status').value = forcedStatus;
        $('publishAtField').hidden = forcedStatus !== 'scheduled';
      }
      var images = await uploadPendingImages();
      var movie = buildMovieFromForm(images);
      if (forcedStatus === 'draft') movie.publishAt = null;
      if (forcedStatus === 'published') movie.publishAt = null;

      if (onlineStorage) {
        await S.saveRemoteMovie(movie, S.getAdminPasscode());
      } else {
        var movies = S.getMovies();
        var idx = movies.findIndex(function (m) { return String(m.id) === String(movie.id); });
        if (idx >= 0) movies[idx] = movie;
        else movies.unshift(movie);
        if (!S.saveMovies(movies)) throw new Error('Could not save to this browser (localStorage is full or blocked).');
      }

      var wasEdit = Boolean(editingId);
      S.track('movie_add', movie.id, movie.source);
      var label = (movie.status === 'draft' ? 'Draft' : (movie.status === 'scheduled' ? 'Scheduled' : 'Published'));
      var summary = label + ' "' + movie.title + '"' + (wasEdit ? ' updated' : ' saved') +
        (onlineStorage ? ' in shared storage.' : ' in this browser ONLY (shared storage unavailable).');
      showAlert('formAlert', 'success', summary);
      toast(summary, 'success');
      logActivity(wasEdit ? 'edit' : 'add', label + ': ' + movie.title);
      resetForm();
      await loadMovies(false);
      await loadMediaList();
      switchView('library');
    } catch (err) {
      showAlert('formAlert', 'error', err.message);
      toast(err.message, 'error');
    } finally {
      buttons.forEach(function (b, i) { b.disabled = wasDisabled[i]; });
      updateSaveButtonLabel();
    }
  }

  $('movieForm').addEventListener('submit', function (e) { e.preventDefault(); saveMovie(null); });
  $('saveBtn').addEventListener('click', function () {
    var st = $('status').value;
    saveMovie(st === 'scheduled' ? null : st);
  });
  $('publishSubmitBtn').addEventListener('click', function () { saveMovie(null); });
  $('saveDraftBtn').addEventListener('click', function () { saveMovie('draft'); });
  $('draftSubmitBtn').addEventListener('click', function () { saveMovie('draft'); });

  function resetForm() {
    $('movieForm').reset();
    document.querySelectorAll('.cms-tab').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-form-tab') === 'basics');
    });
    document.querySelectorAll('[data-form-pane]').forEach(function (p) {
      p.classList.toggle('active', p.getAttribute('data-form-pane') === 'basics');
    });
    $('contentType').value = 'movie';
    $('year').value = String(new Date().getFullYear());
    $('rating').value = '7.5';
    $('featured').checked = true;
    $('status').value = 'published';
    $('publishAtField').hidden = true;
    ['linkPreview', 'trailerPreview'].forEach(function (id) { $(id).innerHTML = ''; });
    ['poster', 'backdrop', 'thumbnail'].forEach(function (f) {
      imageState[f] = { url: '', pending: '' };
      $(f + 'File').value = '';
      renderImageSlot(f);
      clearProgress(f + 'Progress');
    });
    clearProgress('videoProgress');
    builderSources = [];
    builderDownloads = [];
    builderSeasons = [];
    exitEditMode();
    setContentType();
    renderSources();
    renderDownloads();
    renderSeasons();
    clearAlert('formAlert');
  }
  $('resetBtn').addEventListener('click', resetForm);

  // ----------------------------
  // Preview modal
  // ----------------------------
  function showMoviePreview(movie) {
    var poster = movie.poster || movie.backdrop || movie.thumbnail || '';
    var posterHtml = poster
      ? '<img class="cms-preview-poster" src="' + escapeHtml(poster) + '" alt="" />'
      : '<div class="cms-preview-poster" style="display:grid;place-items:center;font-size:3rem;color:var(--cms-gold);">✦</div>';
    var firstPlayable = (movie.trailerEmbedUrl) ? { url: movie.trailerEmbedUrl, type: movie.trailerEmbedType }
      : (movie.embedUrl ? { url: movie.embedUrl, type: movie.embedType } : null);
    var mediaHtml = '';
    if (firstPlayable) {
      mediaHtml = '<div class="cms-preview-media">' +
        (firstPlayable.type === 'video'
          ? '<video src="' + escapeHtml(firstPlayable.url) + '" controls playsinline></video>'
          : '<iframe src="' + escapeHtml(firstPlayable.url) + '" allow="autoplay; fullscreen" allowfullscreen></iframe>') +
        '</div>';
    }
    $('previewTitle').textContent = movie.title || 'Movie Preview';
    $('previewContent').innerHTML =
      '<div class="cms-preview-body">' + posterHtml +
        '<div class="cms-preview-meta">' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
            '<span class="cms-badge ' + escapeHtml(statusOf(movie)) + '">' + escapeHtml(statusOf(movie)) + '</span>' +
            '<span class="cms-badge ' + (movie.isSeries ? 'series' : 'movie') + '">' + (movie.isSeries ? 'TV Series' : 'Movie') + '</span>' +
            (movie.featured ? '<span class="cms-badge gold">Featured</span>' : '') +
            (movie.trending ? '<span class="cms-badge gold">Trending</span>' : '') +
            (movie.recommended ? '<span class="cms-badge gold">Recommended</span>' : '') +
          '</div>' +
          '<h3>' + escapeHtml(movie.title) + '</h3>' +
          '<div>' + escapeHtml([movie.genre, movie.year, movie.quality, movie.language, movie.country, movie.duration ? movie.duration + ' min' : '', movie.ageRating].filter(Boolean).join(' · ')) + '</div>' +
          '<div>IMDb: <strong style="color:var(--cms-gold);">' + escapeHtml(movie.imdbRating != null ? movie.imdbRating : '—') + '</strong> · Site rating: ' + escapeHtml(movie.rating != null ? movie.rating : '—') + '</div>' +
          (movie.director ? '<div>Director: ' + escapeHtml(movie.director) + '</div>' : '') +
          (movie.cast ? '<div>Cast: ' + escapeHtml(movie.cast) + '</div>' : '') +
          '<p style="margin-top:8px;line-height:1.65;">' + escapeHtml(movie.description || 'No description provided.') + '</p>' +
          (movie.isSeries ? '<div class="cms-hint">' + (movie.seasonCount || 0) + ' season(s) · ' + (movie.episodeCount || 0) + ' episode(s)</div>' : '') +
          (movie.videoSources && movie.videoSources.length ? '<div class="cms-hint">' + movie.videoSources.length + ' video source(s) configured</div>' : '') +
          (S.getDownloadLinks(movie).length ? '<div class="cms-hint">Download links: ' + S.getDownloadLinks(movie).map(function (d) { return escapeHtml(d.label); }).join(', ') + '</div>' : '<div class="cms-hint">No download link configured</div>') +
        '</div>' +
      '</div>' + mediaHtml;
    $('previewModal').hidden = false;
  }

  $('previewBtn').addEventListener('click', function () {
    try {
      var images = {
        poster: imageState.poster.pending || $('poster').value.trim(),
        backdrop: imageState.backdrop.pending || $('backdrop').value.trim(),
        thumbnail: imageState.thumbnail.pending || $('thumbnail').value.trim()
      };
      showMoviePreview(buildMovieFromForm(images));
    } catch (err) {
      toast('Preview unavailable: ' + err.message, 'error');
    }
  });
  $('previewCloseBtn').addEventListener('click', function () { $('previewModal').hidden = true; });
  $('previewModal').addEventListener('click', function (e) { if (e.target === $('previewModal')) $('previewModal').hidden = true; });

  // ----------------------------
  // Edit mode
  // ----------------------------
  function enterEditMode(movie) {
    editingId = String(movie.id);
    editingCreatedAt = movie.createdAt || null;
    var isSeries = Boolean(movie.isSeries);
    $('contentType').value = isSeries ? 'series' : 'movie';
    $('title').value = movie.title || '';
    $('description').value = movie.description || '';
    $('category').value = movie.category || '';
    $('language').value = movie.language || '';
    $('country').value = movie.country || '';
    $('duration').value = movie.duration != null ? movie.duration : '';
    $('director').value = movie.director || '';
    $('cast').value = movie.cast || '';
    $('ageRating').value = movie.ageRating || '';
    $('imdbRating').value = movie.imdbRating != null ? movie.imdbRating : '';
    if (Array.from($('genre').options).some(function (o) { return o.value === movie.genre; })) $('genre').value = movie.genre;
    $('year').value = movie.year || new Date().getFullYear();
    if (Array.from($('quality').options).some(function (o) { return o.value === movie.quality; })) $('quality').value = movie.quality;
    $('rating').value = movie.rating != null ? movie.rating : 7.5;
    $('link').value = String(movie.link || '').startsWith('data:') ? '' : (movie.link || '');
    $('trailerLink').value = movie.trailerUrl || '';
    $('featured').checked = Boolean(movie.featured);
    $('trending').checked = Boolean(movie.trending);
    $('recommended').checked = Boolean(movie.recommended);
    $('status').value = statusOf(movie);
    $('publishAt').value = movie.publishAt ? String(movie.publishAt).slice(0, 16) : '';
    $('publishAtField').hidden = $('status').value !== 'scheduled';

    imageState.poster = { url: String(movie.poster || '').startsWith('data:') ? '' : (movie.poster || ''), pending: '' };
    imageState.backdrop = { url: String(movie.backdrop || '').startsWith('data:') ? '' : (movie.backdrop || ''), pending: '' };
    imageState.thumbnail = { url: String(movie.thumbnail || '').startsWith('data:') ? '' : (movie.thumbnail || ''), pending: '' };
    ['poster', 'backdrop', 'thumbnail'].forEach(function (f) {
      $(f + 'File').value = '';
      renderImageSlot(f);
      clearProgress(f + 'Progress');
    });

    builderSources = Array.isArray(movie.videoSources) ? movie.videoSources.map(function (s, i) {
      return {
        id: s.id || ('src_' + i), label: s.label || ('Source ' + (i + 1)),
        type: s.type || 'external', url: s.url || '',
        isDefault: s.isDefault || (movie.defaultSourceId && String(movie.defaultSourceId) === String(s.id))
      };
    }) : [];
    builderDownloads = Array.isArray(movie.downloadLinks) ? movie.downloadLinks.map(function (d) {
      return { label: d.label || 'Download', url: d.url || '' };
    }) : (movie.downloadUrl ? [{ label: 'Download', url: movie.downloadUrl }] : []);
    renderSources();
    renderDownloads();
    clearProgress('videoProgress');

    if (isSeries) {
      var seasons = Array.isArray(movie.seasons) && movie.seasons.length
        ? movie.seasons
        : [{ name: 'Season 1', episodes: [{ number: 1, title: 'Episode 1', link: movie.link || '' }] }];
      builderSeasons = seasons.map(function (s) {
        return {
          name: s.name || ('Season ' + s.season),
          episodes: (s.episodes || []).map(function (ep, i) {
            return { number: i + 1, title: ep.title || ('Episode ' + (i + 1)), link: ep.link || '' };
          })
        };
      });
      if (!builderSeasons.length) builderSeasons = [blankSeason(1)];
    } else {
      builderSeasons = [];
    }

    setContentType();
    renderSeasons();
    renderLinkPreview($('link').value, 'linkPreview');
    renderLinkPreview($('trailerLink').value, 'trailerPreview');
    $('editBanner').hidden = false;
    $('editTitleLabel').textContent = movie.title || '';
    $('formPanelTitle').textContent = 'Edit Content';
    updateSaveButtonLabel();
    clearAlert('formAlert');
    switchView('upload');
    $('title').focus();
  }

  function exitEditMode() {
    editingId = null;
    editingCreatedAt = null;
    $('editBanner').hidden = true;
    $('formPanelTitle').textContent = 'Add New Content';
    updateSaveButtonLabel();
  }

  $('cancelEditBtn').addEventListener('click', function () { resetForm(); toast('Edit cancelled.'); });

  // ----------------------------
  // Stats, filters, library, pagination
  // ----------------------------
  function getTotalViews() {
    var catalogViews = catalog.reduce(function (sum, m) { return sum + (Number(m.views) || 0); }, 0);
    var events = S.getEvents();
    var localViews = (Array.isArray(events) ? events : []).filter(function (ev) { return ev && ev.type === 'view'; }).length;
    return catalogViews + localViews;
  }

  function renderStats() {
    var cutoff = Date.now() - 7 * 24 * 3600 * 1000;
    var recent = catalog.filter(function (m) {
      var t = Date.parse(m.createdAt || '');
      return !isNaN(t) && t >= cutoff;
    }).length;
    $('statTotal').textContent = String(catalog.length);
    $('statPublished').textContent = String(catalog.filter(function (m) { return statusOf(m) === 'published'; }).length);
    $('statDraft').textContent = String(catalog.filter(function (m) { return statusOf(m) === 'draft'; }).length);
    $('statFeatured').textContent = String(catalog.filter(function (m) { return m.featured; }).length);
    $('statViews').textContent = String(getTotalViews());
    $('statRecent').textContent = String(recent);
    $('navLibraryCount').textContent = String(catalog.length);
    $('movieCount').textContent = catalog.length + (catalog.length === 1 ? ' item' : ' items');

    $('overviewBreakdown').innerHTML = [
      ['Published', catalog.filter(function (m) { return statusOf(m) === 'published'; }).length],
      ['Drafts', catalog.filter(function (m) { return statusOf(m) === 'draft'; }).length],
      ['Scheduled', catalog.filter(function (m) { return statusOf(m) === 'scheduled'; }).length],
      ['Trending', catalog.filter(function (m) { return m.trending; }).length],
      ['Recommended', catalog.filter(function (m) { return m.recommended; }).length],
      ['TV Series', catalog.filter(function (m) { return m.isSeries; }).length]
    ].map(function (row) {
      return '<div class="cms-breakdown-row"><span>' + row[0] + '</span><strong>' + row[1] + '</strong></div>';
    }).join('');
  }

  function renderRecentUploads() {
    var list = catalog.slice().sort(function (a, b) {
      return (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0);
    }).slice(0, 6);
    var box = $('recentUploads');
    if (!list.length) {
      box.innerHTML = '<div class="cms-empty">No uploads yet. Add your first movie to see it here.</div>';
      return;
    }
    box.innerHTML = list.map(function (m) {
      var img = (m.poster || m.thumbnail || m.backdrop)
        ? '<img class="media-thumb" src="' + escapeHtml(m.poster || m.thumbnail || m.backdrop) + '" alt="" onerror="this.style.visibility=\'hidden\'" />'
        : '<div class="media-thumb" style="display:grid;place-items:center;color:var(--cms-gold);font-weight:800;">✦</div>';
      return '<div class="cms-row">' + img +
        '<div class="cms-row-main"><div class="cms-row-title">' + escapeHtml(m.title) + '</div>' +
        '<div class="cms-row-sub">' + escapeHtml(statusOf(m)) + ' · ' + escapeHtml(m.genre || '') + ' · ' + escapeHtml(m.year || '') + '</div></div>' +
        '<span class="cms-row-time">' + escapeHtml(formatDate(m.createdAt)) + '</span>' +
        '<button type="button" class="cms-btn cms-btn-ghost cms-btn-sm" data-edit="' + escapeHtml(m.id) + '">Edit</button>' +
      '</div>';
    }).join('');
  }

  function renderFilterOptions() {
    var genreSel = $('catalogGenre');
    var genreCur = genreSel.value || 'all';
    var genres = Array.from(new Set(catalog.map(function (m) { return m.genre; }).filter(Boolean))).sort();
    genreSel.innerHTML = '<option value="all">All Genres</option>' + genres.map(function (g) {
      return '<option value="' + escapeHtml(g) + '">' + escapeHtml(g) + '</option>';
    }).join('');
    genreSel.value = genres.indexOf(genreCur) >= 0 ? genreCur : 'all';

    var yearSel = $('catalogYear');
    var yearCur = yearSel.value || 'all';
    var years = Array.from(new Set(catalog.map(function (m) { return String(m.year || ''); }).filter(Boolean))).sort().reverse();
    yearSel.innerHTML = '<option value="all">All Years</option>' + years.map(function (y) {
      return '<option value="' + escapeHtml(y) + '">' + escapeHtml(y) + '</option>';
    }).join('');
    yearSel.value = years.indexOf(yearCur) >= 0 ? yearCur : 'all';
  }

  function getFilteredMovies() {
    var q = ($('catalogSearch').value || '').trim().toLowerCase();
    var type = $('catalogType').value;
    var genre = $('catalogGenre').value;
    var year = $('catalogYear').value;
    var status = $('catalogStatus').value;
    var sort = $('catalogSort').value;
    var list = catalog.filter(function (m) {
      if (type === 'movie' && m.isSeries) return false;
      if (type === 'series' && !m.isSeries) return false;
      if (genre !== 'all' && m.genre !== genre) return false;
      if (year !== 'all' && String(m.year || '') !== year) return false;
      if (status !== 'all' && statusOf(m) !== status) return false;
      if (q) {
        var hay = [m.title, m.genre, m.description, m.director, m.cast, m.category, m.language, m.country, m.source].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    list.sort(function (a, b) {
      if (sort === 'title') return String(a.title || '').localeCompare(String(b.title || ''));
      if (sort === 'rating') return Number(b.rating || 0) - Number(a.rating || 0);
      if (sort === 'imdb') return Number(b.imdbRating || 0) - Number(a.imdbRating || 0);
      var ta = Date.parse(a.createdAt || '') || 0;
      var tb = Date.parse(b.createdAt || '') || 0;
      return sort === 'oldest' ? ta - tb : tb - ta;
    });
    return list;
  }

  function renderCatalog() {
    var list = $('adminList');
    var shown = getFilteredMovies();
    var pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
    if (currentPage > pages) currentPage = pages;
    var start = (currentPage - 1) * PAGE_SIZE;
    var pageItems = shown.slice(start, start + PAGE_SIZE);

    var filteredBadge = $('catalogFilteredCount');
    if (shown.length !== catalog.length) {
      filteredBadge.hidden = false;
      filteredBadge.textContent = shown.length + ' shown';
    } else filteredBadge.hidden = true;

    Object.keys(selectedIds).forEach(function (id) {
      if (!catalog.some(function (m) { return String(m.id) === id; })) delete selectedIds[id];
    });
    var selectedShown = shown.filter(function (m) { return selectedIds[String(m.id)]; }).length;
    $('selectAllBtn').checked = shown.length > 0 && selectedShown === shown.length;
    $('selectAllBtn').indeterminate = selectedShown > 0 && selectedShown < shown.length;
    var selCount = Object.keys(selectedIds).length;
    $('selectedLabel').textContent = selCount ? selCount + ' selected' : '';
    $('bulkDeleteBtn').hidden = !selCount;
    $('bulkPublishBtn').hidden = !selCount;
    $('bulkDraftBtn').hidden = !selCount;

    if (!shown.length) {
      list.innerHTML = '<div class="cms-empty">' + (catalog.length
        ? 'No items match your search or filters.'
        : 'No movies or series yet. Use "Add / Edit Content" to add your first title.') + '</div>';
      $('paginationBar').innerHTML = '';
      return;
    }

    list.innerHTML = pageItems.map(function (m) {
      var id = String(m.id);
      var img = (m.poster || m.thumbnail || m.backdrop)
        ? '<img class="admin-thumb" src="' + escapeHtml(m.poster || m.thumbnail || m.backdrop) + '" alt="" onerror="this.style.visibility=\'hidden\'" />'
        : '<div class="admin-thumb">' + escapeHtml(String(m.title || '?').charAt(0).toUpperCase()) + '</div>';
      var detail = m.isSeries
        ? ((m.seasonCount || 0) + ' season(s) · ' + (m.episodeCount || 0) + ' episode(s)')
        : ((m.source || 'Link') + ((m.videoSources && m.videoSources.length) ? ' · ' + m.videoSources.length + ' sources' : ''));
      var badges = '<span class="cms-badge ' + (m.isSeries ? 'series' : 'movie') + '">' + (m.isSeries ? 'SERIES' : 'MOVIE') + '</span>' +
        '<span class="cms-badge ' + escapeHtml(statusOf(m)) + '">' + escapeHtml(statusOf(m)) + '</span>' +
        (m.featured ? '<span class="cms-badge gold">Featured</span>' : '') +
        (m.trending ? '<span class="cms-badge gold">Trending</span>' : '') +
        (m.recommended ? '<span class="cms-badge gold">Rec.</span>' : '');
      return '<div class="admin-item' + (selectedIds[id] ? ' selected' : '') + '">' +
        '<input type="checkbox" class="admin-item-check" data-select="' + escapeHtml(id) + '"' + (selectedIds[id] ? ' checked' : '') + ' aria-label="Select ' + escapeHtml(m.title) + '" />' +
        img +
        '<div class="admin-item-info">' +
          '<div class="admin-item-title">' + escapeHtml(m.title) + (editingId === id ? ' <span class="cms-badge gold">Editing</span>' : '') + '</div>' +
          '<div class="admin-item-meta">' + badges + '<span>' + escapeHtml(detail) + ' · ' + escapeHtml(m.genre || '') + ' · ' + escapeHtml(m.year || '') + (m.imdbRating != null ? ' · IMDb ' + escapeHtml(m.imdbRating) : '') + '</span></div>' +
        '</div>' +
        '<div class="admin-item-actions">' +
          '<button type="button" class="cms-btn cms-btn-ghost cms-btn-sm" data-edit="' + escapeHtml(id) + '">Edit</button>' +
          '<button type="button" class="cms-btn cms-btn-ghost cms-btn-sm" data-preview="' + escapeHtml(id) + '">Preview</button>' +
          '<a class="cms-btn cms-btn-ghost cms-btn-sm" href="movie.html?id=' + encodeURIComponent(id) + '" target="_blank" rel="noopener noreferrer">Details ↗</a>' +
          '<a class="cms-btn cms-btn-ghost cms-btn-sm" href="' + escapeHtml(m.link) + '" target="_blank" rel="noopener noreferrer">Test Link ↗</a>' +
          '<button type="button" class="cms-btn cms-btn-danger cms-btn-sm" data-delete="' + escapeHtml(id) + '">Delete</button>' +
        '</div>' +
      '</div>';
    }).join('');

    $('paginationBar').innerHTML =
      '<span>Showing ' + (start + 1) + '–' + Math.min(shown.length, start + PAGE_SIZE) + ' of ' + shown.length + ' items</span>' +
      '<div class="cms-pagination-btns">' +
        '<button type="button" class="cms-btn cms-btn-ghost cms-btn-sm" data-page="prev"' + (currentPage <= 1 ? ' disabled' : '') + '>← Prev</button>' +
        '<span>Page ' + currentPage + ' / ' + pages + '</span>' +
        '<button type="button" class="cms-btn cms-btn-ghost cms-btn-sm" data-page="next"' + (currentPage >= pages ? ' disabled' : '') + '>Next →</button>' +
      '</div>';
  }

  $('paginationBar').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-page]');
    if (!btn) return;
    var pages = Math.max(1, Math.ceil(getFilteredMovies().length / PAGE_SIZE));
    if (btn.getAttribute('data-page') === 'prev' && currentPage > 1) currentPage--;
    if (btn.getAttribute('data-page') === 'next' && currentPage < pages) currentPage++;
    renderCatalog();
  });

  ['catalogSearch', 'catalogType', 'catalogGenre', 'catalogYear', 'catalogStatus', 'catalogSort'].forEach(function (id) {
    $(id).addEventListener('input', function () { currentPage = 1; renderCatalog(); });
    $(id).addEventListener('change', function () { currentPage = 1; renderCatalog(); });
  });

  $('selectAllBtn').addEventListener('change', function () {
    getFilteredMovies().forEach(function (m) {
      if ($('selectAllBtn').checked) selectedIds[String(m.id)] = true;
      else delete selectedIds[String(m.id)];
    });
    renderCatalog();
  });

  // ----------------------------
  // List actions
  // ----------------------------
  $('adminList').addEventListener('change', function (e) {
    var cb = e.target.closest('[data-select]');
    if (!cb) return;
    var id = cb.getAttribute('data-select');
    if (cb.checked) selectedIds[id] = true;
    else delete selectedIds[id];
    renderCatalog();
  });

  $('recentUploads').addEventListener('click', function (e) {
    var editBtn = e.target.closest('[data-edit]');
    if (!editBtn) return;
    var movie = catalog.find(function (m) { return String(m.id) === editBtn.getAttribute('data-edit'); });
    if (movie) enterEditMode(movie);
  });

  $('adminList').addEventListener('click', async function (e) {
    var editBtn = e.target.closest('[data-edit]');
    if (editBtn) {
      var movie = catalog.find(function (m) { return String(m.id) === editBtn.getAttribute('data-edit'); });
      if (movie) enterEditMode(movie);
      return;
    }
    var previewBtn = e.target.closest('[data-preview]');
    if (previewBtn) {
      var pm = catalog.find(function (m) { return String(m.id) === previewBtn.getAttribute('data-preview'); });
      if (pm) showMoviePreview(pm);
      return;
    }
    var delBtn = e.target.closest('[data-delete]');
    if (!delBtn) return;
    var delId = delBtn.getAttribute('data-delete');
    var target = catalog.find(function (m) { return String(m.id) === delId; });
    var ok = await confirmDialog('Delete Movie', 'Delete "' + (target ? target.title : 'this item') + '" from shared storage for all visitors? This cannot be undone.', 'Delete');
    if (!ok) return;
    delBtn.disabled = true;
    try {
      await deleteMovie(delId);
      delete selectedIds[delId];
      if (editingId === delId) resetForm();
      showAlert('listAlert', 'success', 'Deleted "' + (target ? target.title : 'item') + '"' + (onlineStorage ? ' from shared storage.' : ' in this browser.'));
      toast('Deleted "' + (target ? target.title : 'item') + '".', 'success');
      logActivity('delete', 'Deleted ' + (target ? target.title : delId));
      await loadMovies(false);
      await loadMediaList();
    } catch (err) {
      showAlert('listAlert', 'error', 'Could not delete: ' + err.message);
      toast('Could not delete: ' + err.message, 'error');
      delBtn.disabled = false;
    }
  });

  async function deleteMovie(id) {
    if (onlineStorage) return S.deleteRemoteMovie(id, S.getAdminPasscode());
    return S.saveMovies(S.getMovies().filter(function (m) { return String(m.id) !== String(id); }));
  }

  async function bulkStatus(status) {
    var ids = Object.keys(selectedIds);
    if (!ids.length) return;
    var ok = await confirmDialog(
      status === 'published' ? 'Publish Selected' : 'Move to Draft',
      (status === 'published' ? 'Publish' : 'Move to draft') + ' ' + ids.length + ' selected item(s)?' + (status === 'draft' ? ' Drafts are hidden from visitors.' : ''),
      status === 'published' ? 'Publish' : 'Move to Draft'
    );
    if (!ok) return;
    try {
      var count = 0;
      for (var i = 0; i < ids.length; i++) {
        var movie = catalog.find(function (m) { return String(m.id) === ids[i]; });
        if (!movie) continue;
        var updated = Object.assign({}, movie, { status: status, publishAt: null, updatedAt: new Date().toISOString() });
        if (onlineStorage) await S.saveRemoteMovie(updated, S.getAdminPasscode());
        else {
          var movies = S.getMovies();
          var idx = movies.findIndex(function (m) { return String(m.id) === ids[i]; });
          if (idx >= 0) { movies[idx] = updated; S.saveMovies(movies); }
        }
        delete selectedIds[ids[i]];
        count++;
      }
      toast(count + ' item(s) ' + (status === 'published' ? 'published.' : 'moved to draft.'), 'success');
      logActivity('edit', 'Bulk ' + (status === 'published' ? 'publish' : 'draft') + ': ' + count + ' item(s)');
      await loadMovies(false);
    } catch (err) {
      toast('Bulk update stopped: ' + err.message, 'error');
      await loadMovies();
    }
  }

  $('bulkPublishBtn').addEventListener('click', function () { bulkStatus('published'); });
  $('bulkDraftBtn').addEventListener('click', function () { bulkStatus('draft'); });

  $('bulkDeleteBtn').addEventListener('click', async function () {
    var ids = Object.keys(selectedIds);
    if (!ids.length) return;
    var ok = await confirmDialog('Bulk Delete', 'Delete ' + ids.length + ' selected item(s) from shared storage for all visitors? This cannot be undone.', 'Delete ' + ids.length);
    if (!ok) return;
    var btn = $('bulkDeleteBtn');
    btn.disabled = true;
    btn.textContent = 'Deleting...';
    try {
      var count = 0;
      for (var i = 0; i < ids.length; i++) {
        await deleteMovie(ids[i]);
        delete selectedIds[ids[i]];
        count++;
      }
      if (editingId && !catalog.some(function (m) { return String(m.id) === editingId; })) resetForm();
      showAlert('listAlert', 'success', 'Deleted ' + count + ' item(s) from ' + (onlineStorage ? 'shared storage.' : 'this browser.'));
      toast('Deleted ' + count + ' item(s).', 'success');
      logActivity('delete', 'Bulk deleted ' + count + ' item(s)');
      await loadMovies(false);
      await loadMediaList();
    } catch (err) {
      showAlert('listAlert', 'error', 'Bulk delete stopped: ' + err.message);
      toast('Bulk delete stopped: ' + err.message, 'error');
      await loadMovies();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Delete Selected';
    }
  });

  // ----------------------------
  // Media library, storage & missing media
  // ----------------------------
  function renderStorage() {
    var catalogBytes = JSON.stringify(catalog).length;
    var mediaBytes = mediaItems.reduce(function (sum, it) { return sum + (Number(it.size) || 0); }, 0);
    var total = catalogBytes + mediaBytes;
    $('statStorage').textContent = formatBytes(total);
    var rows = [
      ['Catalog records', String(catalog.length)],
      ['Catalog data', formatBytes(catalogBytes)],
      ['Uploaded media files', String(mediaItems.length)],
      ['Uploaded media size', formatBytes(mediaBytes)],
      ['Total shared storage', formatBytes(total)],
      ['Storage backend', onlineStorage ? (API_BASE === '/api' ? 'Cloudflare D1 + KV' : 'Netlify Blobs') : 'Browser cache (offline)']
    ];
    var html = rows.map(function (r) {
      return '<div class="cms-kv"><span>' + escapeHtml(r[0]) + '</span><strong>' + escapeHtml(r[1]) + '</strong></div>';
    }).join('');
    $('storageInfo').innerHTML = html;
    $('storageInfoSettings').innerHTML = html;

    var missing = getMissingMedia();
    var missingHtml = missing.length
      ? '<strong>Missing media detected (' + missing.length + '):</strong> ' +
        missing.slice(0, 4).map(function (x) { return escapeHtml(x.title) + ' (' + escapeHtml(x.field) + ')'; }).join(', ') +
        (missing.length > 4 ? ' and more.' : '.')
      : (onlineStorage ? '✓ All referenced uploaded media files are present.' : 'Storage API unavailable — cannot verify uploaded media files.');
    $('mediaHealth').className = 'cms-health-banner' + (missing.length ? ' warn' : '');
    $('mediaHealth').textContent = missingHtml;
    $('mediaHealthDetail').className = 'cms-health-banner' + (missing.length ? ' warn' : '');
    $('mediaHealthDetail').textContent = missingHtml;
  }

  function renderMedia() {
    renderStorage();
    var usedKeys = getInUseKeys();
    var items = [];
    var seen = {};
    mediaItems.forEach(function (it) {
      seen[it.url] = true;
      items.push({ url: it.url, key: it.key, label: it.kind === 'video' ? 'Uploaded Video' : 'Uploaded Image', title: it.key, inUse: Boolean(usedKeys[it.key]), size: it.size });
    });
    collectCatalogMediaRefs().forEach(function (ref) {
      if (!/^(https?:\/\/|uploads\/)/i.test(ref.url) || seen[ref.url]) return;
      seen[ref.url] = true;
      items.push({ url: ref.url, key: null, label: 'External ' + ref.field, title: ref.title, inUse: true });
    });
    $('mediaCount').textContent = items.length + (items.length === 1 ? ' item' : ' items');
    var box = $('mediaList');
    if (!items.length) {
      box.innerHTML = '<div class="cms-empty">No media files yet. Upload images or a video in the Content Studio.</div>';
      return;
    }
    box.innerHTML = items.map(function (it) {
      var thumb = it.label === 'Uploaded Video'
        ? '<div class="media-thumb" style="display:grid;place-items:center;color:var(--cms-gold);">▶</div>'
        : '<img class="media-thumb" src="' + escapeHtml(it.url) + '" alt="" onerror="this.style.visibility=\'hidden\'" />';
      var removeBtn = it.key
        ? '<button type="button" class="cms-btn ' + (it.inUse ? 'cms-btn-ghost' : 'cms-btn-danger') + ' cms-btn-sm" data-media-delete="' + escapeHtml(it.key) + '"' + (it.inUse ? ' disabled title="Used by an existing movie — remove it from the movie first"' : '') + '>' + (it.inUse ? 'In Use' : 'Delete') + '</button>'
        : '';
      return '<div class="cms-row">' + thumb +
        '<div class="cms-row-main"><div class="cms-row-title">' + escapeHtml(it.label) + ' · ' + escapeHtml(it.title) + (it.size ? ' (' + formatBytes(it.size) + ')' : '') + '</div>' +
        '<div class="cms-row-sub" title="' + escapeHtml(it.url) + '">' + escapeHtml(it.url) + '</div></div>' +
        '<button type="button" class="cms-btn cms-btn-ghost cms-btn-sm" data-copy-url="' + escapeHtml(it.url) + '">Copy URL</button>' +
        removeBtn +
      '</div>';
    }).join('');
  }

  $('mediaList').addEventListener('click', async function (e) {
    var copyBtn = e.target.closest('[data-copy-url]');
    if (copyBtn) { copyText(copyBtn.getAttribute('data-copy-url')); return; }
    var delBtn = e.target.closest('[data-media-delete]');
    if (!delBtn) return;
    var key = delBtn.getAttribute('data-media-delete');
    var ok = await confirmDialog('Delete Media File', 'Permanently delete uploaded media "' + key + '"? Files used by movies cannot be deleted.', 'Delete');
    if (!ok) return;
    try {
      await mediaApi('?key=' + encodeURIComponent(key), { method: 'DELETE' });
      toast('Media file deleted.', 'success');
      logActivity('delete', 'Deleted media ' + key);
      await loadMediaList();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
      else {
        var ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
      }
      toast('Copied to clipboard.', 'success');
    } catch (err) { toast('Could not copy: ' + err.message, 'error'); }
  }

  function renderUploadHistory() {
    var list = readJson(UPLOAD_KEY, []);
    var box = $('uploadHistory');
    if (!Array.isArray(list) || !list.length) {
      box.innerHTML = '<div class="cms-empty">No uploads yet. Image and video upload results appear here.</div>';
      return;
    }
    box.innerHTML = list.map(function (item) {
      var badge = item.status === 'success' ? 'upload' : (item.status === 'failed' ? 'delete' : 'edit');
      return '<div class="cms-row"><span class="cms-activity-badge ' + badge + '">' + escapeHtml(item.status) + '</span>' +
        '<div class="cms-row-main"><div class="cms-row-title">' + escapeHtml(item.name) + '</div>' +
        '<div class="cms-row-sub">' + escapeHtml(item.kind) + ' · ' + escapeHtml(item.detail || '') + '</div></div>' +
        '<span class="cms-row-time">' + escapeHtml(formatDate(item.at)) + '</span></div>';
    }).join('');
  }

  $('clearUploadHistoryBtn').addEventListener('click', function () {
    writeJson(UPLOAD_KEY, []);
    renderUploadHistory();
    toast('Upload history cleared.');
  });

  function renderActivity() {
    var list = readJson(ACTIVITY_KEY, []);
    var box = $('activityList');
    if (!Array.isArray(list) || !list.length) {
      box.innerHTML = '<div class="cms-empty">No activity yet. Your adds, edits and deletions will appear here.</div>';
      return;
    }
    box.innerHTML = list.map(function (item) {
      return '<div class="cms-row"><span class="cms-activity-badge ' + escapeHtml(item.action) + '">' + escapeHtml(item.action) + '</span>' +
        '<div class="cms-row-main"><div class="cms-row-title">' + escapeHtml(item.detail) + '</div></div>' +
        '<span class="cms-row-time">' + escapeHtml(formatDate(item.at)) + '</span></div>';
    }).join('');
  }
  $('clearActivityBtn').addEventListener('click', function () {
    writeJson(ACTIVITY_KEY, []);
    renderActivity();
    toast('Activity log cleared.');
  });

  // ----------------------------
  // Backup / import / clear (preserved)
  // ----------------------------
  function exportCatalog() {
    try {
      S.downloadCatalog();
      var msg = 'Downloaded a movies.js backup of the catalog. Keep this file safe.';
      showAlert('listAlert', 'success', msg);
      toast(msg, 'success');
    } catch (err) { toast('Could not export: ' + err.message, 'error'); }
  }
  ['exportBtn', 'statusExportBtn', 'overviewExportBtn', 'overviewExportBtn2'].forEach(function (id) {
    if ($(id)) $(id).addEventListener('click', exportCatalog);
  });

  function importCatalog() { $('importFile').click(); }
  ['statusImportBtn', 'statusImportBtn2', 'listImportBtn'].forEach(function (id) {
    if ($(id)) $(id).addEventListener('click', importCatalog);
  });

  $('importFile').addEventListener('change', async function (e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = async function () {
      try {
        var list = S.parseCatalogFile(String(reader.result), file.name);
        if (onlineStorage) await S.putRemoteCatalog(list, S.getAdminPasscode());
        else if (!S.saveMovies(list)) throw new Error('localStorage is full or blocked.');
        var msg = 'Imported ' + list.length + ' item(s) from ' + file.name + (onlineStorage ? ' into shared storage.' : ' in this browser.');
        showAlert('listAlert', 'success', msg);
        toast(msg, 'success');
        logActivity('import', 'Imported ' + list.length + ' item(s) from ' + file.name);
        selectedIds = {};
        await loadMovies(false);
        await loadMediaList();
      } catch (err) {
        showAlert('listAlert', 'error', 'Could not import: ' + err.message);
        toast('Could not import: ' + err.message, 'error');
      }
      $('importFile').value = '';
    };
    reader.readAsText(file);
  });

  async function clearCatalogFlow() {
    var ok = await confirmDialog('Clear Entire Catalog', 'Clear the shared catalog for all visitors? Export a backup first if you want to keep your items.', 'Clear Catalog');
    if (!ok) return;
    try {
      if (onlineStorage) await S.putRemoteCatalog([], S.getAdminPasscode());
      else S.resetCatalog();
      var msg = onlineStorage ? 'Shared catalog cleared for all visitors.' : 'Catalog reset to the default file.';
      showAlert('listAlert', 'success', msg);
      toast(msg, 'success');
      logActivity('clear', 'Cleared catalog');
      selectedIds = {};
      if (editingId) resetForm();
      await loadMovies(false);
      await loadMediaList();
    } catch (err) {
      showAlert('listAlert', 'error', 'Could not clear catalog: ' + err.message);
      toast('Could not clear catalog: ' + err.message, 'error');
    }
  }
  $('resetCatalogBtn').addEventListener('click', clearCatalogFlow);
  $('resetCatalogBtn2').addEventListener('click', clearCatalogFlow);

  // ----------------------------
  // Load & init
  // ----------------------------
  async function loadMovies(fetchRemote) {
    if (fetchRemote !== false && onlineStorage) {
      try { await S.refreshCatalog(); }
      catch (err) { onlineStorage = false; }
    }
    catalog = S.getMovies();
    renderStats();
    renderRecentUploads();
    renderFilterOptions();
    renderCatalog();
    renderLocalStatus();
    renderUploadHistory();
    renderActivity();
    if (onlineStorage) renderStorage();
  }

  setContentType();
  renderSources();
  renderDownloads();
  renderSeasons();
  ['poster', 'backdrop', 'thumbnail'].forEach(renderImageSlot);
  renderActivity();
  renderUploadHistory();
  renderStorage();

  if (S.isAdmin()) {
    onlineStorage = false;
    setLoggedIn(true);
    (async function initSession() {
      try {
        await S.verifyAdminPasscode(S.getAdminPasscode());
        var check = await S.refreshCatalog();
        onlineStorage = Boolean(check && check.online);
      } catch (err) { onlineStorage = false; }
      await loadMovies(false);
      await loadMediaList();
      renderLocalStatus();
    })();
  } else {
    setLoggedIn(false);
  }
})();
