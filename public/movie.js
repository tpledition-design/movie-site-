/**
 * MOVIEHUB — Dedicated Movie Details page.
 * Loads the movie by its unique ID (or slug), renders complete metadata,
 * trailer, viewing options and movie-specific authorized Download links.
 */
(function () {
  'use strict';

  const S = window.MovieHubStatic;
  const $ = function (id) { return document.getElementById(id); };
  const state = {
    movies: [],
    movie: null,
    downloads: [],
    activeItem: null,
    selectedSeason: 0,
    unlockTimer: null,
    lastFocused: null
  };

  function esc(str) { return S.escapeHtml(str); }
  function track(event, source, meta) {
    S.track(event, state.movie && state.movie.id, source, meta);
  }
  function isSeries(movie) {
    return Boolean(movie && movie.isSeries && Array.isArray(movie.seasons) && movie.seasons.length);
  }
  function episodeTotal(movie) {
    if (!isSeries(movie)) return 0;
    return movie.seasons.reduce(function (sum, s) { return sum + ((s.episodes || []).length); }, 0);
  }
  function isNew(movie) {
    if (!movie || !movie.createdAt) return false;
    const age = Date.now() - new Date(movie.createdAt).getTime();
    return Number.isFinite(age) && age >= 0 && age < 14 * 24 * 60 * 60 * 1000;
  }
  function starIcon() {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="vertical-align:-1px;">' +
      '<path d="M12 3.8l2.95 5.98 6.6.96-4.78 4.66 1.13 6.58L12 18.87 6.1 21.98l1.13-6.58L2.45 10.74l6.6-.96L12 3.8z"/></svg>';
  }
  function downloadIcon() {
    return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2"/></svg>';
  }
  function formatDuration(minutes) {
    const n = Number(minutes);
    if (!Number.isFinite(n) || n <= 0) return '';
    const h = Math.floor(n / 60);
    const m = Math.round(n % 60);
    return h ? (h + 'h ' + String(m).padStart(2, '0') + 'm') : (m + ' min');
  }
  function isInternalUrl(url) { return /^(\/|\.{0,2}\/uploads\/)/.test(String(url || '')); }
  function hostOf(url) {
    try { return new URL(url, window.location.origin).hostname.replace(/^www\./, ''); }
    catch (e) { return ''; }
  }
  function setSafeHref(el, url, asDownload) {
    if (!el || !S.isSafeLink(url)) return false;
    el.href = url;
    if (asDownload || isInternalUrl(url)) {
      el.setAttribute('download', '');
      el.removeAttribute('target');
    } else {
      el.removeAttribute('download');
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    }
    return true;
  }
  function posterMarkup(movie) {
    if (S.isImageUrl(movie.poster)) {
      return '<img src="' + esc(movie.poster) + '" alt="Poster of ' + esc(movie.title) + '" onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\';">' +
        '<div class="poster-fallback" style="display:none"><div class="poster-icon">' +
        '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5L8 5.5z"/></svg></div>' +
        '<span class="poster-initial" aria-hidden="true">' + esc(String(movie.title || '?').charAt(0).toUpperCase()) + '</span></div>';
    }
    return '<div class="poster-fallback"><div class="poster-icon">' +
      '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5L8 5.5z"/></svg></div>' +
      '<span class="poster-initial" aria-hidden="true">' + esc(String(movie.title || '?').charAt(0).toUpperCase()) + '</span></div>';
  }

  function findMovie() {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id') || params.get('movie') || '';
    const slug = params.get('slug') || '';
    if (id) {
      const found = state.movies.find(function (m) { return String(m.id) === String(id); });
      if (found) return found;
    }
    if (slug) {
      const target = S.slugify(slug);
      const found = state.movies.find(function (m) {
        return S.slugify(m.id) === target || S.slugify(m.title) === target;
      });
      if (found) return found;
    }
    return null;
  }

  function renderHeader(movie) {
    document.title = movie.title + ' — MOVIEHUB';
    const desc = movie.description
      ? String(movie.description).slice(0, 155)
      : (movie.title + ' — details, trailer, viewing options and authorized downloads on MOVIEHUB.');
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', desc);
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', movie.title + ' — MOVIEHUB');
    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', desc);
    if (S.isImageUrl(movie.backdrop || movie.poster)) {
      let ogImg = document.querySelector('meta[property="og:image"]');
      if (!ogImg) {
        ogImg = document.createElement('meta');
        ogImg.setAttribute('property', 'og:image');
        document.head.appendChild(ogImg);
      }
      ogImg.setAttribute('content', String(movie.backdrop || movie.poster));
    }
    $('crumbTitle').textContent = movie.title;
  }

  function renderHero(movie) {
    const backdrop = S.isImageUrl(movie.backdrop) ? movie.backdrop
      : S.isImageUrl(movie.poster) ? movie.poster : '';
    $('detailBackdrop').style.backgroundImage = backdrop
      ? 'url("' + String(backdrop).replace(/"/g, '%22') + '")'
      : 'radial-gradient(ellipse at 60% 35%, #2b4570 0%, #101828 70%)';
    $('detailPoster').innerHTML = posterMarkup(movie);

    const badges = [];
    if (isSeries(movie)) badges.push('<span class="badge badge-gold">TV Series</span>');
    else if (isNew(movie)) badges.push('<span class="badge badge-gold">New</span>');
    if (movie.featured) badges.push('<span class="badge badge-gold">Featured</span>');
    if (movie.trending) badges.push('<span class="badge badge-new">Trending</span>');
    if (movie.recommended) badges.push('<span class="badge badge-new">Recommended</span>');
    if (movie.genre) badges.push('<span class="badge">' + esc(movie.genre) + '</span>');
    if (movie.category) badges.push('<span class="badge">' + esc(movie.category) + '</span>');
    if (movie.source) badges.push('<span class="badge badge-source">' + esc(movie.source) + '</span>');
    $('detailBadges').innerHTML = badges.join('');
    $('detailTitle').textContent = movie.title;

    const meta = [];
    meta.push('<span class="modal-rating">' + starIcon() + ' ' + Number(movie.rating || 0).toFixed(1) + ' / 10</span>');
    if (movie.imdbRating != null && movie.imdbRating !== '') {
      meta.push('<span class="meta-dot" aria-hidden="true"></span><span>IMDb <strong>' + Number(movie.imdbRating).toFixed(1) + '</strong></span>');
    }
    if (movie.year) meta.push('<span class="meta-dot" aria-hidden="true"></span><span>' + esc(movie.year) + '</span>');
    const dur = formatDuration(movie.duration);
    if (dur) meta.push('<span class="meta-dot" aria-hidden="true"></span><span>' + esc(dur) + '</span>');
    if (isSeries(movie)) {
      meta.push('<span class="meta-dot" aria-hidden="true"></span><span>' + movie.seasons.length + ' Season' + (movie.seasons.length > 1 ? 's' : '') + ' · ' + episodeTotal(movie) + ' Episodes</span>');
    } else if (movie.quality) {
      meta.push('<span class="meta-dot" aria-hidden="true"></span><span>' + esc(movie.quality) + '</span>');
    }
    if (movie.ageRating) meta.push('<span class="meta-dot" aria-hidden="true"></span><span>' + esc(movie.ageRating) + '</span>');
    $('detailMeta').innerHTML = meta.join('');
    $('detailDesc').textContent = movie.description || 'No description available for this title yet.';
    $('detailSourcePill').textContent = movie.source || (isSeries(movie) ? 'TV Series' : 'MOVIEHUB');
    $('watchPanelTitle').textContent = isSeries(movie) ? 'Episodes & Streaming' : 'Watch ' + movie.title;
    $('watchNowLabel').textContent = isSeries(movie) ? 'View Episodes' : 'Watch Now';
    $('unlockBtn').hidden = isSeries(movie);
    $('unlockHint').textContent = isSeries(movie)
      ? 'Select an episode above to unlock and watch it here.'
      : 'Click "Unlock Movie" to access the ' + (movie.source || 'video') + ' stream.';

    updateFavButton();
  }

  function renderDownload(movie) {
    const downloads = S.getDownloadLinks(movie);
    state.downloads = downloads;
    const btn = $('downloadBtn');
    const bar = $('downloadOptions');
    const card = $('downloadCard');
    const cardList = $('downloadCardList');

    if (!downloads.length) {
      btn.hidden = true;
      btn.removeAttribute('href');
      bar.hidden = true;
      bar.innerHTML = '';
      card.hidden = true;
      cardList.innerHTML = '';
      return;
    }

    // Primary Download button next to Watch Now (always scoped to this movie).
    setSafeHref(btn, downloads[0].url, downloads[0].url.endsWith('.mp4') || downloads[0].url.endsWith('.webm'));
    btn.hidden = false;

    bar.hidden = false;
    bar.innerHTML = '<span class="detail-download-label">Download options:</span>' + downloads.map(function (d, i) {
      return '<a class="detail-download-chip" data-download-index="' + i + '" href="' + esc(d.url) + '"' +
        (isInternalUrl(d.url) || /\.(mp4|webm|m4v|mkv)$/i.test(d.url)
          ? ' download'
          : ' target="_blank" rel="noopener noreferrer"') + '>' +
        downloadIcon() + esc(d.label) + '</a>';
    }).join('');

    card.hidden = false;
    cardList.innerHTML = downloads.map(function (d, i) {
      return '<a class="detail-download-link" data-download-index="' + i + '" href="' + esc(d.url) + '"' +
        (isInternalUrl(d.url) || /\.(mp4|webm|m4v|mkv)$/i.test(d.url)
          ? ' download'
          : ' target="_blank" rel="noopener noreferrer"') + '>' +
        '<span>' + esc(d.label) + '</span><span>' + esc(hostOf(d.url)) + ' ↗</span></a>';
    }).join('');
  }

  function renderFacts(movie) {
    const rows = [
      ['Release Year', movie.year],
      ['Genre', movie.genre],
      ['Category', movie.category],
      ['Duration', formatDuration(movie.duration)],
      ['Rating', (Number(movie.rating || 0).toFixed(1) + ' / 10')],
      ['IMDb Rating', (movie.imdbRating != null && movie.imdbRating !== '') ? Number(movie.imdbRating).toFixed(1) : ''],
      ['Age Rating', movie.ageRating],
      ['Language', movie.language],
      ['Country', movie.country],
      ['Director', movie.director],
      ['Cast', movie.cast],
      ['Quality', movie.quality],
      ['Source', movie.source],
      ['Added', movie.createdAt ? new Date(movie.createdAt).toLocaleDateString() : '']
    ];
    $('detailFacts').innerHTML = rows.filter(function (r) { return r[1] != null && String(r[1]).trim() !== ''; })
      .map(function (r) {
        return '<div class="detail-fact-row"><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>';
      }).join('');
  }

  function sourceTargets(movie) {
    const out = [];
    const seen = Object.create(null);
    const sources = Array.isArray(movie.videoSources) ? movie.videoSources : [];
    sources.forEach(function (s, i) {
      if (!s || !S.isSafeLink(s.url)) return;
      const key = String(s.url).trim();
      if (seen[key]) return;
      seen[key] = true;
      out.push({
        id: s.id || ('src_' + i),
        label: s.label || ('Source ' + (i + 1)),
        link: key,
        source: s.label || movie.source || 'Video Source',
        embedUrl: S.isSafeLink(s.embedUrl) ? s.embedUrl : null,
        embedType: s.embedType || null,
        isDefault: Boolean(s.isDefault)
      });
    });
    if (movie.link && S.isSafeLink(movie.link) && !seen[String(movie.link).trim()]) {
      out.push({
        id: 'primary',
        label: movie.source || 'Primary Stream',
        link: String(movie.link).trim(),
        source: movie.source || 'Primary Stream',
        embedUrl: S.isSafeLink(movie.embedUrl) ? movie.embedUrl : null,
        embedType: movie.embedType || null,
        isDefault: out.length === 0
      });
    }
    return out;
  }

  function renderSources(movie) {
    const box = $('sourcesSection');
    const targets = sourceTargets(movie);
    if (!targets.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = targets.map(function (t, i) {
      return '<div class="detail-source-card' + (t.isDefault ? ' is-default' : '') + '">' +
        '<div class="detail-source-name">' + esc(t.label) + (t.isDefault ? '<span class="detail-source-tag">Default</span>' : '') + '</div>' +
        '<div class="detail-source-host">' + esc(hostOf(t.link)) + '</div>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-source-index="' + i + '">' +
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5L8 5.5z"/></svg> Watch</button>' +
        '</div>';
    }).join('');
    box.querySelectorAll('[data-source-index]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const item = targets[Number(btn.getAttribute('data-source-index'))];
        if (item) startUnlock(item);
      });
    });
  }

  function renderTrailer(movie) {
    const trailerBtn = $('trailerBtn');
    const trailerActions = $('trailerActions');
    const trailerExt = $('openTrailerExternalBtn');
    const hasEmbed = S.isSafeLink(movie.trailerEmbedUrl);
    const hasExternal = S.isSafeLink(movie.trailerUrl);
    trailerBtn.hidden = !hasEmbed;
    trailerActions.hidden = !hasExternal;
    if (hasExternal) setSafeHref(trailerExt, movie.trailerUrl, false);
  }

  function renderSeries(movie) {
    const section = $('seriesSection');
    if (!isSeries(movie)) { section.hidden = true; return; }
    section.hidden = false;
    state.selectedSeason = 0;
    $('seasonTabs').innerHTML = movie.seasons.map(function (s, idx) {
      return '<button type="button" class="season-tab' + (idx === 0 ? ' active' : '') + '" data-season="' + idx + '" role="tab" aria-selected="' + (idx === 0) + '">' +
        esc(s.name || ('Season ' + (s.season || idx + 1))) +
        '<span class="season-tab-count">' + ((s.episodes || []).length) + '</span></button>';
    }).join('');
    renderEpisodes();
  }

  function renderEpisodes() {
    const movie = state.movie;
    if (!isSeries(movie)) return;
    const season = movie.seasons[state.selectedSeason] || movie.seasons[0];
    const episodes = (season && season.episodes) || [];
    $('episodeList').innerHTML = episodes.map(function (ep, idx) {
      const valid = S.isSafeLink(ep && ep.link);
      return '<button type="button" class="episode-row" data-episode="' + idx + '"' + (valid ? '' : ' disabled') + '>' +
        '<span class="episode-num"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5L8 5.5z"/></svg></span>' +
        '<span class="episode-info">' +
          '<span class="episode-title">Episode ' + esc(ep.number || idx + 1) + ' · ' + esc(ep.title || ('Episode ' + (idx + 1))) + '</span>' +
          '<span class="episode-meta">' + esc(ep.source || movie.source || 'Link') + '</span>' +
        '</span>' +
        '<span class="episode-play">Watch →</span>' +
      '</button>';
    }).join('');
  }

  function renderRelated(movie) {
    const related = state.movies.filter(function (m) {
      return String(m.id) !== String(movie.id) && (m.genre && movie.genre ? m.genre === movie.genre : true);
    }).slice(0, 3);
    const section = $('relatedSection');
    if (!related.length) { section.hidden = true; return; }
    section.hidden = false;
    $('relatedGrid').innerHTML = related.map(function (m) {
      const fav = S.isFavorite(m.id);
      return '<article class="movie-card" data-id="' + esc(m.id) + '" tabindex="0" role="button" aria-label="View ' + esc(m.title) + '">' +
        '<div class="movie-poster">' + posterMarkup(m) +
          '<div class="poster-overlay" aria-hidden="true"></div>' +
          '<div class="movie-badges">' +
            (m.isSeries ? '<span class="movie-series-badge">SERIES</span>' : '<span></span>') +
            '<span class="movie-rating-badge">★ ' + Number(m.rating || 0).toFixed(1) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="movie-card-body">' +
          '<p class="movie-genre">' + esc(m.genre || 'Film') + '</p>' +
          '<h3 class="movie-title">' + esc(m.title) + '</h3>' +
          '<div class="movie-meta"><span>' + esc(m.year) + '</span></div>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  function resetUnlock() {
    window.clearInterval(state.unlockTimer);
    state.activeItem = state.movie;
    $('unlockIdle').hidden = false;
    $('unlockProgress').hidden = true;
    $('unlockReady').hidden = true;
    $('progressFill').style.width = '0%';
    $('countdownText').textContent = '3';
    $('playerFrame').innerHTML = '';
    $('playerNote').textContent = '';
    $('trailerBtn').textContent = '▶ Watch Trailer';
  }

  function startUnlock(item, meta) {
    const movie = state.movie;
    const target = item || state.activeItem || movie;
    if (!movie || !target || !S.isSafeLink(target.link)) return;
    state.activeItem = target;
    track('unlock', target.source || movie.source, meta || null);
    $('unlockIdle').hidden = true;
    $('unlockProgress').hidden = false;
    $('unlockReady').hidden = true;
    $('playerNote').textContent = '';
    const total = 3;
    let elapsed = 0;
    $('progressFill').style.width = '0%';
    $('countdownText').textContent = String(total);
    window.clearInterval(state.unlockTimer);
    state.unlockTimer = window.setInterval(function () {
      elapsed += 0.1;
      $('progressFill').style.width = Math.min(100, (elapsed / total) * 100) + '%';
      $('countdownText').textContent = String(Math.max(0, Math.ceil(total - elapsed)));
      if (elapsed >= total) {
        window.clearInterval(state.unlockTimer);
        showReady(target);
      }
    }, 100);
  }

  function showReady(item) {
    const movie = state.movie;
    const target = item || state.activeItem || movie;
    if (!target || !S.isSafeLink(target.link)) return;
    $('unlockProgress').hidden = true;
    $('unlockReady').hidden = false;
    setSafeHref($('openExternalBtn'), target.link, false);
    $('openExternalLabel').textContent = target.source || movie.source || 'link';
    $('openExternalBtn').hidden = Boolean(target.embedUrl && (target.embedType === 'iframe' || target.embedType === 'video'));

    const title = target.title && target !== movie ? movie.title + ' — ' + target.title : movie.title;
    const frame = $('playerFrame');
    if (target.embedUrl && target.embedType === 'iframe') {
      frame.innerHTML = '<iframe src="' + esc(target.embedUrl) + '" allow="autoplay; fullscreen" allowfullscreen referrerpolicy="no-referrer" title="' + esc(title) + '"></iframe>';
    } else if (target.embedUrl && target.embedType === 'video') {
      frame.innerHTML = '<video src="' + esc(target.embedUrl) + '" controls playsinline></video>';
    } else {
      frame.innerHTML = '<div class="player-empty"><strong>' + esc(target.source || 'Link') + ' does not allow in-site playback</strong>' +
        '<span>Use "Open ' + esc(target.source || 'link') + '" below or copy the link.</span></div>';
    }
  }

  function showTrailer() {
    const movie = state.movie;
    if (!movie || !S.isSafeLink(movie.trailerEmbedUrl)) return;
    window.clearInterval(state.unlockTimer);
    $('unlockIdle').hidden = true;
    $('unlockProgress').hidden = true;
    $('unlockReady').hidden = false;
    const frame = $('playerFrame');
    if (movie.trailerEmbedType === 'iframe') {
      frame.innerHTML = '<iframe src="' + esc(movie.trailerEmbedUrl) + '" allow="autoplay; fullscreen" allowfullscreen referrerpolicy="no-referrer" title="Trailer: ' + esc(movie.title) + '"></iframe>';
    } else if (movie.trailerEmbedType === 'video') {
      frame.innerHTML = '<video src="' + esc(movie.trailerEmbedUrl) + '" controls playsinline autoplay></video>';
    } else {
      frame.innerHTML = '<div class="player-empty"><strong>Trailer cannot be played here</strong><span>Use "Open Trailer" above.</span></div>';
    }
    $('playerNote').textContent = 'You are watching the trailer for "' + movie.title + '".';
    $('trailerBtn').textContent = '▶ Playing trailer';
    track('trailer_play', 'Trailer');
  }

  function updateFavButton() {
    const movie = state.movie;
    const btn = $('favToggleBtn');
    if (!btn || !movie) return;
    const fav = S.isFavorite(movie.id);
    btn.classList.toggle('active', fav);
    btn.setAttribute('aria-pressed', String(fav));
    btn.innerHTML = (fav ? '♥ <span>In Favorites</span>' : '♡ <span>Add to Favorites</span>');
  }

  function renderUserUi() {
    const profile = S.getProfile();
    const label = (profile && profile.loggedIn) ? (profile.name || 'My Account') : 'Log In / Sign Up';
    if ($('accountLink')) $('accountLink').textContent = label;
    if ($('mobileAccountLink')) $('mobileAccountLink').textContent = label;
  }

  function bindEvents() {
    const menuToggle = $('menuToggle');
    const mobileMenu = $('mobileMenu');
    function setMenu(open) {
      menuToggle.classList.toggle('active', open);
      mobileMenu.classList.toggle('open', open);
      menuToggle.setAttribute('aria-expanded', String(open));
      mobileMenu.setAttribute('aria-hidden', String(!open));
    }
    menuToggle.addEventListener('click', function () { setMenu(!menuToggle.classList.contains('active')); });
    mobileMenu.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', function () { setMenu(false); }); });

    $('watchNowBtn').addEventListener('click', function () {
      const movie = state.movie;
      if (!movie) return;
      if (isSeries(movie)) {
        const section = $('seriesSection');
        section.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const first = section.querySelector('.episode-row:not([disabled])');
        if (first) first.focus();
        return;
      }
      startUnlock(state.activeItem || sourceTargets(movie)[0]);
      $('watchPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('unlockBtn').addEventListener('click', function () { startUnlock(state.activeItem || sourceTargets(state.movie)[0]); });
    $('trailerBtn').addEventListener('click', showTrailer);
    $('openTrailerExternalBtn').addEventListener('click', function () { track('trailer_click', 'Trailer'); });
    $('openExternalBtn').addEventListener('click', function () {
      track('link_click', (state.activeItem && state.activeItem.source) || (state.movie && state.movie.source));
    });
    $('favToggleBtn').addEventListener('click', function () {
      if (!state.movie) return;
      S.toggleFavorite(state.movie.id);
      track('favorite_add');
      updateFavButton();
    });
    $('copyLinkBtn').addEventListener('click', function () {
      const item = state.activeItem || state.movie;
      if (!item || !S.isSafeLink(item.link)) return;
      track('link_copy', item.source || (state.movie && state.movie.source));
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(item.link).then(function () {
          $('playerNote').textContent = 'Link copied!';
        }).catch(function () { $('playerNote').textContent = item.link; });
      } else {
        $('playerNote').textContent = item.link;
      }
    });
    $('copyPageLinkBtn').addEventListener('click', function () {
      const url = window.location.href;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () {
          $('pageNote').textContent = 'Movie page link copied!';
        }).catch(function () { $('pageNote').textContent = url; });
      } else {
        $('pageNote').textContent = url;
      }
    });

    $('seasonTabs').addEventListener('click', function (e) {
      const btn = e.target.closest('.season-tab[data-season]');
      if (!btn) return;
      state.selectedSeason = Number(btn.getAttribute('data-season')) || 0;
      $('seasonTabs').querySelectorAll('.season-tab').forEach(function (b, i) {
        b.classList.toggle('active', i === state.selectedSeason);
        b.setAttribute('aria-selected', String(i === state.selectedSeason));
      });
      renderEpisodes();
    });
    $('episodeList').addEventListener('click', function (e) {
      const btn = e.target.closest('.episode-row[data-episode]');
      if (!btn || !state.movie || !isSeries(state.movie)) return;
      const season = state.movie.seasons[state.selectedSeason] || state.movie.seasons[0];
      const ep = season && season.episodes[Number(btn.getAttribute('data-episode'))];
      if (!ep || !S.isSafeLink(ep.link)) return;
      startUnlock({
        link: String(ep.link).trim(),
        source: ep.source || season.name || state.movie.source || 'Episode',
        title: ep.title || ('Episode ' + ep.number),
        embedUrl: S.isSafeLink(ep.embedUrl) ? ep.embedUrl : null,
        embedType: ep.embedType || null
      }, { season: season.name, episode: ep.number });
      $('watchPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    // Download link click analytics (href handles navigation/opening; never cross-movie)
    document.addEventListener('click', function (e) {
      const dl = e.target.closest('[data-download-index]');
      if (dl && state.downloads[Number(dl.getAttribute('data-download-index'))]) {
        track('download_click', state.downloads[Number(dl.getAttribute('data-download-index'))].label);
      }
      const card = e.target.closest('#relatedGrid .movie-card[data-id]');
      if (card) window.location.href = 'movie.html?id=' + encodeURIComponent(card.getAttribute('data-id'));
    });
    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('#relatedGrid .movie-card[data-id]')) {
        e.preventDefault();
        window.location.href = 'movie.html?id=' + encodeURIComponent(e.target.closest('#relatedGrid .movie-card[data-id]').getAttribute('data-id'));
      }
    });
  }

  async function load() {
    renderUserUi();
    const res = await S.refreshCatalog();
    state.movies = res.movies || [];
    const movie = findMovie();
    $('detailMain').hidden = false;
    $('notFound').hidden = true;

    if (!movie) {
      $('detailMain').hidden = true;
      $('notFound').hidden = false;
      document.title = 'Movie not found — MOVIEHUB';
      return;
    }

    state.movie = movie;
    state.activeItem = sourceTargets(movie)[0] || null;
    renderHeader(movie);
    renderHero(movie);
    renderDownload(movie);
    renderFacts(movie);
    renderSources(movie);
    renderTrailer(movie);
    renderSeries(movie);
    renderRelated(movie);
    resetUnlock();

    // Count one view per movie per browser session
    const viewKey = 'mh_view_' + movie.id;
    try {
      if (!sessionStorage.getItem(viewKey)) {
        sessionStorage.setItem(viewKey, '1');
        track('view', movie.source);
      }
    } catch (e) {
      track('view', movie.source);
    }
  }

  bindEvents();
  load();
})();
