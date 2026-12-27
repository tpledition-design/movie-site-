# MovieHub (Static Movie Website)

A simple movie website built with **plain HTML/CSS/JavaScript** — **no server, no API, no database** required.  
You can host it directly on **Netlify** (or GitHub Pages / any static host).

## Features
- **Slideshow** of featured/new movies on the homepage (uses each movie's Backdrop; falls back to Cover/Poster).
- Full movie catalog with search, genre filters and sorting.
- Movie popup with **Unlock** flow, trailer button, and link open/copy.
- Supports **Google Drive, Mega, YouTube, Vimeo, and direct .mp4** links (Google Drive/YouTube/Vimeo can be embedded when possible).
- **Two images per movie**: Cover/Poster (cards + popup) and Backdrop (slideshow).
- **Favorites** saved in the browser (localStorage) — no account/server.
- **TV Series support**: add multiple seasons and many episodes (including bulk paste of episode links, one per line); viewers choose a season and episode in the popup.
- **Admin panel** (local passcode) to add/delete movies or series in the browser and **export `movies.js`** for publishing.
- **Local analytics** (this browser only): views, unlocks, link clicks, top movies, recent activity.

## How it works (important)
Because there is no backend/API:
- The default movie list lives in **`public/data/movies.js`**.
- Changes you make in the Admin panel are saved in **your browser only** (`localStorage`).
- **They will disappear** if you clear browser data, use a different browser/device, or open the site in private mode. They are also NOT visible to other visitors.
- To make changes permanent and visible to everyone: click **Export movies.js** in Admin, then replace `public/data/movies.js` in your project and redeploy.
- To restore your local changes on another browser, use **Import movies.js** with the file you exported.

### Troubleshooting: "I added a movie, then it disappeared / the link shows nothing"
1. **Movie disappeared from the site:** It was only saved in that browser's local storage. Export `movies.js` and publish it (or send the exported file to whoever deploys the site). Always keep the exported `movies.js` as a backup.
2. **Movie plays "file not found" / blank video:** The video link itself isn't public. For **Google Drive**, right-click the file → **Share** → **Anyone with the link** → **Viewer**, and paste the `/file/d/FILE_ID/view` link. Use **Test Link** in Admin to verify the link opens before saving.
3. **Save failed with "localStorage is full":** Images uploaded from your computer are stored inside the browser. Use smaller/compressed images or an image URL. (Admin now auto-resizes uploaded images.)
4. **Mega links**: they cannot play inside the site; viewers must click "Open Mega ↗". Use Google Drive or a direct `.mp4` link for in-site playback.

## Run locally
No Node server is needed. Just open the static files:

1. Open `public/index.html` in your browser (double-click), **or** use a simple static server:
   ```powershell
   cd C:\Users\tpled\Documents\movie-site\public
   python -m http.server 8080
   ```
2. Then open: http://localhost:8080

Pages:
- Site: `index.html`
- Favorites: `account.html`
- Admin: `admin.html`
- Analytics (local): `analytics.html`

## Admin passcode
- The Admin panel uses a simple **client-side passcode** stored in `public/admin-config.js`:
  ```js
  window.MOVIEHUB_ADMIN_PASSCODE = 'lioneli@12';
  ```
- Change it before publishing if you want.
- **Note:** This is only a convenience lock (there is no server). Anyone who can read the published JS file can see it, so do not rely on it for real security.

## Add a movie
1. Open `admin.html` and unlock with the passcode.
2. Choose **Movie (single link)** as the Content Type.
3. Fill in title/description/genre/year/quality/rating.
4. Paste the **Movie Link** (Google Drive / Mega / YouTube / direct). The page detects the source automatically.
5. (Optional) Add a trailer link and cover/backdrop images (URL or upload).
6. Click **Save Movie**.
7. Click **Export movies.js** and replace `public/data/movies.js` in your project, then redeploy.

## Add a TV Series with many episodes
1. Open `admin.html` and unlock with the passcode.
2. Choose **TV Series (seasons & episodes)** as the Content Type.
3. Fill in the title, description, genre, poster/backdrop, etc. (the single Movie Link field is hidden).
4. Click **+ Add Season** for each season, and name the season if you like.
5. In each season:
   - Click **+ Add Episode** to add one episode (episode title + link), or
   - Click **Paste Multiple Links** and paste many episode links (one per line) → **Add These Episodes**. Each line becomes a new episode.
6. Click **Save TV Series**, then **Export movies.js** → replace `public/data/movies.js` → redeploy.

On the site, series show a **SERIES** badge. Opening one shows season tabs and an episode list; clicking an episode unlocks and plays it (or opens its link in a new tab for Mega/direct links).

### Link tips (in-site playback)
- **Google Drive**: `https://drive.google.com/file/d/FILE_ID/view` (make sure the file is shared). Plays inside the site.
- **YouTube / Vimeo / direct .mp4**: play inside the site (great for trailers too).
- **Mega (and other hosts that block embedding)**: Mega does not allow its pages to be shown inside another website, so those links must open on Mega's site. There is no way to force Mega to play inside a static website without a backend/proxy.

## Project structure
```text
movie-site/
  README.md
  .gitignore
  public/                 # <-- deploy this folder to Netlify
    index.html            # Homepage + slideshow + movie modal
    account.html          # Favorites (local, no account)
    admin.html            # Admin panel (local passcode)
    analytics.html        # Local analytics (this browser)
    styles.css
    app.js
    account.js
    admin.js
    analytics.js
    shared.js             # Shared static helpers (catalog/favorites/analytics/link analysis)
    admin-config.js       # Admin passcode (client-side)
    data/
      movies.js           # Default movie catalog (edit/export this to publish)
    uploads/              # Optional local images you commit with the site
```

## Deploy to Netlify (static, no API)
1. Push this project to GitHub (or use Netlify manual deploy).
2. In Netlify: **Add new site**.
3. **Build settings**:
   - Build command: *(leave empty)*
   - Publish directory: `public`
4. Deploy. That's it — no environment variables, no backend, no database.

### Updating movies after deploy
- Option A (recommended): edit/add in Admin locally → **Export movies.js** → replace `public/data/movies.js` → push/redeploy.
- Option B: edit `public/data/movies.js` directly in your code and redeploy.

## Notes
- Favorites and analytics are stored per-browser (localStorage). They are not shared between users/devices.
- Uploaded poster/backdrop files added via the Admin form are stored as browser data; for images that everyone should see, use an image URL or commit the image into `public/uploads/` and reference it (e.g. `uploads/my-poster.jpg`).
- The previous Node/SQLite backend was moved to `C:\Users\tpled\Documents\movie-site-backup\` (not deleted) in case you want it later.
