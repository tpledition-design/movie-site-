# MOVIEHUB (Cloudflare Pages movie website)

A fast HTML/CSS/JavaScript movie website with **shared serverless storage** on Cloudflare
(Pages Functions + D1 SQL database + KV for images). No separate server to run, no credit-based
deploy blocking, and no manual redeploy needed when you add a movie or TV series.

## Features
- **Slideshow** of featured/new movies on the homepage (uses each movie's Backdrop; falls back to Cover/Poster).
- Full movie catalog with search, genre filters and sorting.
- **Dedicated Movie Details page** (`movie.html?id=...` or `?slug=...`): every card, slideshow Watch button, and related title opens its own page with poster, backdrop, description, year, genre, duration, rating/IMDb, director, cast, trailer, viewing options, seasons/episodes, and movie-specific Download links. Legacy `index.html?movie=...` links still open the original popup.
- **Watch Now and Download are separate actions**: the gold **Download** button (with download icon) opens only that movie's validated download URL(s) (Google Drive, Mega, direct downloadable video, or uploaded media). It is hidden when no download link exists for that movie.
- **Unlock** flow, trailer button, and in-site player / link open / copy on both the details page and the legacy popup.
- Supports **Google Drive, Mega, YouTube, Vimeo, and direct .mp4** links.
- **Three images per title**: Poster, Backdrop, and Thumbnail (URL or file upload with live preview, replace/remove); uploads go to shared storage.
- **TV Series support**: multiple seasons and many episodes (including bulk paste of episode links, one per line); viewers choose a season and episode in the popup.
- **Shared catalog**: movies, series, episodes and uploaded images/videos added in Admin are stored in Cloudflare D1/KV and visible to **every visitor, on every device, immediately** (D1 is strongly consistent — no stale/empty reads after saving).
- **Premium Admin CMS** (Dark Luxury + Glassmorphism, `admin.css` loaded only by `admin.html`) with server-verified passcode (`MOVIEHUB_ADMIN_PASSCODE`), sidebar navigation, KPI stats, recent uploads, full metadata form, multiple streaming sources + default source, trailer and authorized download links, Draft/Publish/Schedule workflow, featured/trending/recommended flags, preview modal, search/filter/sort/pagination, bulk publish/draft/delete, upload progress/history, storage info, missing-media detection, protected media deletion, backup Export/Import, activity log, and toast notifications. The public website design is untouched.
- **Favorites / local account / local analytics** saved per browser (localStorage).

## How shared storage works
- Cloudflare Pages Functions in `functions/api/` provide the catalog and media endpoints:
  - `/api/catalog` — read catalog (public), save/delete/import (admin passcode required). Stored in **D1** (`catalog` table).
  - `/api/media` — upload/read poster, backdrop, thumbnail, and small video files; admin list and delete with in-use protection. Stored in **KV** (`MOVIEHUB_KV`).
- `public/data/movies.js` is used as the initial fallback when the shared catalog is empty or functions are unavailable (for example when opening the files locally).
- Add/delete in `admin.html` → changes appear on the live site for everyone right away. No `movies.js` editing or redeploy needed.
- Use **Export Backup** to download a `movies.js` copy anytime, and **Import movies.js** to restore/replace the shared catalog from that file.

### Troubleshooting: "I added a movie, then it disappeared / the link shows nothing"
1. **Movie disappeared:** Make sure you are using the live Cloudflare URL (not a local `file://` copy). If you opened the local files, changes stay only in that browser.
2. **Movie plays "file not found" / blank video:** The video link itself isn't public. For **Google Drive**, right-click the file → **Share** → **Anyone with the link** → **Viewer**, and paste the `/file/d/FILE_ID/view` link. Use **Test Link** in Admin to verify before saving.
3. **Upload failed / passcode rejected:** The `MOVIEHUB_ADMIN_PASSCODE` secret must be set on the Cloudflare Pages project and match the passcode you enter.
4. **Mega links**: they cannot play inside the site; viewers must click "Open Mega ↗". Use Google Drive or a direct `.mp4` link for in-site playback.

## Run locally
```powershell
cd C:\Users\tpled\Documents\movie-site
npm install
npx wrangler d1 migrations apply moviehub-catalog --local
npx wrangler pages dev public
```
Then open: http://localhost:8788

You can also open the static files directly (`public/index.html` or `python -m http.server 8080` inside `public`); this works in local-only fallback mode, without shared storage.

Pages:
- Site: `index.html`
- Favorites / local login: `account.html`
- Admin: `admin.html`
- Analytics (local): `analytics.html`

## Admin passcode
- Set the **`MOVIEHUB_ADMIN_PASSCODE`** secret on the Cloudflare Pages project (Workers & Pages → your project → Settings → Variables and Secrets), or via CLI:
  ```powershell
  npx wrangler pages secret put MOVIEHUB_ADMIN_PASSCODE --project-name moviehub-tpledition
  ```
- The passcode is checked **server-side** by the Pages Functions; it is **not** stored in the website's JavaScript.
- Current passcode: `lioneli@12` (change it in Cloudflare whenever you like).

## Dashboard features (Admin CMS)
- **Overview**: total movies, published, drafts, featured, total views, recent uploads, storage usage, and recent activity.
- **Add / Edit Content** (tabbed form):
  - *Movie Details*: title, description, release year, genre, category, language, country, duration, director, cast, age rating, IMDb rating, quality, star rating, and Movie vs TV Series switch (including seasons/episodes and bulk link paste).
  - *Images*: Poster, Backdrop, Thumbnail — paste a URL or upload a file, preview before saving, replace or remove, with upload progress.
  - *Video & Links*: primary link, multiple additional video sources with a selectable default source, small direct video file upload (MP4/WebM), trailer link, authorized download links, and live link analysis/validation.
  - *Publishing*: Save as Draft, Publish Now, Schedule Publication (date/time), Preview Movie, Featured, Trending, and Recommended toggles. Drafts and future-scheduled titles are hidden from public visitors by the API.
- **Library**: view all titles, edit, replace posters/videos, delete with confirmation, live search, genre/year/status/type filters, sorting, pagination, and bulk publish/draft/delete.
- **Media**: upload history, storage info, missing-media detection, one-click Copy URL, and deletion protection for files used by existing titles.
- **Activity & Settings**: recent actions, backend/storage status, Refresh from shared storage, Export Backup (`movies.js`), Import `movies.js`, and Clear Catalog.

## Add a movie
1. Open `admin.html` on the live Cloudflare URL and unlock with the passcode.
2. Choose **Movie** as the Content Type.
3. In **Movie Details**, fill in the title, description, release year, genre/category, language, country, duration, director, cast, age rating and IMDb rating.
4. In **Images**, add a Poster, Backdrop, and/or Thumbnail by URL or file upload (previews appear before saving).
5. In **Video & Links**, paste the primary Movie Link (Google Drive / Mega / YouTube / direct), or add multiple sources and pick the default source. Use the live link check to verify it. Optionally add a trailer and **Download URL(s)** — add one or more labels/URLs for Google Drive, Mega, direct video, or uploaded media; these appear as the **Download** button and download options on this movie's details page and nowhere else.
6. In **Publishing**, choose **Save as Draft**, **Publish Movie**, or **Schedule Publication**, set Featured / Trending / Recommended, and click **Preview Movie** to check the result.
7. Click **Save / Publish Movie**. Published titles are immediately visible to everyone on the site; drafts and future-scheduled titles stay private until published.

## Add a TV Series with many episodes
1. Open `admin.html` on the live Cloudflare URL and unlock with the passcode.
2. Choose **TV Series (seasons & episodes)** as the Content Type.
3. Fill in the title, description, genre, poster/backdrop, etc. (the single Movie Link field is hidden).
4. Click **+ Add Season** for each season, and name the season if you like.
5. In each season:
   - Click **+ Add Episode** to add one episode (episode title + link), or
   - Click **Paste Multiple Links** and paste many episode links (one per line) → **Add These Episodes**. Each line becomes a new episode.
6. Click **Save TV Series**. The series is immediately visible to everyone.

On the site, series show a **SERIES** badge. Opening one shows season tabs and an episode list; clicking an episode unlocks and plays it (or opens its link in a new tab for Mega/direct links).

### Link tips (in-site playback)
- **Google Drive**: `https://drive.google.com/file/d/FILE_ID/view` (must be shared publicly). Plays inside the site.
- **YouTube / Vimeo / direct .mp4**: play inside the site (great for trailers too).
- **Mega (and other hosts that block embedding)**: Mega blocks embedding, so those links must open on Mega's site. There is no way to force Mega to play inside a website without a proxy/backend.

## Project structure
```text
movie-site/
  README.md
  package.json              # wrangler dev/deploy scripts
  wrangler.jsonc            # Pages output dir, D1 + KV bindings
  migrations/
    0001_init.sql           # D1 catalog table
  functions/
    api/
      catalog.js            # Shared catalog API (Cloudflare D1)
      media.js              # Shared image upload/read API (Cloudflare KV)
  public/                   # <-- published folder
    index.html              # Homepage + slideshow + legacy movie/series modal
    movie.html              # Dedicated Movie Details page
    movie.css               # Movie Details page styles (scoped)
    movie.js                # Movie Details page controller
    account.html            # Favorites + local login/signup
    admin.html              # Admin CMS dashboard
    admin.css               # Admin-only Dark Luxury + Glassmorphism styles
    analytics.html          # Local analytics
    styles.css              # Public site styles
    app.js
    account.js
    admin.js                # Admin CMS controller
    analytics.js
    shared.js               # Catalog / local helpers / link analysis / download validation
    admin-config.js         # No passcode here (server-side only)
    favicon.svg
    data/
      movies.js             # Fallback initial catalog
    uploads/                # Optional images committed with the site
```

## Deploy to Cloudflare Pages
1. Log in once: `npx wrangler login`
2. Create the resources (one time):
   ```powershell
   npx wrangler kv namespace create MOVIEHUB_KV
   npx wrangler d1 create moviehub-catalog
   npx wrangler d1 migrations apply moviehub-catalog --remote
   ```
   Paste the returned namespace ID and database ID into `wrangler.jsonc`.
3. Set the admin passcode secret on the Pages project:
   ```powershell
   npx wrangler pages secret put MOVIEHUB_ADMIN_PASSCODE --project-name moviehub-tpledition
   ```
4. Deploy safely (recommended):
   ```powershell
   node scripts/safe-deploy.mjs
   # or (if PowerShell execution policy allows npm scripts):
   npm run deploy
   ```
   `scripts/safe-deploy.mjs` backs up remote D1 (`pre-d1.sql`), the remote KV key manifest
   (`pre-kv-manifest.json`) and `public/` (including `public/uploads/`) into
   `C:\Users\tpled\Documents\movie-site-backups\<timestamp>` before deploying, verifies the
   backup hashes, runs **only** `wrangler pages deploy public ...`, and then confirms that the
   catalog rows, KV keys and local uploads are unchanged. It never deletes uploads or resets D1.
   Useful flags: `npm run backup` (backup only) and `npm run deploy:verify` (post-deploy check).

You can also connect the GitHub repo to Cloudflare Pages (build command: none, output directory: `public`) for automatic deploys on every push. Pages Functions from `functions/` are deployed automatically with the project.

## Upload & data protection
- Uploaded images/videos added in Admin live in **Cloudflare KV** (`MOVIEHUB_KV`), and the catalog lives in **Cloudflare D1** (`moviehub-catalog`). Both persist across `wrangler pages deploy public` and across restarts — a deployment only publishes static files in `public/` and Pages Functions in `functions/`.
- Legacy `uploads/...` images are kept in `public/uploads/` (copied from the old backup) so existing image URLs continue to load.
- Admin blocks deletion of any media file currently referenced by a catalog record (`409 In use`), and `npm run deploy` refuses to deploy if backup verification fails.
- Never run destructive commands such as `wrangler kv key delete`, `wrangler d1 execute ... --command="DELETE ..."`, or a folder cleanup that removes `public/uploads/`. Keep periodic copies of `C:\Users\tpled\Documents\movie-site-backups\`.

## Notes
- Admin styling lives in `public/admin.css` and is loaded only by `admin.html`; all branding uses **MOVIEHUB** (logo, browser titles, metadata and footer).
- Catalog and media APIs enforce server-side validation (safe http(s) links, required fields, schedule date, in-use media deletion protection) and require the admin passcode for all writes and media listing.
- Favorites, local account, and analytics are per-browser (localStorage), not shared.
- The previous Node/SQLite backend was moved to `C:\Users\tpled\Documents\movie-site-backup\` (not deleted).
