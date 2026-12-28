/**
 * MovieHub - Static frontend (vanilla JS, no API / no server required).
 * Loads movies from data/movies.js (or local browser overrides),
 * renders the slideshow & catalog, and handles the unlock flow & local favorites.
 */
(function () {
  'use strict';

  const S = window.MovieHubStatic;

  const state = {
    movies: [],
    genre: 'all',
    query: '',
    sort: 'newest',
    onlyFavorites: false,
    slideIndex: 0,
    slideMovies: [],
    slideTimer: null,
    currentMovie: null,
    activeItem: null,
    selectedSeason: 0,
    unlockTimer: null,
    lastFocused: null
  };

  const $ = function (id) { return document.getElementById(id); };

  function track(event, movieId, source, meta) {
    S.track(event, movieId, source, meta);
  }

  // ----------------------------
  // Helpers
  // ----------------------------
  function escapeHtml(str) { return S.escapeHtml(str); }

  function starIcon() {
    return '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="vertical-align:-1px;">' +
      '<path d="M12 3.8l2.95 5.98 6.6.96-4.78 4.66 1.13 6.58L12 18.87 6.1 21.98l1.13-6.58L2.45 10.74l6.6-.96L12 3.8z"/></svg>';
  }

  function playIcon(size) {
    const s = size || 26;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<path d="M8 5.5v13l11-6.5L8 5.5z"/></svg>';
  }

  function posterMarkup(movie) {
    if (S.isImageUrl(movie.poster)) {
      return '<img src="' + escapeHtml(movie.poster) + '" alt="Poster of ' + escapeHtml(movie.title) + '" loading="lazy" onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\';">' +
        '<div class="poster-fallback" style="display:none"><div class="poster-icon">' + playIcon(26) + '</div>' +
        '<span class="poster-initial" aria-hidden="true">' + escapeHtml(String(movie.title || '?').charAt(0).toUpperCase()) + '</span></div>';
    }
    return '<div class="poster-fallback"><div class="poster-icon">' + playIcon(26) + '</div>' +
      '<span class="poster-initial" aria-hidden="true">' + escapeHtml(String(movie.title || '?').charAt(0).toUpperCase()) + '</span></div>';
  }

  function isNew(movie) {
    if (!movie.createdAt) return false;
    const age = Date.now() - new Date(movie.createdAt).getTime();
    return Number.isFinite(age) && age >= 0 && age < 14 * 24 * 60 * 60 * 1000;
  }

  function isFavorite(movieId) {
    return S.isFavorite(movieId);
  }

  // Movie cards always open the dedicated Movie Details page (never an external link).
  function navigateToMovie(id) {
    if (!id) return;
    window.location.href = 'movie.html?id=' + encodeURIComponent(String(id));
  }

  function isSeries(movie) {
    return Boolean(movie && movie.isSeries && Array.isArray(movie.seasons) && movie.seasons.length);
  }

  function episodeTotal(movie) {
    if (!isSeries(movie)) return 0;
    return movie.seasons.reduce(function (sum, s) { return sum + ((s.episodes || []).length); }, 0);
  }

  function movieCardMarkup(movie) {
    const fav = isFavorite(movie.id);
    const series = isSeries(movie);
    return (
      '<article class="movie-card" data-id="' + escapeHtml(movie.id) + '" tabindex="0" role="button" aria-label="View ' + escapeHtml(movie.title) + '">' +
        '<div class="movie-poster">' +
          posterMarkup(movie) +
          '<div class="poster-overlay" aria-hidden="true"></div>' +
          '<div class="movie-badges">' +
            (series ? '<span class="movie-series-badge">SERIES</span>' : (isNew(movie) ? '<span class="movie-new-badge">New</span>' : '<span></span>')) +
            '<span style="display:inline-flex;gap:6px;align-items:flex-start;">' +
              '<span class="movie-rating-badge">' + starIcon() + ' ' + Number(movie.rating || 0).toFixed(1) + '</span>' +
              '<button class="card-fav-btn' + (fav ? ' active' : '') + '" data-fav="' + escapeHtml(movie.id) + '" aria-label="Add to favorites" aria-pressed="' + fav + '">' + (fav ? '♥' : '♡') + '</button>' +
            '</span>' +
          '</div>' +
        '</div>' +
        '<div class="movie-card-body">' +
          '<p class="movie-genre">' + escapeHtml(movie.genre || 'Film') + (series ? ' · ' + movie.seasons.length + ' Season' + (movie.seasons.length > 1 ? 's' : '') : '') + '</p>' +
          '<h3 class="movie-title">' + escapeHtml(movie.title) + '</h3>' +
          '<div class="movie-meta"><span>' + escapeHtml(movie.year) + '</span>' +
            '<span class="meta-dot" aria-hidden="true"></span><span>' + (series ? episodeTotal(movie) + ' Episodes' : escapeHtml(movie.quality || 'HD')) + '</span></div>' +
          '<div class="movie-source"><span class="source-dot" aria-hidden="true"></span>' + escapeHtml(movie.source || 'Link') + '</div>' +
        '</div>' +
      '</article>'
    );
  }

  function bgStyle(movie) {
    const img = S.isImageUrl(movie.backdrop) ? movie.backdrop
      : S.isImageUrl(movie.poster) ? movie.poster
      : null;
    if (img) {
      return 'style="background-image:url(\'' + String(img).replace(/'/g, '%27') + '\')"';
    }
    return 'style="background:radial-gradient(ellipse at 60% 40%,#2b4570 0%,#101828 70%)"';
  }

  // ----------------------------
  // Slideshow
  // ----------------------------
  function renderSlides() {
    const featured = state.movies.filter(function (m) { return m.featured; });
    state.slideMovies = (featured.length ? featured : state.movies).slice(0, 6);

    $('slides').innerHTML = state.slideMovies.map(function (m, i) {
      return '<div class="slide' + (i === 0 ? ' active' : '') + '" data-slide="' + i + '" ' + bgStyle(m) + '></div>';
    }).join('');

    $('slideDots').innerHTML = state.slideMovies.map(function (m, i) {
      return '<button class="slide-dot' + (i === 0 ? ' active' : '') + '" data-dot="' + i + '" role="tab" aria-selected="' + (i === 0) + '" aria-label="Movie ' + (i + 1) + ': ' + escapeHtml(m.title) + '"></button>';
    }).join('');

    state.slideIndex = 0;
    renderSlideCopy();
    startSlideTimer();
  }

  function renderSlideCopy() {
    const movie = state.slideMovies[state.slideIndex];
    if (!movie) {
      $('slideCopy').innerHTML = '<h1 class="slide-title">Welcome to <span class="accent">MOVIEHUB</span></h1>' +
        '<p class="slide-desc">No movies yet. Check back soon.</p>' +
        '<div class="slide-actions"><a href="account.html" class="btn btn-primary">Log In / Sign Up</a></div>';
      return;
    }

    $('slideCopy').innerHTML =
      '<div class="slide-badges">' +
        (isSeries(movie) ? '<span class="badge badge-new">TV Series</span>' : '<span class="badge badge-new">New</span>') +
        '<span class="badge">' + escapeHtml(movie.genre) + '</span>' +
        '<span class="badge badge-source">' + escapeHtml(movie.source || 'Link') + '</span>' +
      '</div>' +
      '<h1 class="slide-title">' + escapeHtml(movie.title) + '</h1>' +
      '<p class="slide-desc">' + escapeHtml(movie.description || 'Click to see details and how to open this movie.') + '</p>' +
      '<div class="slide-meta-row">' +
        '<span class="modal-rating">' + starIcon() + ' ' + Number(movie.rating || 0).toFixed(1) + '</span>' +
        '<span class="meta-dot" aria-hidden="true"></span><span>' + escapeHtml(movie.year) + '</span>' +
        '<span class="meta-dot" aria-hidden="true"></span><span>' + escapeHtml(movie.quality || 'HD') + '</span>' +
      '</div>' +
      '<div class="slide-actions">' +
        '<button class="btn btn-primary" id="slideWatchBtn">' + playIcon(16) + ' ' + (isSeries(movie) ? 'View Episodes' : 'Watch Movie') + '</button>' +
        '<a href="#movies" class="btn btn-ghost">Browse More</a>' +
      '</div>';

    const watchBtn = $('slideWatchBtn');
    if (watchBtn) watchBtn.addEventListener('click', function () { navigateToMovie(movie.id); });
  }

  function goToSlide(index) {
    if (!state.slideMovies.length) return;
    state.slideIndex = (index + state.slideMovies.length) % state.slideMovies.length;

    document.querySelectorAll('.slide').forEach(function (el, i) {
      el.classList.toggle('active', i === state.slideIndex);
    });
    document.querySelectorAll('.slide-dot').forEach(function (el, i) {
      el.classList.toggle('active', i === state.slideIndex);
      el.setAttribute('aria-selected', String(i === state.slideIndex));
    });

    const copy = $('slideCopy');
    copy.style.animation = 'none';
    void copy.offsetWidth;
    copy.style.animation = '';
    renderSlideCopy();
    startSlideTimer();
  }

  function startSlideTimer() {
    window.clearInterval(state.slideTimer);
    if (state.slideMovies.length < 2) return;
    state.slideTimer = window.setInterval(function () {
      if (document.visibilityState === 'visible') goToSlide(state.slideIndex + 1);
    }, 5500);
  }

  // ----------------------------
  // Catalog & new movies
  // ----------------------------
  function getFiltered() {
    const term = state.query.trim().toLowerCase();
    let list = state.movies.filter(function (m) {
      const matchesGenre = state.genre === 'all' || m.genre === state.genre;
      const matchesFav = !state.onlyFavorites || isFavorite(m.id);
      const hay = (m.title + ' ' + m.description + ' ' + m.genre + ' ' + (m.source || '')).toLowerCase();
      return matchesGenre && matchesFav && (!term || hay.includes(term));
    });
    list.sort(function (a, b) {
      if (state.sort === 'rating') return (b.rating || 0) - (a.rating || 0);
      if (state.sort === 'title') return String(a.title).localeCompare(String(b.title));
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
    return list;
  }

  function renderCatalog() {
    const newMovies = state.movies.slice().sort(function (a, b) {
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    }).slice(0, 4);
    $('newGrid').innerHTML = newMovies.map(movieCardMarkup).join('');

    const filtered = getFiltered();
    $('resultsMeta').textContent = filtered.length + ' movies found';
    $('movieGrid').innerHTML = filtered.map(movieCardMarkup).join('');
    $('emptyState').hidden = filtered.length > 0;
  }

  // ----------------------------
  // Modal & unlock flow
  // ----------------------------
  function renderSeries(movie) {
    const section = $('seriesSection');
    if (!isSeries(movie)) {
      section.hidden = true;
      $('seasonTabs').innerHTML = '';
      $('episodeList').innerHTML = '';
      return;
    }
    section.hidden = false;
    state.selectedSeason = 0;

    $('seasonTabs').innerHTML = movie.seasons.map(function (s, idx) {
      return '<button class="season-tab' + (idx === 0 ? ' active' : '') + '" data-season="' + idx + '" role="tab" aria-selected="' + (idx === 0) + '">' +
        escapeHtml(s.name || ('Season ' + (s.season || idx + 1))) +
        '<span class="season-tab-count">' + (s.episodes || []).length + '</span></button>';
    }).join('');

    renderEpisodes();
  }

  function renderEpisodes() {
    const movie = state.currentMovie;
    if (!movie || !isSeries(movie)) return;
    const season = movie.seasons[state.selectedSeason] || movie.seasons[0];
    const episodes = season.episodes || [];

    $('episodeList').innerHTML = episodes.map(function (ep, idx) {
      return '<button class="episode-row" data-episode="' + idx + '">' +
        '<span class="episode-num">' + playIcon(13) + '</span>' +
        '<span class="episode-info">' +
          '<span class="episode-title">Episode ' + escapeHtml(ep.number || idx + 1) + ' · ' + escapeHtml(ep.title || ('Episode ' + (idx + 1))) + '</span>' +
          '<span class="episode-meta">' + escapeHtml(ep.source || movie.source || 'Link') + '</span>' +
        '</span>' +
        '<span class="episode-play">Watch →</span>' +
      '</button>';
    }).join('');
  }

  function openModal(id) {
    const movie = state.movies.find(function (m) { return String(m.id) === String(id); });
    if (!movie) return;

    state.currentMovie = movie;
    state.activeItem = movie;
    state.lastFocused = document.activeElement;
    resetUnlock();

    $('modalPoster').innerHTML = posterMarkup(movie);
    $('modalBadges').innerHTML =
      (isSeries(movie) ? '<span class="badge badge-new">TV Series</span>' : (isNew(movie) ? '<span class="badge badge-new">New</span>' : '')) +
      '<span class="badge">' + escapeHtml(movie.genre || 'Film') + '</span>' +
      '<span class="badge badge-source">' + escapeHtml(movie.source || 'Link') + '</span>';
    $('modalTitle').textContent = movie.title;
    $('modalMeta').innerHTML =
      '<span class="modal-rating">' + starIcon() + ' ' + Number(movie.rating || 0).toFixed(1) + ' / 10</span>' +
      '<span class="meta-dot" aria-hidden="true"></span><span>' + escapeHtml(movie.year) + '</span>' +
      '<span class="meta-dot" aria-hidden="true"></span><span>' +
        (isSeries(movie) ? movie.seasons.length + ' Season' + (movie.seasons.length > 1 ? 's' : '') + ' · ' + episodeTotal(movie) + ' Episodes' : escapeHtml(movie.quality || 'HD')) +
      '</span>';
    $('modalDesc').textContent = movie.description || '';
    updateFavButton();

    renderSeries(movie);

    const downloads = S.getDownloadLinks(movie);
    const downloadBtn = $('modalDownloadBtn');
    if (downloadBtn) {
      downloadBtn.hidden = downloads.length === 0;
      if (downloads.length) {
        downloadBtn.href = downloads[0].url;
        if (downloads[0].url.startsWith('/')) {
          downloadBtn.removeAttribute('target');
          downloadBtn.setAttribute('download', '');
        } else {
          downloadBtn.setAttribute('target', '_blank');
          downloadBtn.removeAttribute('download');
        }
      }
    }
    $('openExternalBtn').href = movie.link;
    $('openExternalLabel').textContent = movie.source || 'link';
    $('openExternalBtn').hidden = true; // shown only if a link cannot be played on the site
    $('unlockBtn').hidden = isSeries(movie);
    $('unlockHint').textContent = isSeries(movie)
      ? 'Select an episode above to unlock and watch it here.'
      : 'Click "Unlock Movie" to access the ' + (movie.source || 'link') + ' link.';

    // Trailer controls
    const trailerActions = $('trailerActions');
    const trailerBtn = $('watchTrailerBtn');
    const trailerExt = $('openTrailerExternalBtn');
    const hasTrailer = Boolean(movie.trailerUrl || movie.trailerEmbedUrl);
    trailerActions.hidden = !hasTrailer;
    trailerBtn.textContent = '▶ Watch Trailer';
    trailerBtn.hidden = !movie.trailerEmbedUrl;
    // Only show the external trailer button when the trailer cannot be played here
    trailerExt.hidden = !(movie.trailerUrl && !movie.trailerEmbedUrl);
    if (movie.trailerUrl) trailerExt.href = movie.trailerUrl;

    $('movieModal').classList.add('open');
    $('movieModal').setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    $('movieModal').querySelector('.modal-close').focus();

    // Count one view per movie per browser session
    const viewKey = 'mh_view_' + movie.id;
    try {
      if (!sessionStorage.getItem(viewKey)) {
        sessionStorage.setItem(viewKey, '1');
        track('view', movie.id, movie.source);
      }
    } catch (e) {
      track('view', movie.id, movie.source);
    }
  }

  function resetUnlock() {
    window.clearInterval(state.unlockTimer);
    state.activeItem = state.currentMovie;
    $('unlockIdle').hidden = false;
    $('unlockProgress').hidden = true;
    $('unlockReady').hidden = true;
    $('progressFill').style.width = '0%';
    $('countdownText').textContent = '3';
    $('playerFrame').innerHTML = '';
    $('modalNote').textContent = '';
    const trailerBtn = $('watchTrailerBtn');
    if (trailerBtn) trailerBtn.textContent = '▶ Watch Trailer';
  }

  function closeModal() {
    window.clearInterval(state.unlockTimer);
    $('movieModal').classList.remove('open');
    $('movieModal').setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    state.currentMovie = null;
    state.activeItem = null;
    if (state.lastFocused && typeof state.lastFocused.focus === 'function') state.lastFocused.focus();
  }

  function startUnlock(item, meta) {
    const movie = state.currentMovie;
    const target = item || state.activeItem || movie;
    if (!movie || !target) return;

    state.activeItem = target;
    track('unlock', movie.id, target.source || movie.source, meta || null);
    $('unlockIdle').hidden = true;
    $('unlockProgress').hidden = false;
    $('unlockReady').hidden = true;
    $('modalNote').textContent = '';

    const total = 3; // seconds
    let elapsed = 0;
    $('progressFill').style.width = '0%';
    $('countdownText').textContent = String(total);

    window.clearInterval(state.unlockTimer);
    state.unlockTimer = window.setInterval(function () {
      elapsed += 0.1;
      const pct = Math.min(100, (elapsed / total) * 100);
      $('progressFill').style.width = pct + '%';
      $('countdownText').textContent = String(Math.max(0, Math.ceil(total - elapsed)));
      if (elapsed >= total) {
        window.clearInterval(state.unlockTimer);
        showReady(target);
      }
    }, 100);
  }

  function showReady(item) {
    const movie = state.currentMovie;
    const target = item || movie;
    if (!target) return;
    $('unlockProgress').hidden = true;
    $('unlockReady').hidden = false;

    $('openExternalBtn').href = target.link;
    $('openExternalLabel').textContent = target.source || movie.source || 'link';
    $('openExternalBtn').hidden = Boolean(target.embedUrl && (target.embedType === 'iframe' || target.embedType === 'video'));

    const title = target.title && target !== movie
      ? movie.title + ' — ' + (target.title || ('Episode ' + target.number))
      : movie.title;

    const frame = $('playerFrame');
    if (target.embedUrl && target.embedType === 'iframe') {
      frame.innerHTML = '<iframe src="' + escapeHtml(target.embedUrl) + '" allow="autoplay; fullscreen" allowfullscreen referrerpolicy="no-referrer" title="' + escapeHtml(title) + '"></iframe>';
    } else if (target.embedUrl && target.embedType === 'video') {
      frame.innerHTML = '<video src="' + escapeHtml(target.embedUrl) + '" controls playsinline></video>';
    } else {
      frame.innerHTML =
        '<div class="player-empty">' +
          '<strong>' + escapeHtml(target.source || 'Link') + ' does not allow in-site playback</strong>' +
          '<span>That website blocks embedding, so use "Open ' + escapeHtml(target.source || 'link') + '" below or copy the link.</span>' +
        '</div>';
    }
  }

  function showTrailer(movie) {
    if (!movie || !movie.trailerEmbedUrl) return;
    $('unlockIdle').hidden = true;
    $('unlockProgress').hidden = true;
    $('unlockReady').hidden = false;
    const frame = $('playerFrame');
    if (movie.trailerEmbedType === 'iframe') {
      frame.innerHTML = '<iframe src="' + escapeHtml(movie.trailerEmbedUrl) + '" allow="autoplay; fullscreen" allowfullscreen referrerpolicy="no-referrer" title="Trailer: ' + escapeHtml(movie.title) + '"></iframe>';
    } else if (movie.trailerEmbedType === 'video') {
      frame.innerHTML = '<video src="' + escapeHtml(movie.trailerEmbedUrl) + '" controls playsinline autoplay></video>';
    } else {
      frame.innerHTML = '<div class="player-empty"><strong>Trailer cannot be played here</strong><span>Click "Open Trailer" above to open it in a new tab.</span></div>';
    }
    $('modalNote').textContent = 'You are watching the trailer for "' + movie.title + '". ' +
      (isSeries(movie) ? 'Select an episode above to watch it.' : 'Click "Unlock Movie" to access the full movie.');
    const btn = $('watchTrailerBtn');
    if (btn) btn.textContent = '▶ Playing trailer';
    track('trailer_play', movie.id, 'Trailer');
  }

  function updateFavButton() {
    const movie = state.currentMovie;
    const btn = $('favToggleBtn');
    if (!btn) return;
    const fav = movie ? isFavorite(movie.id) : false;
    btn.classList.toggle('active', fav);
    btn.setAttribute('aria-pressed', String(fav));
    btn.innerHTML = (fav ? '♥ <span>In Favorites</span>' : '♡ <span>Add to Favorites</span>');
  }

  function toggleFavorite(movieId) {
    const added = S.toggleFavorite(movieId);
    track(added ? 'favorite_add' : 'favorite_remove', movieId);
    renderCatalog();
    renderUserUi();
    if (state.currentMovie && state.currentMovie.id === movieId) updateFavButton();
  }

  function renderUserUi() {
    const profile = S.getProfile();
    const loggedIn = Boolean(profile && profile.loggedIn);
    const count = S.getFavorites().length;
    const link = $('accountLink');
    const mobileLink = $('mobileAccountLink');
    const favBtn = $('favFilterBtn');
    const label = loggedIn ? (profile.name || 'My Account') : 'Log In / Sign Up';
    if (link) link.textContent = label;
    if (mobileLink) mobileLink.textContent = label;
    if (favBtn) favBtn.hidden = !loggedIn;
    renderCatalog();
  }

  function scrollToResults() {
    const target = $('movies');
    if (!target) return;
    const top = target.getBoundingClientRect().top + window.scrollY - 80;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }

  // ----------------------------
  // Events
  // ----------------------------
  function bindEvents() {
    $('slidePrev').addEventListener('click', function () { goToSlide(state.slideIndex - 1); });
    $('slideNext').addEventListener('click', function () { goToSlide(state.slideIndex + 1); });
    $('slideDots').addEventListener('click', function (e) {
      const dot = e.target.closest('[data-dot]');
      if (dot) goToSlide(Number(dot.getAttribute('data-dot')));
    });

    const slideshow = $('home');
    slideshow.addEventListener('mouseenter', function () { window.clearInterval(state.slideTimer); });
    slideshow.addEventListener('mouseleave', startSlideTimer);

    $('searchInput').addEventListener('input', function (e) {
      state.query = e.target.value;
      renderCatalog();
    });
    $('searchInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        scrollToResults();
      }
    });
    $('sortSelect').addEventListener('change', function (e) {
      state.sort = e.target.value;
      renderCatalog();
      scrollToResults();
    });
    $('genreFilters').addEventListener('click', function (e) {
      const favBtn = e.target.closest('#favFilterBtn');
      if (favBtn) {
        state.onlyFavorites = !state.onlyFavorites;
        favBtn.classList.toggle('active', state.onlyFavorites);
        renderCatalog();
        scrollToResults();
        return;
      }
      const btn = e.target.closest('.filter-btn');
      if (!btn) return;
      state.genre = btn.getAttribute('data-genre') || 'all';
      $('genreFilters').querySelectorAll('.filter-btn').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      renderCatalog();
      scrollToResults();
    });

    // Movie card click / keyboard (favorite button handled separately)
    document.addEventListener('click', function (e) {
      const fav = e.target.closest('[data-fav]');
      if (fav) {
        e.stopPropagation();
        toggleFavorite(fav.getAttribute('data-fav'));
        return;
      }
      const card = e.target.closest('.movie-card[data-id]');
      if (card) navigateToMovie(card.getAttribute('data-id'));
    });
    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.movie-card[data-id]')) {
        e.preventDefault();
        navigateToMovie(e.target.closest('.movie-card[data-id]').getAttribute('data-id'));
      }
      if (e.key === 'Escape' && $('movieModal').classList.contains('open')) closeModal();
    });

    $('movieModal').addEventListener('click', function (e) {
      if (e.target.closest('[data-close-modal]')) { closeModal(); return; }
      const seasonBtn = e.target.closest('.season-tab[data-season]');
      if (seasonBtn) {
        state.selectedSeason = Number(seasonBtn.getAttribute('data-season')) || 0;
        $('seasonTabs').querySelectorAll('.season-tab').forEach(function (b, i) {
          b.classList.toggle('active', i === state.selectedSeason);
          b.setAttribute('aria-selected', String(i === state.selectedSeason));
        });
        renderEpisodes();
        return;
      }
      const epBtn = e.target.closest('.episode-row[data-episode]');
      if (epBtn && state.currentMovie) {
        const season = state.currentMovie.seasons[state.selectedSeason];
        const ep = season && season.episodes[Number(epBtn.getAttribute('data-episode'))];
        if (ep) {
          startUnlock(ep, { season: season.name || ('Season ' + season.season), episode: ep.number });
        }
      }
    });
    $('unlockBtn').addEventListener('click', function () { startUnlock(); });
    $('watchTrailerBtn').addEventListener('click', function () {
      if (state.currentMovie) showTrailer(state.currentMovie);
    });
    $('openTrailerExternalBtn').addEventListener('click', function () {
      const movie = state.currentMovie;
      if (movie) track('trailer_click', movie.id, 'Trailer');
    });
    $('openExternalBtn').addEventListener('click', function () {
      const movie = state.currentMovie;
      if (movie) track('link_click', movie.id, (state.activeItem && state.activeItem.source) || movie.source);
    });
    const modalDownloadBtn = $('modalDownloadBtn');
    if (modalDownloadBtn) modalDownloadBtn.addEventListener('click', function () {
      const movie = state.currentMovie;
      if (movie) track('download_click', movie.id, 'Download');
    });
    $('favToggleBtn').addEventListener('click', function () {
      if (state.currentMovie) toggleFavorite(state.currentMovie.id);
    });
    $('copyLinkBtn').addEventListener('click', function () {
      const movie = state.currentMovie;
      const item = state.activeItem || movie;
      if (!movie || !item) return;
      track('link_copy', movie.id, item.source || movie.source);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(item.link).then(function () {
          $('modalNote').textContent = 'Link copied!';
        }).catch(function () { $('modalNote').textContent = item.link; });
      } else {
        $('modalNote').textContent = item.link;
      }
    });

    // Mobile menu
    const menuToggle = $('menuToggle');
    const mobileMenu = $('mobileMenu');
    function setMenu(open) {
      menuToggle.classList.toggle('active', open);
      mobileMenu.classList.toggle('open', open);
      menuToggle.setAttribute('aria-expanded', String(open));
      mobileMenu.setAttribute('aria-hidden', String(!open));
    }
    menuToggle.addEventListener('click', function () { setMenu(!menuToggle.classList.contains('active')); });
    mobileMenu.querySelectorAll('a').forEach(function (link) {
      link.addEventListener('click', function () { setMenu(false); });
    });

    // Smooth scroll with fixed header offset
    document.querySelectorAll('a[href^="#"]').forEach(function (anchor) {
      anchor.addEventListener('click', function (e) {
        const targetId = anchor.getAttribute('href');
        if (!targetId || targetId === '#') return;
        const target = document.querySelector(targetId);
        if (!target) return;
        e.preventDefault();
        const top = target.getBoundingClientRect().top + window.scrollY - 80;
        window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        document.querySelectorAll('.nav-link').forEach(function (l) { l.classList.remove('active'); });
        const match = document.querySelector('.nav-link[href="' + targetId + '"]');
        if (match) match.classList.add('active');
      });
    });
  }

  // ----------------------------
  // Init (fully local — no fetch)
  // ----------------------------
  async function load() {
    const res = await S.refreshCatalog();
    state.movies = res.movies;
    renderSlides();
    renderUserUi();

    const params = new URLSearchParams(window.location.search);
    const movieId = params.get('movie');
    if (movieId) openModal(movieId);
  }

  bindEvents();
  load();
})();
