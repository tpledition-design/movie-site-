/**
 * Admin panel (static, no API) - passcode gate, add/delete movies, export catalog.
 */
(function () {
  'use strict';

  var S = window.MovieHubStatic;
  var $ = function (id) { return document.getElementById(id); };

  function escapeHtml(str) { return S.escapeHtml(str); }

  function showAlert(containerId, type, message) {
    $(containerId).innerHTML = '<div class="alert alert-' + type + '">' + escapeHtml(message) + '</div>';
  }
  function clearAlert(containerId) { $(containerId).innerHTML = ''; }

  function setLoggedIn(loggedIn) {
    $('loginPanel').hidden = loggedIn;
    $('dashboard').hidden = !loggedIn;
    $('logoutBtn').hidden = !loggedIn;
    if (loggedIn) loadMovies();
  }

  // ----------------------------
  // Login (client-side passcode only)
  // ----------------------------
  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    clearAlert('loginAlert');
    $('loginBtn').disabled = true;
    $('loginBtn').textContent = 'Please wait...';
    try {
      var ok = S.unlockAdmin($('password').value);
      if (!ok) throw new Error('Incorrect passcode.');
      $('password').value = '';
      setLoggedIn(true);
    } catch (err) {
      showAlert('loginAlert', 'error', err.message);
    } finally {
      $('loginBtn').disabled = false;
      $('loginBtn').textContent = 'Unlock';
    }
  });

  $('logoutBtn').addEventListener('click', function () {
    S.lockAdmin();
    setLoggedIn(false);
  });

  // ----------------------------
  // Link analysis (live preview)
  // ----------------------------
  function analyzeLink(url, targetId) {
    var preview = $(targetId || 'linkPreview');
    var data = S.analyzeLink(url);
    if (data.error) {
      preview.innerHTML = '<span style="color:#ffabab;">' + escapeHtml(data.error) + '</span>';
      return data;
    }
    var mode = data.embedType === 'iframe' ? 'embedded in the site (preview)' :
               data.embedType === 'video' ? 'played in the site (video)' :
               'opens in a new tab (external)';
    preview.innerHTML = '<span>Source: <strong>' + escapeHtml(data.source) + '</strong></span>' +
      '<span class="meta-dot" style="width:3px;height:3px;background:#6f7d96;border-radius:50%;display:inline-block;"></span>' +
      '<span>' + escapeHtml(mode) + '</span>';
    return data;
  }

  var linkTimer = null;
  $('link').addEventListener('input', function () {
    window.clearTimeout(linkTimer);
    var val = $('link').value.trim();
    if (!val) { $('linkPreview').innerHTML = ''; return; }
    linkTimer = window.setTimeout(function () { analyzeLink(val, 'linkPreview'); }, 250);
  });

  var trailerTimer = null;
  var trailerInput = $('trailerLink');
  if (trailerInput) {
    trailerInput.addEventListener('input', function () {
      window.clearTimeout(trailerTimer);
      var val = trailerInput.value.trim();
      if (!val) { $('trailerPreview').innerHTML = ''; return; }
      trailerTimer = window.setTimeout(function () { analyzeLink(val, 'trailerPreview'); }, 250);
    });
  }

  // ----------------------------
  // Image file to data URL (browser-local)
  // ----------------------------
  function readImageFile(inputId, label) {
    return new Promise(function (resolve, reject) {
      var el = $(inputId);
      var file = el && el.files && el.files[0];
      if (!file) return resolve(null);
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result)); };
      reader.onerror = function () { reject(new Error('Could not read ' + label.toLowerCase() + '.')); };
      reader.readAsDataURL(file);
    });
  }

  function normalizeHttpUrl(url, label) {
    var v = String(url || '').trim();
    if (!v) return '';
    if (!/^https?:\/\//i.test(v) && !v.startsWith('uploads/')) {
      throw new Error(label + ' must start with https:// (or be a local uploads/ path).');
    }
    return v;
  }

  // ----------------------------
  // Save movie (localStorage catalog)
  // ----------------------------
  $('movieForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    clearAlert('formAlert');

    var title = $('title').value.trim();
    var link = $('link').value.trim();
    if (!title) return showAlert('formAlert', 'error', 'Enter the movie title.');
    if (!link) return showAlert('formAlert', 'error', 'Enter the movie link.');

    $('saveBtn').disabled = true;
    $('saveBtn').textContent = 'Saving...';

    try {
      var linkInfo = S.analyzeLink(link);
      if (linkInfo.error) throw new Error(linkInfo.error);

      var trailerRaw = $('trailerLink') ? $('trailerLink').value.trim() : '';
      var trailerInfo = trailerRaw ? S.analyzeLink(trailerRaw) : null;
      if (trailerInfo && trailerInfo.error) throw new Error('Trailer: ' + trailerInfo.error);

      var posterDataUrl = await readImageFile('posterFile', 'Cover');
      var backdropDataUrl = await readImageFile('backdropFile', 'Backdrop');
      var posterUrl = normalizeHttpUrl($('poster').value, 'Poster URL');
      var backdropUrl = normalizeHttpUrl($('backdrop').value, 'Backdrop URL');

      var movie = {
        id: S.makeId(),
        title: title,
        description: $('description').value.trim(),
        genre: $('genre').value,
        year: Number($('year').value) || new Date().getFullYear(),
        quality: $('quality').value,
        rating: Math.min(10, Math.max(0, Number($('rating').value) || 0)),
        poster: posterDataUrl || posterUrl || '',
        backdrop: backdropDataUrl || backdropUrl || '',
        link: linkInfo.link,
        source: linkInfo.source,
        embedUrl: linkInfo.embedUrl,
        embedType: linkInfo.embedType,
        requiresNewTab: linkInfo.requiresNewTab,
        fileId: linkInfo.fileId || null,
        featured: $('featured').checked,
        trailerUrl: trailerInfo ? trailerInfo.link : null,
        trailerEmbedUrl: trailerInfo ? trailerInfo.embedUrl : null,
        trailerEmbedType: trailerInfo ? trailerInfo.embedType : null,
        createdAt: new Date().toISOString()
      };

      var movies = S.getMovies();
      movies.unshift(movie);
      if (!S.saveMovies(movies)) throw new Error('Could not save to this browser (localStorage is full or blocked).');

      S.track('movie_add', movie.id, movie.source);
      showAlert('formAlert', 'success', 'Movie "' + movie.title + '" saved in this browser. Use "Export movies.js" to publish it to everyone.');
      $('movieForm').reset();
      $('year').value = String(new Date().getFullYear());
      $('featured').checked = true;
      $('linkPreview').innerHTML = '';
      if ($('trailerPreview')) $('trailerPreview').innerHTML = '';
      loadMovies();
    } catch (err) {
      showAlert('formAlert', 'error', err.message);
    } finally {
      $('saveBtn').disabled = false;
      $('saveBtn').textContent = 'Save Movie';
    }
  });

  $('resetBtn').addEventListener('click', function () {
    $('movieForm').reset();
    $('year').value = String(new Date().getFullYear());
    $('featured').checked = true;
    $('linkPreview').innerHTML = '';
    if ($('trailerPreview')) $('trailerPreview').innerHTML = '';
    clearAlert('formAlert');
  });

  // ----------------------------
  // List & delete
  // ----------------------------
  function loadMovies() {
    var list = $('adminList');
    var movies = S.getMovies();
    $('movieCount').textContent = String(movies.length);
    if (!movies.length) {
      list.innerHTML = '<p style="color:#9aa6bd;font-size:0.9rem;">No movies yet. Add your first one.</p>';
      return;
    }
    list.innerHTML = movies.map(function (m) {
      var thumb = S.isImageUrl(m.poster)
        ? '<img class="admin-thumb" src="' + escapeHtml(m.poster) + '" alt="" onerror="this.style.visibility=\'hidden\'" />'
        : '<div class="admin-thumb" style="display:flex;align-items:center;justify-content:center;color:#9aa6bd;font-weight:700;">' + escapeHtml(String(m.title || '?').charAt(0).toUpperCase()) + '</div>';
      return '<div class="admin-item">' +
        thumb +
        '<div class="admin-item-info">' +
          '<div class="admin-item-title">' + escapeHtml(m.title) + '</div>' +
          '<div class="admin-item-meta">' + escapeHtml(m.source || 'Link') + ' · ' + escapeHtml(m.genre) + ' · ' + escapeHtml(m.year) + (m.featured ? ' · Slideshow' : '') + '</div>' +
        '</div>' +
        '<div class="admin-item-actions">' +
          '<a class="btn btn-ghost btn-sm" href="' + escapeHtml(m.link) + '" target="_blank" rel="noopener noreferrer">Link</a>' +
          '<button class="btn btn-danger btn-sm" data-delete="' + escapeHtml(m.id) + '">Delete</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  $('adminList').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-delete]');
    if (!btn) return;
    var id = btn.getAttribute('data-delete');
    if (!window.confirm('Delete this movie from this browser\'s catalog?')) return;
    var movies = S.getMovies().filter(function (m) { return String(m.id) !== String(id); });
    S.saveMovies(movies);
    showAlert('listAlert', 'success', 'Movie deleted. Export movies.js to publish this change.');
    loadMovies();
  });

  $('exportBtn').addEventListener('click', function () {
    try {
      S.downloadCatalog();
      showAlert('listAlert', 'success', 'Downloaded movies.js. Replace public/data/movies.js in your project and redeploy to publish the changes.');
    } catch (err) {
      showAlert('listAlert', 'error', 'Could not export: ' + err.message);
    }
  });

  $('resetCatalogBtn').addEventListener('click', function () {
    if (!window.confirm('Reset this browser\'s catalog back to the default movies.js file?')) return;
    S.resetCatalog();
    showAlert('listAlert', 'success', 'Catalog reset to the default file.');
    loadMovies();
  });

  // ----------------------------
  // Init
  // ----------------------------
  setLoggedIn(S.isAdmin());
})();
