/**
 * Account page (static, no API) - local login/signup + favorites.
 * Note: This is browser-local only because the site has no backend.
 */
(function () {
  'use strict';

  const S = window.MovieHubStatic;
  const $ = function (id) { return document.getElementById(id); };
  let allMovies = [];

  function escapeHtml(str) { return S.escapeHtml(str); }
  function showAlert(id, type, msg) { $(id).innerHTML = '<div class="alert alert-' + type + '">' + escapeHtml(msg) + '</div>'; }
  function clearAlert(id) { $(id).innerHTML = ''; }

  function starIcon() {
    return '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="vertical-align:-1px;">' +
      '<path d="M12 3.8l2.95 5.98 6.6.96-4.78 4.66 1.13 6.58L12 18.87 6.1 21.98l1.13-6.58L2.45 10.74l6.6-.96L12 3.8z"/></svg>';
  }

  function posterMarkup(movie) {
    if (S.isImageUrl(movie.poster)) {
      return '<img src="' + escapeHtml(movie.poster) + '" alt="Poster of ' + escapeHtml(movie.title) + '" loading="lazy" onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\';">' +
        '<div class="poster-fallback" style="display:none"><span class="poster-initial" aria-hidden="true">' + escapeHtml(String(movie.title || '?').charAt(0).toUpperCase()) + '</span></div>';
    }
    return '<div class="poster-fallback"><span class="poster-initial" aria-hidden="true">' + escapeHtml(String(movie.title || '?').charAt(0).toUpperCase()) + '</span></div>';
  }

  // Auth tabs
  document.querySelectorAll('.auth-tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      const target = tab.getAttribute('data-tab');
      document.querySelectorAll('.auth-tab').forEach(function (t) {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      $('loginForm').hidden = target !== 'login';
      $('registerForm').hidden = target !== 'register';
      clearAlert('authAlert');
    });
  });

  function validEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
  }

  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    clearAlert('authAlert');
    const email = $('loginEmail').value.trim().toLowerCase();
    const password = $('loginPassword').value;
    const profile = S.getProfile();

    if (!validEmail(email)) return showAlert('authAlert', 'error', 'Enter a valid email address.');
    if (!password) return showAlert('authAlert', 'error', 'Enter your password.');

    // Static-site "login": if a local profile exists, email must match; password is not verified (no server).
    if (profile.loggedIn && profile.email && profile.email !== email) {
      return showAlert('authAlert', 'error', 'This browser already has a local account for a different email. Sign up again or clear site data.');
    }
    if (!profile.email) {
      return showAlert('authAlert', 'error', 'No local account found in this browser. Please sign up first.');
    }

    profile.email = email;
    profile.loggedIn = true;
    profile.name = profile.name || email.split('@')[0];
    S.setProfile(profile);
    S.track('login');
    $('loginPassword').value = '';
    render();
  });

  $('registerForm').addEventListener('submit', function (e) {
    e.preventDefault();
    clearAlert('authAlert');
    const name = $('regName').value.trim();
    const email = $('regEmail').value.trim().toLowerCase();
    const password = $('regPassword').value;

    if (name.length < 2) return showAlert('authAlert', 'error', 'Enter your name (at least 2 characters).');
    if (!validEmail(email)) return showAlert('authAlert', 'error', 'Enter a valid email address.');
    if (String(password).length < 6) return showAlert('authAlert', 'error', 'Password must be at least 6 characters.');

    // Static-site "signup": store profile locally only (no real password storage/auth).
    const profile = { name: name, email: email, loggedIn: true, createdAt: new Date().toISOString() };
    if (!S.setProfile(profile)) return showAlert('authAlert', 'error', 'Could not save in this browser.');
    S.track('register');
    $('regPassword').value = '';
    render();
    showAlert('profileAlert', 'success', 'Account created (saved in this browser).');
  });

  $('logoutBtn').addEventListener('click', function () {
    S.logout();
    render();
  });

  $('profileForm').addEventListener('submit', function (e) {
    e.preventDefault();
    clearAlert('profileAlert');
    const name = $('editName').value.trim();
    if (name.length < 2) return showAlert('profileAlert', 'error', 'Enter a name (at least 2 characters).');
    const profile = S.getProfile();
    profile.name = name;
    S.setProfile(profile);
    showAlert('profileAlert', 'success', 'Name saved.');
    renderProfile(profile);
  });

  function renderProfile(profile) {
    const name = profile.name || 'Movie Fan';
    const favCount = S.getFavorites().length;
    $('avatar').textContent = String(name).charAt(0).toUpperCase();
    $('profileName').textContent = name;
    $('profileEmail').textContent = profile.email || 'Local browser profile';
    $('profileSub').textContent = 'Local account saved in this browser.';
    $('profileBadges').innerHTML = '<span class="badge badge-new">Local Account</span>' +
      '<span class="badge">' + favCount + ' favorites</span>';
    $('editName').value = name;
  }

  function renderFavorites() {
    const favIds = S.getFavorites();
    const favMovies = favIds.map(function (id) {
      return allMovies.find(function (m) { return String(m.id) === String(id); });
    }).filter(Boolean);
    $('favCount').textContent = String(favMovies.length);
    $('favEmpty').hidden = favMovies.length > 0;
    $('favGrid').innerHTML = favMovies.map(function (m) {
      return '<div class="movie-card">' +
        '<a href="index.html?movie=' + encodeURIComponent(m.id) + '" style="text-decoration:none;color:inherit;display:block;">' +
          '<div class="movie-poster">' + posterMarkup(m) +
            '<div class="poster-overlay" aria-hidden="true"></div>' +
            '<div class="movie-badges"><span></span><span class="movie-rating-badge">' + starIcon() + ' ' + Number(m.rating || 0).toFixed(1) + '</span></div>' +
          '</div>' +
          '<div class="movie-card-body">' +
            '<p class="movie-genre">' + escapeHtml(m.genre || 'Film') + '</p>' +
            '<h3 class="movie-title">' + escapeHtml(m.title) + '</h3>' +
            '<div class="movie-meta"><span>' + escapeHtml(m.year) + '</span><span class="meta-dot"></span><span>' + escapeHtml(m.source || 'Link') + '</span></div>' +
          '</div>' +
        '</a>' +
        '<button class="btn btn-ghost btn-sm fav-remove" data-remove-fav="' + escapeHtml(m.id) + '" style="width:100%;margin-top:10px;">♥ Remove from Favorites</button>' +
      '</div>';
    }).join('');
  }

  function render() {
    const profile = S.getProfile();
    const loggedIn = Boolean(profile.loggedIn && profile.email);
    $('authPanel').hidden = loggedIn;
    $('accountDashboard').hidden = !loggedIn;
    $('pageTitle').textContent = loggedIn ? ('Welcome, ' + (profile.name || 'Movie Fan')) : 'Log In or Sign Up';
    if (loggedIn) {
      renderProfile(profile);
      renderFavorites();
    }
  }

  $('favGrid').addEventListener('click', function (e) {
    const btn = e.target.closest('[data-remove-fav]');
    if (!btn) return;
    S.toggleFavorite(btn.getAttribute('data-remove-fav'));
    S.track('favorite_remove', btn.getAttribute('data-remove-fav'));
    renderFavorites();
    renderProfile(S.getProfile());
  });

  async function init() {
    await S.refreshCatalog();
    allMovies = S.getMovies();
    render();
  }

  init();
})();
