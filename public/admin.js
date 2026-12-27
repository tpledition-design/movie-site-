/**
 * Admin panel (static, no API) - passcode gate, add movies/series, export catalog.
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

  // In-memory builder for seasons/episodes in the form
  var builderSeasons = [];

  function blankSeason(number) {
    return {
      name: 'Season ' + number,
      episodes: [{ number: 1, title: 'Episode 1', link: '' }]
    };
  }

  function setContentType() {
    var isSeries = $('contentType').value === 'series';
    $('movieLinkField').hidden = isSeries;
    $('seriesBuilder').hidden = !isSeries;
    $('saveBtn').textContent = isSeries ? 'Save TV Series' : 'Save Movie';
    if (isSeries && !builderSeasons.length) {
      builderSeasons = [blankSeason(1)];
      renderSeasons();
    }
    $('linkPreview').innerHTML = '';
    clearAlert('formAlert');
  }

  var onlineStorage = true;

  function setLoggedIn(loggedIn) {
    $('loginPanel').hidden = loggedIn;
    $('dashboard').hidden = !loggedIn;
    $('logoutBtn').hidden = !loggedIn;
    if (loggedIn) loadMovies();
  }

  function renderLocalStatus() {
    $('localStatus').hidden = onlineStorage;
    if (!onlineStorage) {
      $('statusTitle').textContent = 'Shared storage unavailable';
      $('statusText').textContent = 'Running in local-only mode (functions not reachable). Changes will stay in this browser until the site is served with Netlify Functions.';
    }
  }

  // ----------------------------
  // Login (client-side passcode only)
  // ----------------------------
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
      // Confirm we can reach shared storage
      var check = await S.refreshCatalog();
      onlineStorage = Boolean(check && check.online);
      setLoggedIn(true);
      await loadMovies();
    } catch (err) {
      showAlert('loginAlert', 'error', err.message);
    } finally {
      $('loginBtn').disabled = false;
      $('loginBtn').textContent = 'Unlock';
    }
  });

  $('logoutBtn').addEventListener('click', function () {
    S.lockAdmin();
    S.clearAdminPasscode();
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
    var mode = data.embedType === 'iframe' ? 'plays inside the site' :
               data.embedType === 'video' ? 'plays inside the site' :
               'opens on ' + data.source + ' (cannot be embedded)';
    preview.innerHTML = '<span>Source: <strong>' + escapeHtml(data.source) + '</strong></span>' +
      '<span class="meta-dot" style="width:3px;height:3px;background:#6f7d96;border-radius:50%;display:inline-block;"></span>' +
      '<span>' + escapeHtml(mode) + '</span>' +
      '<a class="btn btn-ghost btn-sm" style="margin-left:4px;padding:5px 10px;" href="' + escapeHtml(data.link) + '" target="_blank" rel="noopener noreferrer">Test Link ↗</a>';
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
      reader.onload = function () {
        var raw = String(reader.result);
        var img = new Image();
        img.onload = function () {
          try {
            // Resize & compress so the image fits in browser localStorage
            var maxSide = 1200;
            var scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
            var canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round((img.width || 1) * scale));
            canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          } catch (e) {
            resolve(raw);
          }
        };
        img.onerror = function () { reject(new Error('Could not read ' + label.toLowerCase() + ' image.')); };
        img.src = raw;
      };
      reader.onerror = function () { reject(new Error('Could not read ' + label.toLowerCase() + '.')); };
      reader.readAsDataURL(file);
    });
  }

  function normalizeHttpUrl(url, label) {
    var v = String(url || '').trim();
    if (!v) return '';
    if (!/^https?:\/\//i.test(v) && !v.startsWith('uploads/') && !v.startsWith('/.netlify/functions/media')) {
      throw new Error(label + ' must start with https:// (or be a local uploads/ or uploaded image path).');
    }
    return v;
  }

  // ----------------------------
  // Seasons & Episodes builder
  // ----------------------------
  function syncSeasonsFromDom() {
    document.querySelectorAll('#seasonsContainer .season-block').forEach(function (block, si) {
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
      return '<div class="season-block" data-season="' + si + '">' +
        '<div class="season-block-head">' +
          '<div class="season-num">Season ' + (si + 1) + '</div>' +
          '<input type="text" class="season-name" value="' + escapeHtml(season.name) + '" placeholder="Season name (optional)" maxlength="80" />' +
          (builderSeasons.length > 1 ? '<button type="button" class="btn btn-danger btn-sm" data-remove-season="' + si + '">Remove Season</button>' : '') +
        '</div>' +
        '<div class="episode-edit-list">' +
          season.episodes.map(function (ep, ei) {
            return '<div class="episode-edit-row" data-episode="' + ei + '">' +
              '<span class="episode-edit-num">EP ' + (ei + 1) + '</span>' +
              '<input type="text" class="episode-title-input" value="' + escapeHtml(ep.title) + '" placeholder="Episode ' + (ei + 1) + ' title" maxlength="160" />' +
              '<input type="url" class="episode-link-input" value="' + escapeHtml(ep.link) + '" placeholder="https://drive.google.com/file/d/... or Mega / YouTube link" />' +
              '<button type="button" class="btn btn-danger btn-sm" data-remove-episode="' + ei + '" title="Remove episode">×</button>' +
            '</div>';
          }).join('') +
        '</div>' +
        '<div class="season-actions">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-add-episode="' + si + '">+ Add Episode</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-toggle-bulk="' + si + '">Paste Multiple Links</button>' +
        '</div>' +
        '<div class="bulk-links" data-bulk-box="' + si + '" hidden>' +
          '<textarea class="bulk-links-input" rows="4" placeholder="Paste one episode link per line..."></textarea>' +
          '<p class="field-hint">Each line becomes a new episode in Season ' + (si + 1) + '.</p>' +
          '<div class="form-actions" style="margin-top:8px;">' +
            '<button type="button" class="btn btn-primary btn-sm" data-add-bulk="' + si + '">Add These Episodes</button>' +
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
      var info = S.analyzeLink(raw);
      if (info.error) throw new Error('Season ' + (index + 1) + ', Episode ' + (ei + 1) + ': ' + info.error);
      if (seenLinks[info.link]) return; // skip duplicate accidental paste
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
    syncSeasonsFromDom();

    if (btn.hasAttribute('data-add-episode')) {
      var si = Number(btn.getAttribute('data-add-episode'));
      var list = builderSeasons[si].episodes;
      list.push({ number: list.length + 1, title: 'Episode ' + (list.length + 1), link: '' });
      renderSeasons();
      return;
    }
    if (btn.hasAttribute('data-remove-episode')) {
      var si2 = Number(btn.closest('.season-block').getAttribute('data-season'));
      var ei2 = Number(btn.getAttribute('data-remove-episode'));
      builderSeasons[si2].episodes.splice(ei2, 1);
      if (!builderSeasons[si2].episodes.length) {
        builderSeasons[si2].episodes.push({ number: 1, title: 'Episode 1', link: '' });
      }
      renderSeasons();
      return;
    }
    if (btn.hasAttribute('data-remove-season')) {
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
        if (alertBox) alertBox.innerHTML = '<div class="alert alert-error">Paste at least one link (one per line).</div>';
        return;
      }
      var bad = [];
      var added = 0;
      // Replace the starter blank row if it has no link yet
      var list2 = builderSeasons[idx].episodes;
      if (list2.length === 1 && !String(list2[0].link || '').trim()) list2 = builderSeasons[idx].episodes = [];
      lines.forEach(function (line) {
        var info = S.analyzeLink(line);
        if (info.error) { bad.push(line); return; }
        list2.push({ number: list2.length + 1, title: 'Episode ' + (list2.length + 1), link: info.link });
        added++;
      });
      if (bad.length && alertBox) {
        alertBox.innerHTML = '<div class="alert alert-error">Skipped ' + bad.length + ' invalid link(s). Check they start with https://</div>';
      }
      if (added) {
        renderSeasons();
        showAlert('formAlert', bad.length ? 'info' : 'success',
          'Added ' + added + ' episode' + (added > 1 ? 's' : '') + (bad.length ? ' (' + bad.length + ' invalid link(s) skipped).' : '.'));
      }
    }
  });

  // ----------------------------
  // Save movie or series (localStorage catalog)
  // ----------------------------
  $('movieForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    clearAlert('formAlert');

    var isSeries = $('contentType').value === 'series';
    var title = $('title').value.trim();
    if (!title) return showAlert('formAlert', 'error', 'Enter the title.');
    if (!isSeries && !$('link').value.trim()) return showAlert('formAlert', 'error', 'Enter the movie link.');

    $('saveBtn').disabled = true;
    $('saveBtn').textContent = 'Saving...';

    try {
      var link = '';
      var source = 'Link';
      var embedUrl = null;
      var embedType = 'external';
      var requiresNewTab = true;
      var fileId = null;
      var seasons = [];

      if (isSeries) {
        syncSeasonsFromDom();
        seasons = builderSeasons.map(normalizeSeasonEpisodes)
          .filter(function (s) { return s.episodes.length > 0; });
        if (!seasons.length) throw new Error('Add at least one episode link in a season.');
        var firstEp = seasons[0].episodes[0];
        link = firstEp.link;
        source = firstEp.source;
        embedUrl = firstEp.embedUrl;
        embedType = firstEp.embedType;
        requiresNewTab = firstEp.requiresNewTab;
        fileId = firstEp.fileId || null;
      } else {
        var linkInfo = S.analyzeLink($('link').value.trim());
        if (linkInfo.error) throw new Error(linkInfo.error);
        link = linkInfo.link;
        source = linkInfo.source;
        embedUrl = linkInfo.embedUrl;
        embedType = linkInfo.embedType;
        requiresNewTab = linkInfo.requiresNewTab;
        fileId = linkInfo.fileId || null;
      }

      var trailerRaw = $('trailerLink') ? $('trailerLink').value.trim() : '';
      var trailerInfo = trailerRaw ? S.analyzeLink(trailerRaw) : null;
      if (trailerInfo && trailerInfo.error) throw new Error('Trailer: ' + trailerInfo.error);

      var posterFileData = await readImageFile('posterFile', 'Cover');
      var backdropFileData = await readImageFile('backdropFile', 'Backdrop');
      var posterUrl = normalizeHttpUrl($('poster').value, 'Poster URL');
      var backdropUrl = normalizeHttpUrl($('backdrop').value, 'Backdrop URL');
      var posterValue = posterUrl || '';
      var backdropValue = backdropUrl || '';
      // Upload images to shared storage when the functions are available
      if (posterFileData) {
        try {
          posterValue = await S.uploadImage(posterFileData, S.getAdminPasscode());
          onlineStorage = true;
        } catch (err) {
          if (onlineStorage) throw new Error('Cover upload failed: ' + err.message);
          posterValue = posterFileData; // local-only fallback
        }
      }
      if (backdropFileData) {
        try {
          backdropValue = await S.uploadImage(backdropFileData, S.getAdminPasscode());
          onlineStorage = true;
        } catch (err) {
          if (onlineStorage) throw new Error('Backdrop upload failed: ' + err.message);
          backdropValue = backdropFileData; // local-only fallback
        }
      }

      var episodeCount = seasons.reduce(function (sum, s) { return sum + s.episodes.length; }, 0);
      var movie = {
        id: S.makeId(),
        title: title,
        description: $('description').value.trim(),
        genre: $('genre').value,
        year: Number($('year').value) || new Date().getFullYear(),
        quality: $('quality').value,
        rating: Math.min(10, Math.max(0, Number($('rating').value) || 0)),
        poster: posterValue,
        backdrop: backdropValue,
        link: link,
        source: source,
        embedUrl: embedUrl,
        embedType: embedType,
        requiresNewTab: requiresNewTab,
        fileId: fileId,
        featured: $('featured').checked,
        trailerUrl: trailerInfo ? trailerInfo.link : null,
        trailerEmbedUrl: trailerInfo ? trailerInfo.embedUrl : null,
        trailerEmbedType: trailerInfo ? trailerInfo.embedType : null,
        isSeries: isSeries,
        seasons: isSeries ? seasons : [],
        seasonCount: isSeries ? seasons.length : 0,
        episodeCount: isSeries ? episodeCount : 0,
        createdAt: new Date().toISOString()
      };

      if (onlineStorage) {
        await S.saveRemoteMovie(movie, S.getAdminPasscode());
      } else {
        var movies = S.getMovies();
        movies.unshift(movie);
        if (!S.saveMovies(movies)) throw new Error('Could not save to this browser (localStorage is full or blocked).');
      }

      S.track('movie_add', movie.id, movie.source);
      resetForm();
      showAlert('formAlert', 'success', (isSeries
        ? 'TV Series "' + movie.title + '" (' + seasons.length + ' season' + (seasons.length > 1 ? 's' : '') + ', ' + episodeCount + ' episode' + (episodeCount > 1 ? 's' : '') + ')'
        : 'Movie "' + movie.title + '"') + (onlineStorage
          ? ' saved to shared storage — visible to everyone now.'
          : ' saved in this browser ONLY (shared storage unavailable).'));
      await loadMovies(false);
      renderLocalStatus();
    } catch (err) {
      showAlert('formAlert', 'error', err.message);
    } finally {
      $('saveBtn').disabled = false;
      $('saveBtn').textContent = $('contentType').value === 'series' ? 'Save TV Series' : 'Save Movie';
    }
  });

  function resetForm() {
    var keepType = $('contentType').value;
    $('movieForm').reset();
    $('contentType').value = keepType;
    $('year').value = String(new Date().getFullYear());
    $('featured').checked = true;
    $('linkPreview').innerHTML = '';
    if ($('trailerPreview')) $('trailerPreview').innerHTML = '';
    builderSeasons = [];
    setContentType();
    renderSeasons();
  }

  $('resetBtn').addEventListener('click', resetForm);

  // ----------------------------
  // List & delete
  // ----------------------------
  async function loadMovies(fetchRemote) {
    var list = $('adminList');
    if (fetchRemote !== false && onlineStorage) {
      try {
        await S.refreshCatalog();
      } catch (err) {
        onlineStorage = false;
      }
    }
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
      var typeMeta = m.isSeries
        ? 'TV Series · ' + (m.seasonCount || (m.seasons ? m.seasons.length : 0)) + ' season(s) · ' + (m.episodeCount || 0) + ' episode(s)'
        : (m.source || 'Link');
      return '<div class="admin-item">' +
        thumb +
        '<div class="admin-item-info">' +
          '<div class="admin-item-title">' + escapeHtml(m.title) + '</div>' +
          '<div class="admin-item-meta">' + escapeHtml(typeMeta) + ' · ' + escapeHtml(m.genre) + ' · ' + escapeHtml(m.year) + (m.featured ? ' · Slideshow' : '') + '</div>' +
        '</div>' +
        '<div class="admin-item-actions">' +
          '<a class="btn btn-ghost btn-sm" href="' + escapeHtml(m.link) + '" target="_blank" rel="noopener noreferrer">Link</a>' +
          '<button class="btn btn-danger btn-sm" data-delete="' + escapeHtml(m.id) + '">Delete</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  $('adminList').addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-delete]');
    if (!btn) return;
    var id = btn.getAttribute('data-delete');
    if (!window.confirm('Delete this item from the shared catalog for all visitors?')) return;
    btn.disabled = true;
    try {
      if (onlineStorage) {
        await S.deleteRemoteMovie(id, S.getAdminPasscode());
      } else {
        S.saveMovies(S.getMovies().filter(function (m) { return String(m.id) !== String(id); }));
      }
      showAlert('listAlert', 'success', onlineStorage
        ? 'Deleted from shared storage for all visitors.'
        : 'Deleted in this browser only (shared storage unavailable).');
      await loadMovies(false);
      renderLocalStatus();
    } catch (err) {
      showAlert('listAlert', 'error', 'Could not delete: ' + err.message);
      btn.disabled = false;
    }
  });

  function exportCatalog() {
    try {
      S.downloadCatalog();
      showAlert('listAlert', 'success', 'Downloaded a movies.js backup of the current catalog. Keep this file safe.');
    } catch (err) {
      showAlert('listAlert', 'error', 'Could not export: ' + err.message);
    }
  }
  $('exportBtn').addEventListener('click', exportCatalog);
  $('statusExportBtn').addEventListener('click', exportCatalog);

  function importCatalog() { $('importFile').click(); }
  $('statusImportBtn').addEventListener('click', importCatalog);
  $('listImportBtn').addEventListener('click', importCatalog);

  $('importFile').addEventListener('change', async function (e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = async function () {
      try {
        var list = S.parseCatalogFile(String(reader.result), file.name);
        if (onlineStorage) {
          await S.putRemoteCatalog(list, S.getAdminPasscode());
        } else if (!S.saveMovies(list)) {
          throw new Error('localStorage is full or blocked.');
        }
        showAlert('listAlert', 'success', 'Imported ' + list.length + ' item(s) from ' + file.name + (onlineStorage ? ' into shared storage.' : ' in this browser.'));
        await loadMovies(false);
        renderLocalStatus();
      } catch (err) {
        showAlert('listAlert', 'error', 'Could not import: ' + err.message);
      }
      $('importFile').value = '';
    };
    reader.readAsText(file);
  });

  $('resetCatalogBtn').addEventListener('click', async function () {
    if (!window.confirm('Clear the shared catalog for all visitors? Export a backup first if you want to keep your items.')) return;
    try {
      if (onlineStorage) {
        await S.putRemoteCatalog([], S.getAdminPasscode());
      } else {
        S.resetCatalog();
      }
      showAlert('listAlert', 'success', onlineStorage
        ? 'Shared catalog cleared for all visitors.'
        : 'Catalog reset to the default file.');
      await loadMovies(false);
      renderLocalStatus();
    } catch (err) {
      showAlert('listAlert', 'error', 'Could not clear catalog: ' + err.message);
    }
  });

  // ----------------------------
  // Init
  // ----------------------------
  setContentType();
  if (S.isAdmin()) {
    onlineStorage = false;
    setLoggedIn(true);
    async function initSession() {
      try {
        await S.verifyAdminPasscode(S.getAdminPasscode());
        var check = await S.refreshCatalog();
        onlineStorage = Boolean(check && check.online);
      } catch (err) {
        onlineStorage = false;
      }
      await loadMovies();
      renderLocalStatus();
    }
    initSession();
  } else {
    setLoggedIn(false);
  }
})();
