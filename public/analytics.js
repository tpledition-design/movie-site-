/**
 * Analytics dashboard (static, local browser data only) - reads MovieHubStatic.getEvents().
 */
(function () {
  'use strict';

  var S = window.MovieHubStatic;
  var days = 14;
  var $ = function (id) { return document.getElementById(id); };

  function escapeHtml(str) { return S.escapeHtml(str); }
  function num(n) { return Number(n || 0).toLocaleString('en-US'); }

  function shortDate(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  }

  function dayKey(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var da = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + da;
  }

  function eventLabel(type) {
    var map = {
      view: 'Viewed',
      unlock: 'Unlocked movie',
      link_click: 'Clicked link',
      link_copy: 'Copied link',
      favorite_add: 'Added to favorites',
      favorite_remove: 'Removed from favorites',
      trailer_play: 'Played trailer',
      trailer_click: 'Clicked trailer link',
      movie_add: 'Added movie'
    };
    return map[type] || type;
  }

  function showKpis(totals, period, periodDays) {
    var cards = [
      { label: 'Views (' + periodDays + 'd)', value: period.views, total: totals.views, color: '#f5c451' },
      { label: 'Unlocks (' + periodDays + 'd)', value: period.unlocks, total: totals.unlocks, color: '#6fa8ff' },
      { label: 'Link clicks (' + periodDays + 'd)', value: period.linkClicks, total: totals.linkClicks, color: '#5ad19a' },
      { label: 'Movies', value: totals.movies, sub: totals.favorites + ' favorites (this browser)', color: '#ff8a5b' },
      { label: 'Events', value: totals.events, sub: 'Stored locally', color: '#c89bff' }
    ];
    $('kpiGrid').innerHTML = cards.map(function (c) {
      return '<div class="kpi-card">' +
        '<div class="kpi-label">' + escapeHtml(c.label) + '</div>' +
        '<div class="kpi-value" style="color:' + c.color + '">' + num(c.value) + '</div>' +
        '<div class="kpi-sub">' + escapeHtml(c.sub || ('Total: ' + num(c.total))) + '</div>' +
      '</div>';
    }).join('');
  }

  function showChart(series) {
    var max = 1;
    series.forEach(function (d) {
      max = Math.max(max, d.views, d.unlocks, d.linkClicks);
    });
    var colors = { views: '#f5c451', unlocks: '#6fa8ff', linkClicks: '#5ad19a' };
    $('chart').innerHTML = series.map(function (d) {
      var bars = ['views', 'unlocks', 'linkClicks'].map(function (key) {
        var h = Math.round((d[key] / max) * 100);
        return '<div class="chart-bar" style="height:' + Math.max(h, d[key] ? 3 : 0) + '%;background:' + colors[key] + '" title="' + key + ': ' + d[key] + '"></div>';
      }).join('');
      return '<div class="chart-col" title="' + escapeHtml(d.day) + ' — views ' + d.views + ', unlocks ' + d.unlocks + ', clicks ' + d.linkClicks + '">' +
        '<div class="chart-bars">' + bars + '</div>' +
        '<div class="chart-day">' + escapeHtml(shortDate(d.day)) + '</div>' +
      '</div>';
    }).join('');
  }

  function showTopMovies(movies) {
    if (!movies.length) {
      $('topMoviesBody').innerHTML = '<tr><td colspan="4" class="table-empty">No movies yet.</td></tr>';
      return;
    }
    $('topMoviesBody').innerHTML = movies.map(function (m) {
      return '<tr>' +
        '<td><div class="table-title">' + escapeHtml(m.title) + '</div><div class="table-sub">' + escapeHtml(m.genre) + ' · ' + escapeHtml(m.source || 'Link') + '</div></td>' +
        '<td>' + num(m.views) + '</td>' +
        '<td>' + num(m.unlocks) + '</td>' +
        '<td>' + num(m.linkClicks) + '</td>' +
      '</tr>';
    }).join('');
  }

  function showSources(sources) {
    if (!sources.length) {
      $('sourcesList').innerHTML = '<p class="field-hint">No link clicks in this period.</p>';
      return;
    }
    var max = sources[0].clicks || 1;
    $('sourcesList').innerHTML = sources.map(function (s) {
      var pct = Math.round((s.clicks / max) * 100);
      return '<div class="source-row">' +
        '<div class="source-row-top"><span>' + escapeHtml(s.source) + '</span><strong>' + num(s.clicks) + '</strong></div>' +
        '<div class="source-track"><div class="source-fill" style="width:' + pct + '%"></div></div>' +
      '</div>';
    }).join('');
  }

  function showRecent(events) {
    if (!events.length) {
      $('recentList').innerHTML = '<p class="field-hint">No events yet.</p>';
      return;
    }
    $('recentList').innerHTML = events.map(function (e) {
      var movie = e.movie_title ? ' · ' + escapeHtml(e.movie_title) : '';
      return '<div class="admin-item">' +
        '<div class="admin-item-info">' +
          '<div class="admin-item-title">' + escapeHtml(eventLabel(e.type)) + '</div>' +
          '<div class="admin-item-meta">' + escapeHtml(shortDate(e.created_at)) + ' · ' + new Date(e.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + movie + (e.source ? ' · ' + escapeHtml(e.source) : '') + '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function computeAndRender() {
    if (!S.isAdmin()) {
      $('accessDenied').hidden = false;
      $('dashboard').hidden = true;
      return;
    }
    $('accessDenied').hidden = true;
    $('dashboard').hidden = false;

    var movies = S.getMovies();
    var events = S.getEvents();
    var now = Date.now();
    var since = now - days * 24 * 60 * 60 * 1000;
    var periodEvents = events.filter(function (e) {
      var t = new Date(e.created_at).getTime();
      return Number.isFinite(t) && t >= since;
    });

    var totals = {
      movies: movies.length,
      favorites: S.getFavorites().length,
      events: events.length,
      views: events.filter(function (e) { return e.type === 'view'; }).length,
      unlocks: events.filter(function (e) { return e.type === 'unlock'; }).length,
      linkClicks: events.filter(function (e) { return e.type === 'link_click' || e.type === 'link_copy'; }).length
    };
    var period = {
      views: periodEvents.filter(function (e) { return e.type === 'view'; }).length,
      unlocks: periodEvents.filter(function (e) { return e.type === 'unlock'; }).length,
      linkClicks: periodEvents.filter(function (e) { return e.type === 'link_click' || e.type === 'link_copy'; }).length
    };

    // Daily series
    var byDay = {};
    for (var i = days - 1; i >= 0; i--) {
      var d = new Date(now - i * 24 * 60 * 60 * 1000);
      var key = dayKey(d.toISOString());
      byDay[key] = { day: key, views: 0, unlocks: 0, linkClicks: 0 };
    }
    periodEvents.forEach(function (e) {
      var key = dayKey(e.created_at);
      if (!byDay[key]) return;
      if (e.type === 'view') byDay[key].views += 1;
      if (e.type === 'unlock') byDay[key].unlocks += 1;
      if (e.type === 'link_click' || e.type === 'link_copy') byDay[key].linkClicks += 1;
    });
    var series = Object.keys(byDay).sort().map(function (k) { return byDay[k]; });

    // Top movies
    var movieMap = {};
    movies.forEach(function (m) {
      movieMap[m.id] = { id: m.id, title: m.title, genre: m.genre || 'Film', source: m.source || 'Link', views: 0, unlocks: 0, linkClicks: 0 };
    });
    periodEvents.forEach(function (e) {
      if (!e.movieId || !movieMap[e.movieId]) return;
      if (e.type === 'view') movieMap[e.movieId].views += 1;
      if (e.type === 'unlock') movieMap[e.movieId].unlocks += 1;
      if (e.type === 'link_click' || e.type === 'link_copy') movieMap[e.movieId].linkClicks += 1;
    });
    var topMovies = Object.keys(movieMap).map(function (id) { return movieMap[id]; })
      .sort(function (a, b) { return (b.views + b.unlocks * 2 + b.linkClicks) - (a.views + a.unlocks * 2 + a.linkClicks) || a.title.localeCompare(b.title); })
      .filter(function (m) { return m.views || m.unlocks || m.linkClicks; })
      .slice(0, 10);
    if (!topMovies.length) topMovies = movies.slice(0, 10).map(function (m) { return { title: m.title, genre: m.genre || 'Film', source: m.source || 'Link', views: 0, unlocks: 0, linkClicks: 0 }; });

    // Sources
    var sourceMap = {};
    periodEvents.forEach(function (e) {
      if (!(e.type === 'link_click' || e.type === 'link_copy')) return;
      var key = e.source || 'Unknown';
      sourceMap[key] = (sourceMap[key] || 0) + 1;
    });
    var topSources = Object.keys(sourceMap).map(function (k) { return { source: k, clicks: sourceMap[k] }; })
      .sort(function (a, b) { return b.clicks - a.clicks; });

    // Recent (with movie titles)
    var recent = events.slice().reverse().slice(0, 30).map(function (e) {
      var movie = e.movieId ? movies.find(function (m) { return String(m.id) === String(e.movieId); }) : null;
      return { type: e.type, source: e.source, created_at: e.created_at, movie_title: movie ? movie.title : null };
    });

    $('subtitle').textContent = 'Last ' + days + ' days · stored in this browser (no server)';
    showKpis(totals, period, days);
    showChart(series);
    showTopMovies(topMovies);
    showSources(topSources);
    showRecent(recent);
  }

  $('periodGroup').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-days]');
    if (!btn) return;
    days = Number(btn.getAttribute('data-days')) || 14;
    $('periodGroup').querySelectorAll('.filter-btn').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
    computeAndRender();
  });

  computeAndRender();
  S.refreshCatalog().then(computeAndRender);
})();
