# MovieHub (Cloudflare Pages movie website)

A fast HTML/CSS/JavaScript movie website with **shared serverless storage** on Cloudflare
(Pages Functions + D1 SQL database + KV for images). No separate server to run, no credit-based
deploy blocking, and no manual redeploy needed when you add a movie or TV series.

## Features
- **Slideshow** of featured/new movies on the homepage (uses each movie's Backdrop; falls back to Cover/Poster).
- Full movie catalog with search, genre filters and sorting.
- Movie popup with **Unlock** flow, trailer button, and in-site player / link open / copy.
- Supports **Google Drive, Mega, YouTube, Vimeo, and direct .mp4** links.
- **Two images per movie**: Cover/Poster (cards + popup) and Backdrop (slideshow); uploads go to shared storage.
- **TV Series support**: multiple seasons and many episodes (including bulk paste of episode links, one per line); viewers choose a season and episode in the popup.
- **Shared catalog**: movies, series, episodes and uploaded images added in Admin are stored in Cloudflare D1/KV and visible to **every visitor, on every device, immediately** (D1 is strongly consistent — no stale/empty reads after saving).
- **Professional Admin Dashboard** with server-verified passcode (`MOVIEHUB_ADMIN_PASSCODE`), KPI stats, search/filter/sort, **Edit** any movie or series, bulk selection/delete, backup Export/Import, recent activity log, media library, and toast notifications.
- **Favorites / local account / local analytics** saved per browser (localStorage).

## How shared storage works
- Cloudflare Pages Functions in `functions/api/` provide the catalog and media endpoints:
  - `/api/catalog` — read catalog (public), save/delete/import (admin passcode required). Stored in **D1** (`catalog` table).
  - `/api/media` — upload/read poster & backdrop images. Stored in **KV** (`MOVIEHUB_KV`).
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

## Dashboard features
- **Stats overview**: total titles, movies, TV series, episodes, featured slideshow items, and items added in the last 7 days.
- **Catalog Manager**: live search, type/genre filters, sorting (newest, oldest, title, rating), select-all and bulk delete.
- **Add or Edit**: click **Edit** on any item to load it into the form, change links, images, seasons or episodes, and click **Save Changes**.
- **Quick actions**: Refresh from shared storage, Export Backup (`movies.js`), Import `movies.js`, Clear Catalog, and View Live Site.
- **Recent Activity** log (in this browser) and **Media Library** showing every poster/backdrop URL with one-click Copy URL.

## Add a movie
1. Open `admin.html` on the live Cloudflare URL and unlock with the passcode.
2. Choose **Movie (single link)** as the Content Type.
3. Fill in title/description/genre/year/quality/rating.
4. Paste the **Movie Link** (Google Drive / Mega / YouTube / direct). The page detects the source automatically. Use **Test Link ↗** to verify it opens.
5. (Optional) Add a trailer link and cover/backdrop images (URL or upload — uploads go to shared storage).
6. Click **Save Movie**. It is immediately visible to everyone on the site.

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
    index.html              # Homepage + slideshow + movie/series modal
    account.html            # Favorites + local login/signup
    admin.html              # Admin dashboard
    analytics.html          # Local analytics
    styles.css
    app.js
    account.js
    admin.js
    analytics.js
    shared.js               # Catalog / local helpers / link analysis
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
4. Deploy:
   ```powershell
   npm run deploy
   ```
   (or `npx wrangler pages deploy public --project-name moviehub-tpledition`)

You can also connect the GitHub repo to Cloudflare Pages (build command: none, output directory: `public`) for automatic deploys on every push. Pages Functions from `functions/` are deployed automatically with the project.

## Notes
- Favorites, local account, and analytics are per-browser (localStorage), not shared.
- The previous Node/SQLite backend was moved to `C:\Users\tpled\Documents\movie-site-backup\` (not deleted).
