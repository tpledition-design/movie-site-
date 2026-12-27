/**
 * Uploaded poster/backdrop images stored in Cloudflare Pages KV.
 * Uploads require the admin passcode; images are publicly readable by URL.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, x-admin-passcode',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function isAdmin(request, env) {
  const expected = String(env.MOVIEHUB_ADMIN_PASSCODE || '');
  const provided = String(request.headers.get('x-admin-passcode') || '');
  return Boolean(expected) && provided === expected;
}

function bytesFromBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  try {
    if (request.method === 'GET') {
      const key = new URL(request.url).searchParams.get('key') || '';
      if (!/^[a-zA-Z0-9_-]{4,80}$/.test(key)) return json(400, { error: 'Invalid image key.' });
      const entry = await env.MOVIEHUB_KV.getWithMetadata(key, { type: 'text' });
      if (!entry || !entry.value) return json(404, { error: 'Image not found.' });
      const contentType = (entry.metadata && entry.metadata.contentType) || 'image/jpeg';
      const bytes = bytesFromBase64(entry.value);
      return new Response(bytes, {
        status: 200,
        headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=31536000, immutable' }
      });
    }

    if (!isAdmin(request, env)) return json(401, { error: 'Incorrect admin passcode.' });

    if (request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const match = String(body.dataUrl || '').match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) return json(400, { error: 'Expected a base64 image data URL.' });
      const contentType = match[1];
      const base64 = match[2];
      if (base64.length > 4 * 1024 * 1024) return json(400, { error: 'Image too large (max 3 MB).' });

      const key = 'img_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      await env.MOVIEHUB_KV.put(key, base64, { metadata: { contentType } });
      return json(200, { url: '/api/media?key=' + key });
    }

    return json(405, { error: 'Method not allowed.' });
  } catch (err) {
    return json(500, { error: 'Storage error: ' + (err && err.message ? err.message : String(err)) });
  }
}
