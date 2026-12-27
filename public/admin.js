/**
 * MovieHub Admin Dashboard — shared catalog (Netlify Functions + Blobs),
 * passcode gate, add/edit/delete movies & TV series, bulk actions, media & activity.
 */
(function () {
  'use strict';

  var S = window.MovieHubStatic;
  var $ = function (id) { return document.getElementById(id); };
  var ACTIVITY_KEY = 'moviehub_admin_activity';
  var TOAST_MS = 4200;

  function escapeHtml(str) { return S.escapeHtml(str); }

  function showAlert(containerId, type, message) {
    $(containerId).innerHTML = '<div class="alert alert-' + type + '">' + escapeHtml(message) + '</div>';
  }
  function clearAlert(containerId) { $(containerId).innerHTML = ''; }

  function toast(message, type) {
    var stack = $('toastStack');
    if (!stack) return;
    var el = document.createElement('div');
    el.className = 'toast' + (type ? ' ' + type : '');
    el.textContent = message;
    stack.appendChild(el);
    window.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, TOAST_MS);
  }

  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }

  function logActivity(action, detail) {
    var list = readJson(ACTIVITY_KEY, []);
    if (!Array.isArray(list)) list = [];
    list.unshift({ action: action, detail: String(detail || ''), at: new Date().toISOString() });
    writeJson(ACTIVITY_KEY, list.slice(0, 30));
    renderActivity();
  }

  function renderActivity() {
    var list = readJson(ACTIVITY_KEY, []);
    var box = $('activityList');
    if (!Array.isArray(list) || !list.length) {
      box.innerHTML = '<div class="admin-empty">No activity yet. Your adds, edits and deletions will appear here.</div>';
      return;
    }
    box.innerHTML = list.map(function (item) {
      var when = new Date(item.at);
      var time = isNaN(when.getTime()) ? '' : when.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      return '<div class="activity-row">' +
        '<span class="activity-badge ' + escapeHtml(item.action) + '">' + escapeHtml(item.action) + '</span>' +
        '<span class="activity-text" title="' + escapeHtml(item.detail) + '">' + escapeHtml(item.detail) + '</span>' +
        '<span class="activity-time">' + escapeHtml(time) + '</span>' +
      '</div>';
    }).join('');
  }

  // In-memory builder for seasons/episodes in the form
  var builderSeasons = [];
  var onlineStorage = true;
  var catalog = [];
  var editingId = null;
  var editingCreatedAt = null;
  var selectedIds = {};

  function blankSeason(number) {
    return {
      name: 'Season ' + number,
      episodes: [{ number: 1, title: 'Episode 1', link: '' }]
    };
  }

  function updateSaveButtonLabel() {
    if (editingId) {
      $('saveBtn').textContent = $('contentType').value === 'series' ? 'Save Series Changes' : 'Save Movie Changes';
    } else {
      $('saveBtn').textContent = $('contentType').value === 'series' ? 'Save TV Series' : 'Save Movie';
    }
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
    clearAlert('formAlert');
    updateSaveButtonLabel();
  }

  function setLoggedIn(loggedIn) {
    $('loginPanel').hidden = loggedIn;
    $('dashboard').hidden = !loggedIn;
    $('logoutBtn').hidden = !loggedIn;
    $('refreshBtn').hidden = !loggedIn;
    if (loggedIn) loadMovies();
  }

  function renderLocalStatus() {
    $('localStatus').hidden = onlineStorage;
    $('storagePill').classList.toggle('offline', !onlineStorage);
    $('storagePillText').textContent = onlineStorage ? 'Shared storage · Live' : 'Local-only mode';
    if (!onlineStorage) {
      $('statusTitle').textContent = 'Shared storage unavailable';
      $('statusText').textContent = 'Running in local-only mode (storage API not reachable). Changes will stay in this browser until the site is served with Cloudflare Pages/Netlify Functions.';
    }
  }

  // ----------------------------
  // Login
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
      var check = await S.refreshCatalog();
      onlineStorage = Boolean(check && check.online);
      setLoggedIn(true);
      await loadMovies();
      toast('Dashboard unlocked.', 'success');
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
      renderLocalStatus();
      toast(onlineStorage ? 'Catalog refreshed from shared storage.' : 'Shared storage unreachable; showing local cache.', onlineStorage ? 'success' : 'error');
    } finally {
      $('refreshBtn').disabled = false;
    }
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
    var mode = data.embedType === 'iframe' || data.embedType === 'video'
      ? 'plays inside the site'
      : 'opens on ' + data.source + ' (cannot be embedded)';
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
  // Image file to data URL (resized for upload)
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
    if (!/^https?:\/\//i.test(v) && !v.startsWith('uploads/') && !v.startsWith('/.netlify/functions/media') && !v.startsWith('/api/media')) {
      throw new Error(label + ' must start with https:// (or be a local uploads/ or uploaded image path).');
    }
    return v;
  }

  // ----------------------------
  // Seasons & Episodes builder
  // ----------------------------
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
        ? season.episodes
        : [{ number: 1, title: 'Episode 1', link: '' }];
      return '<div class="season-block" data-season="' + si + '">' +
        '<div class="season-block-head">' +
          '<div class="season-num">Season ' + (si + 1) + '</div>' +
          '<input type="text" class="season-name" value="' + escapeHtml(season.name) + '" placeholder="Season name (optional)" maxlength="80" />' +
          (builderSeasons.length > 1 ? '<button type="button" class="btn btn-danger btn-sm" data-remove-season="' + si + '">Remove Season</button>' : '') +
        '</div>' +
        '<div class="episode-edit-list">' +
          epList.map(function (ep, ei) {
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
      if (!builderSeasons[si2].episodes.length) {
        builderSeasons[si2].episodes.push({ number: 1, title: 'Episode 1', link: '' });
      }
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
        if (alertBox) alertBox.innerHTML = '<div class="alert alert-error">Paste at least one link (one per line).</div>';
        return;
      }
      syncSeasonsFromDom();
      var bad = [];
      var added = 0;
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
  // Edit mode
  // ----------------------------
  function enterEditMode(movie) {
    editingId = String(movie.id);
    editingCreatedAt = movie.createdAt || null;
    var isSeries = Boolean(movie.isSeries);
    $('contentType').value = isSeries ? 'series' : 'movie';
    $('title').value = movie.title || '';
    $('description').value = movie.description || '';
    if (Array.from($('genre').options).some(function (o) { return o.value === movie.genre; })) $('genre').value = movie.genre;
    $('year').value = movie.year || new Date().getFullYear();
    if (Array.from($('quality').options).some(function (o) { return o.value === movie.quality; })) $('quality').value = movie.quality;
    $('rating').value = movie.rating != null ? movie.rating : 7.5;
    $('link').value = movie.link || '';
    $('trailerLink').value = movie.trailerUrl || '';
    $('poster').value = String(movie.poster || '').startsWith('data:') ? '' : (movie.poster || '');
    $('backdrop').value = String(movie.backdrop || '').startsWith('data:') ? '' : (movie.backdrop || '');
    $('posterFile').value = '';
    $('backdropFile').value = '';
    $('featured').checked = Boolean(movie.featured);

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
    $('editBanner').hidden = false;
    $('editTitleLabel').textContent = movie.title || '';
    $('formPanelTitle').textContent = 'Edit Content';
    updateSaveButtonLabel();
    clearAlert('formAlert');
    $('formPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('title').focus();
  }

  function exitEditMode() {
    editingId = null;
    editingCreatedAt = null;
    $('editBanner').hidden = true;
    $('formPanelTitle').textContent = 'Add Movie or TV Series';
    updateSaveButtonLabel();
  }

  $('cancelEditBtn').addEventListener('click', function () {
    resetForm();
    toast('Edit cancelled.');
  });

  // ----------------------------
  // Save movie or series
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
      if (posterFileData) {
        try {
          posterValue = await S.uploadImage(posterFileData, S.getAdminPasscode());
          onlineStorage = true;
        } catch (err) {
          if (onlineStorage) throw new Error('Cover upload failed: ' + err.message);
          posterValue = posterFileData;
        }
      }
      if (backdropFileData) {
        try {
          backdropValue = await S.uploadImage(backdropFileData, S.getAdminPasscode());
          onlineStorage = true;
        } catch (err) {
          if (onlineStorage) throw new Error('Backdrop upload failed: ' + err.message);
          backdropValue = backdropFileData;
        }
      }

      var episodeCount = seasons.reduce(function (sum, s) { return sum + s.episodes.length; }, 0);
      var existing = editingId ? catalog.find(function (m) { return String(m.id) === editingId; }) : null;
      var movie = {
        id: editingId || S.makeId(),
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
        createdAt: (existing && existing.createdAt) || editingCreatedAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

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
      resetForm();
      var summary = (isSeries
        ? 'TV Series "' + movie.title + '" (' + seasons.length + ' season' + (seasons.length > 1 ? 's' : '') + ', ' + episodeCount + ' episode' + (episodeCount > 1 ? 's' : '') + ')'
        : 'Movie "' + movie.title + '"') + (wasEdit ? ' updated' : '') + (onlineStorage
          ? ' in shared storage — visible to everyone now.'
          : ' saved in this browser ONLY (shared storage unavailable).');
      showAlert('formAlert', 'success', summary);
      toast(summary, 'success');
      logActivity(wasEdit ? 'edit' : 'add', (wasEdit ? 'Updated ' : 'Added ') + movie.title);
      await loadMovies(false);
      renderLocalStatus();
    } catch (err) {
      showAlert('formAlert', 'error', err.message);
      toast(err.message, 'error');
    } finally {
      $('saveBtn').disabled = false;
      updateSaveButtonLabel();
    }
  });

  function resetForm() {
    var keepType = $('contentType').value;
    $('movieForm').reset();
    $('contentType').value = keepType;
    $('year').value = String(new Date().getFullYear());
    $('rating').value = '7.5';
    $('featured').checked = true;
    $('linkPreview').innerHTML = '';
    if ($('trailerPreview')) $('trailerPreview').innerHTML = '';
    builderSeasons = [];
    exitEditMode();
    setContentType();
    renderSeasons();
  }

  $('resetBtn').addEventListener('click', resetForm);

  // ----------------------------
  // Stats & rendering
  // ----------------------------
  function renderStats() {
    var movies = catalog;
    var series = movies.filter(function (m) { return m.isSeries; });
    var episodes = series.reduce(function (sum, m) {
      return sum + (Number(m.episodeCount) || (m.seasons ? m.seasons.reduce(function (s2, ss) { return s2 + (ss.episodes ? ss.episodes.length : 0); }, 0) : 0));
    }, 0);
    var cutoff = Date.now() - 7 * 24 * 3600 * 1000;
    var recent = movies.filter(function (m) {
      var t = Date.parse(m.createdAt || '');
      return !isNaN(t) && t >= cutoff;
    }).length;
    $('statTotal').textContent = String(movies.length);
    $('statMovies').textContent = String(movies.length - series.length);
    $('statSeries').textContent = String(series.length);
    $('statEpisodes').textContent = String(episodes);
    $('statFeatured').textContent = String(movies.filter(function (m) { return m.featured; }).length);
    $('statRecent').textContent = String(recent);
  }

  function renderGenreFilter() {
    var select = $('catalogGenre');
    var current = select.value || 'all';
    var genres = Array.from(new Set(catalog.map(function (m) { return m.genre; }).filter(Boolean))).sort();
    select.innerHTML = '<option value="all">All Genres</option>' + genres.map(function (g) {
      return '<option value="' + escapeHtml(g) + '">' + escapeHtml(g) + '</option>';
    }).join('');
    select.value = genres.indexOf(current) >= 0 ? current : 'all';
  }

  function getFilteredMovies() {
    var q = ($('catalogSearch').value || '').trim().toLowerCase();
    var type = $('catalogType').value;
    var genre = $('catalogGenre').value;
    var sort = $('catalogSort').value;
    var list = catalog.filter(function (m) {
      if (type === 'movie' && m.isSeries) return false;
      if (type === 'series' && !m.isSeries) return false;
      if (genre !== 'all' && m.genre !== genre) return false;
      if (q) {
        var hay = [m.title, m.genre, m.description, m.source].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    list.sort(function (a, b) {
      if (sort === 'title') return String(a.title || '').localeCompare(String(b.title || ''));
      if (sort === 'rating') return Number(b.rating || 0) - Number(a.rating || 0);
      var ta = Date.parse(a.createdAt || '') || 0;
      var tb = Date.parse(b.createdAt || '') || 0;
      return sort === 'oldest' ? ta - tb : tb - ta;
    });
    return list;
  }

  function renderCatalog() {
    var list = $('adminList');
    var shown = getFilteredMovies();
    $('movieCount').textContent = String(catalog.length);
    var filteredBadge = $('catalogFilteredCount');
    if (shown.length !== catalog.length) {
      filteredBadge.hidden = false;
      filteredBadge.textContent = shown.length + ' shown';
    } else {
      filteredBadge.hidden = true;
    }

    // Prune selections to existing items
    Object.keys(selectedIds).forEach(function (id) {
      if (!catalog.some(function (m) { return String(m.id) === id; })) delete selectedIds[id];
    });
    var selectedShown = shown.filter(function (m) { return selectedIds[String(m.id)]; }).length;
    $('selectAllBtn').checked = shown.length > 0 && selectedShown === shown.length;
    $('selectAllBtn').indeterminate = selectedShown > 0 && selectedShown < shown.length;
    $('selectedLabel').textContent = Object.keys(selectedIds).length ? Object.keys(selectedIds).length + ' selected' : '';
    $('bulkDeleteBtn').hidden = !Object.keys(selectedIds).length;

    if (!shown.length) {
      list.innerHTML = '<div class="admin-empty">' + (catalog.length
        ? 'No items match your search or filters.'
        : 'No movies or series yet. Add your first one using the form on the left.') + '</div>';
      return;
    }

    list.innerHTML = shown.map(function (m) {
      var id = String(m.id);
      var thumb = S.isImageUrl(m.poster)
        ? '<img class="admin-thumb" src="' + escapeHtml(m.poster) + '" alt="" onerror="this.style.visibility=\'hidden\'" />'
        : '<div class="admin-thumb" style="display:flex;align-items:center;justify-content:center;color:#9aa6bd;font-weight:700;">' + escapeHtml(String(m.title || '?').charAt(0).toUpperCase()) + '</div>';
      var typeMeta = m.isSeries
        ? (m.seasonCount || (m.seasons ? m.seasons.length : 0)) + ' season(s) · ' + (m.episodeCount || 0) + ' episode(s)'
        : (m.source || 'Link');
      return '<div class="admin-item' + (selectedIds[id] ? ' selected' : '') + '">' +
        '<input type="checkbox" class="admin-item-check" data-select="' + escapeHtml(id) + '"' + (selectedIds[id] ? ' checked' : '') + ' aria-label="Select ' + escapeHtml(m.title) + '" />' +
        thumb +
        '<div class="admin-item-info">' +
          '<div class="admin-item-title">' + escapeHtml(m.title) + (editingId === id ? ' <span class="badge-soft">Editing</span>' : '') + '</div>' +
          '<div class="admin-item-meta"><span class="admin-type-pill ' + (m.isSeries ? 'series' : 'movie') + '">' + (m.isSeries ? 'SERIES' : 'MOVIE') + '</span>' +
            escapeHtml(typeMeta) + ' · ' + escapeHtml(m.genre) + ' · ' + escapeHtml(m.year) + (m.featured ? ' · Slideshow' : '') + '</div>' +
        '</div>' +
        '<div class="admin-item-actions">' +
          '<button class="btn btn-ghost btn-sm" data-edit="' + escapeHtml(id) + '">Edit</button>' +
          '<a class="btn btn-ghost btn-sm" href="index.html?movie=' + encodeURIComponent(id) + '" target="_blank" rel="noopener noreferrer">View ↗</a>' +
          '<a class="btn btn-ghost btn-sm" href="' + escapeHtml(m.link) + '" target="_blank" rel="noopener noreferrer">Test Link ↗</a>' +
          '<button class="btn btn-danger btn-sm" data-delete="' + escapeHtml(id) + '">Delete</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderMedia() {
    var seen = {};
    var items = [];
    catalog.forEach(function (m) {
      ['poster', 'backdrop'].forEach(function (field) {
        var url = String(m[field] || '');
        if (!url || url.startsWith('data:') || seen[url]) return;
        seen[url] = true;
        items.push({ url: url, label: field === 'poster' ? 'Cover' : 'Backdrop', title: m.title });
      });
    });
    $('mediaCount').textContent = items.length + (items.length === 1 ? ' image' : ' images');
    var box = $('mediaList');
    if (!items.length) {
      box.innerHTML = '<div class="admin-empty">No poster or backdrop images in your catalog yet. Upload one in the form above.</div>';
      return;
    }
    box.innerHTML = items.map(function (item) {
      return '<div class="media-row">' +
        '<img class="media-thumb" src="' + escapeHtml(item.url) + '" alt="" onerror="this.style.visibility=\'hidden\'" />' +
        '<div style="flex:1;min-width:0;">' +
          '<div class="media-label">' + escapeHtml(item.label) + ' · ' + escapeHtml(item.title) + '</div>' +
          '<div class="media-url" title="' + escapeHtml(item.url) + '">' + escapeHtml(item.url) + '</div>' +
        '</div>' +
        '<button class="btn btn-ghost btn-sm" data-copy-url="' + escapeHtml(item.url) + '">Copy URL</button>' +
      '</div>';
    }).join('');
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      toast('Copied to clipboard.', 'success');
    } catch (err) {
      toast('Could not copy: ' + err.message, 'error');
    }
  }

  ['catalogSearch', 'catalogType', 'catalogGenre', 'catalogSort'].forEach(function (id) {
    $(id).addEventListener('input', renderCatalog);
    $(id).addEventListener('change', renderCatalog);
  });

  $('selectAllBtn').addEventListener('change', function () {
    var shown = getFilteredMovies();
    if ($('selectAllBtn').checked) {
      shown.forEach(function (m) { selectedIds[String(m.id)] = true; });
    } else {
      shown.forEach(function (m) { delete selectedIds[String(m.id)]; });
    }
    renderCatalog();
  });

  $('mediaList').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-copy-url]');
    if (btn) copyText(btn.getAttribute('data-copy-url'));
  });

  $('activityList').addEventListener('click', function () { /* no-op */ });
  $('clearActivityBtn').addEventListener('click', function () {
    writeJson(ACTIVITY_KEY, []);
    renderActivity();
    toast('Activity log cleared.');
  });

  // ----------------------------
  // List actions: edit / delete / bulk delete
  // ----------------------------
  $('adminList').addEventListener('change', function (e) {
    var cb = e.target.closest('[data-select]');
    if (!cb) return;
    var id = cb.getAttribute('data-select');
    if (cb.checked) selectedIds[id] = true;
    else delete selectedIds[id];
    renderCatalog();
  });

  $('adminList').addEventListener('click', async function (e) {
    var editBtn = e.target.closest('[data-edit]');
    if (editBtn) {
      var id = editBtn.getAttribute('data-edit');
      var movie = catalog.find(function (m) { return String(m.id) === id; });
      if (movie) enterEditMode(movie);
      return;
    }
    var delBtn = e.target.closest('[data-delete]');
    if (!delBtn) return;
    var delId = delBtn.getAttribute('data-delete');
    var target = catalog.find(function (m) { return String(m.id) === delId; });
    if (!window.confirm('Delete "' + (target ? target.title : 'this item') + '" from the shared catalog for all visitors?')) return;
    delBtn.disabled = true;
    try {
      if (onlineStorage) {
        await S.deleteRemoteMovie(delId, S.getAdminPasscode());
      } else {
        S.saveMovies(S.getMovies().filter(function (m) { return String(m.id) !== String(delId); }));
      }
      delete selectedIds[delId];
      if (editingId === delId) resetForm();
      showAlert('listAlert', 'success', onlineStorage
        ? 'Deleted from shared storage for all visitors.'
        : 'Deleted in this browser only (shared storage unavailable).');
      toast('Deleted "' + (target ? target.title : 'item') + '".', 'success');
      logActivity('delete', 'Deleted ' + (target ? target.title : delId));
      await loadMovies(false);
      renderLocalStatus();
    } catch (err) {
      showAlert('listAlert', 'error', 'Could not delete: ' + err.message);
      toast('Could not delete: ' + err.message, 'error');
      delBtn.disabled = false;
    }
  });

  $('bulkDeleteBtn').addEventListener('click', async function () {
    var ids = Object.keys(selectedIds);
    if (!ids.length) return;
    if (!window.confirm('Delete ' + ids.length + ' selected item(s) from the shared catalog for all visitors?')) return;
    var btn = $('bulkDeleteBtn');
    btn.disabled = true;
    btn.textContent = 'Deleting...';
    try {
      var count = 0;
      for (var i = 0; i < ids.length; i++) {
        if (onlineStorage) {
          await S.deleteRemoteMovie(ids[i], S.getAdminPasscode());
        } else {
          S.saveMovies(S.getMovies().filter(function (m) { return String(m.id) !== ids[i]; }));
        }
        delete selectedIds[ids[i]];
        count++;
      }
      if (editingId && !catalog.some(function (m) { return String(m.id) === editingId; })) resetForm();
      showAlert('listAlert', 'success', 'Deleted ' + count + ' item(s) from ' + (onlineStorage ? 'shared storage.' : 'this browser.'));
      toast('Deleted ' + count + ' item(s).', 'success');
      logActivity('delete', 'Bulk deleted ' + count + ' item(s)');
      await loadMovies(false);
      renderLocalStatus();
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
  // Backup / import / clear
  // ----------------------------
  function exportCatalog() {
    try {
      S.downloadCatalog();
      var msg = 'Downloaded a movies.js backup of the current catalog. Keep this file safe.';
      showAlert('listAlert', 'success', msg);
      toast(msg, 'success');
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
        var msg = 'Imported ' + list.length + ' item(s) from ' + file.name + (onlineStorage ? ' into shared storage.' : ' in this browser.');
        showAlert('listAlert', 'success', msg);
        toast(msg, 'success');
        logActivity('import', 'Imported ' + list.length + ' item(s) from ' + file.name);
        selectedIds = {};
        await loadMovies(false);
        renderLocalStatus();
      } catch (err) {
        showAlert('listAlert', 'error', 'Could not import: ' + err.message);
        toast('Could not import: ' + err.message, 'error');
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
      var msg = onlineStorage ? 'Shared catalog cleared for all visitors.' : 'Catalog reset to the default file.';
      showAlert('listAlert', 'success', msg);
      toast(msg, 'success');
      logActivity('clear', 'Cleared catalog');
      selectedIds = {};
      if (editingId) resetForm();
      await loadMovies(false);
      renderLocalStatus();
    } catch (err) {
      showAlert('listAlert', 'error', 'Could not clear catalog: ' + err.message);
      toast('Could not clear catalog: ' + err.message, 'error');
    }
  });

  // ----------------------------
  // Load & init
  // ----------------------------
  async function loadMovies(fetchRemote) {
    if (fetchRemote !== false && onlineStorage) {
      try {
        await S.refreshCatalog();
      } catch (err) {
        onlineStorage = false;
      }
    }
    catalog = S.getMovies();
    renderStats();
    renderGenreFilter();
    renderCatalog();
    renderMedia();
    renderActivity();
    renderLocalStatus();
  }

  setContentType();
  renderActivity();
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
      await loadMovies(false);
      renderLocalStatus();
    }
    initSession();
  } else {
    setLoggedIn(false);
  }
})();
