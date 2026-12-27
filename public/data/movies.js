/**
 * Movie catalog for the static website (no API / no server required).
 *
 * To add your own movies, put objects inside the array below, OR use admin.html
 * and click "Export movies.js" to generate this file automatically.
 *
 * Example movie object (copy into the array and edit):
 * {
 *   "id": "my-movie-1",
 *   "title": "My Movie Title",
 *   "description": "Short description",
 *   "genre": "Action",
 *   "year": 2026,
 *   "quality": "HD",
 *   "rating": 8.0,
 *   "poster": "https://... (cover image URL)",
 *   "backdrop": "https://... (slideshow image URL, optional)",
 *   "link": "https://drive.google.com/file/d/FILE_ID/view",
 *   "source": "Google Drive",
 *   "embedUrl": "https://drive.google.com/file/d/FILE_ID/preview",
 *   "embedType": "iframe",
 *   "requiresNewTab": false,
 *   "featured": true,
 *   "trailerUrl": null,
 *   "trailerEmbedUrl": null,
 *   "trailerEmbedType": null,
 *   "createdAt": "2026-12-27T00:00:00.000Z"
 * }
 *
 * Example TV Series object (multiple seasons and episodes):
 * {
 *   "id": "my-series-1",
 *   "title": "My Series Title",
 *   "description": "Short description",
 *   "genre": "Drama",
 *   "year": 2026,
 *   "quality": "HD",
 *   "rating": 8.5,
 *   "poster": "https://...",
 *   "backdrop": "https://...",
 *   "isSeries": true,
 *   "seasonCount": 1,
 *   "episodeCount": 2,
 *   "seasons": [
 *     {
 *       "season": 1,
 *       "name": "Season 1",
 *       "episodes": [
 *         {
 *           "number": 1,
 *           "title": "Episode 1",
 *           "link": "https://drive.google.com/file/d/FILE_ID_EP1/view",
 *           "source": "Google Drive",
 *           "embedUrl": "https://drive.google.com/file/d/FILE_ID_EP1/preview",
 *           "embedType": "iframe",
 *           "requiresNewTab": false
 *         }
 *       ]
 *     }
 *   ],
 *   "link": "https://drive.google.com/file/d/FILE_ID_EP1/view",
 *   "source": "Google Drive",
 *   "embedUrl": "https://drive.google.com/file/d/FILE_ID_EP1/preview",
 *   "embedType": "iframe",
 *   "requiresNewTab": false,
 *   "featured": true,
 *   "createdAt": "2026-12-27T00:00:00.000Z"
 * }
 */
window.MOVIEHUB_MOVIES = [];
