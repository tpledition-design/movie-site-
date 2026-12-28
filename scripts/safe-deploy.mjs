/**
 * MOVIEHUB — Non-destructive backup, verification & Cloudflare Pages deploy.
 *
 * GUARANTEES:
 *  - Never deletes uploads, never resets/clears D1, never touches KV entries.
 *  - Only runs `wrangler pages deploy public` (static assets + Pages Functions).
 *  - Backs up remote D1 (SQL dump) and remote KV key manifest before deploying.
 *  - Verifies backup integrity and confirms catalog + KV keys + local uploads
 *    are unchanged after deployment. Aborts before deploy if checks fail.
 *
 * Usage:
 *   node scripts/safe-deploy.mjs              # backup -> verify -> deploy -> post-verify
 *   node scripts/safe-deploy.mjs --backup-only
 *   node scripts/safe-deploy.mjs --verify-only
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');
const PROJECT = 'moviehub-tpledition';
const DB_NAME = 'moviehub-catalog';
const KV_BINDING = 'MOVIEHUB_KV';
const BACKUP_ROOT = process.env.MOVIEHUB_BACKUP_ROOT ||
  path.join(path.dirname(ROOT), 'movie-site-backups');
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
let backupDir = path.join(BACKUP_ROOT, stamp);
const mode = process.argv.includes('--backup-only') ? 'backup'
  : process.argv.includes('--verify-only') ? 'verify' : 'full';
if (mode === 'verify') {
  if (!fs.existsSync(BACKUP_ROOT)) {
    console.error('[ABORT] No backup root found: ' + BACKUP_ROOT);
    process.exit(1);
  }
  const dirs = fs.readdirSync(BACKUP_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(BACKUP_ROOT, d.name, 'snapshot.json')))
    .map((d) => d.name).sort();
  if (!dirs.length) {
    console.error('[ABORT] No previous snapshot.json found under ' + BACKUP_ROOT);
    process.exit(1);
  }
  backupDir = path.join(BACKUP_ROOT, dirs[dirs.length - 1]);
}

function fail(msg) {
  console.error('[ABORT] ' + msg);
  process.exit(1);
}
function ok(msg) { console.log('[OK] ' + msg); }
function info(msg) { console.log('[INFO] ' + msg); }

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', CI: '1' },
    ...opts
  });
  if (r.error) throw r.error;
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') };
}
function wrangler(args) {
  return run(process.execPath, [WRANGLER].concat(args));
}
function stripAnsi(s) {
  return String(s).replace(/\x1B\[[0-9;]*[A-Za-z]/g, '').trim();
}
function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function hashText(text) {
  return createHash('sha256').update(text).digest('hex');
}
function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirRecursive(from, to);
    else fs.copyFileSync(from, to);
  }
}
function localUploadsManifest() {
  if (!fs.existsSync(UPLOADS_DIR)) return {};
  const out = {};
  for (const name of fs.readdirSync(UPLOADS_DIR)) {
    const file = path.join(UPLOADS_DIR, name);
    if (fs.statSync(file).isFile()) out[name] = sha256(file);
  }
  return out;
}
function remoteSnapshot(label) {
  const d1Path = path.join(backupDir, label + '-d1.sql');
  let d1 = { status: 1, stdout: '', stderr: '' };
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (fs.existsSync(d1Path)) fs.unlinkSync(d1Path);
    d1 = wrangler(['d1', 'export', DB_NAME, '--remote', '--output', d1Path, '-y']);
    if (d1.status === 0 && fs.existsSync(d1Path) && fs.statSync(d1Path).size > 0) break;
    info('D1 export attempt ' + attempt + ' failed (transient network); retrying...');
    spawnSync(process.execPath, ['-e', 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,3000)']);
  }
  if (d1.status !== 0 || !fs.existsSync(d1Path)) {
    fail('Remote D1 export failed: ' + stripAnsi(d1.stdout + '\n' + d1.stderr));
  }
  const d1Sql = fs.readFileSync(d1Path, 'utf8');
  if (!/CREATE TABLE (IF NOT EXISTS )?"?catalog"?/i.test(d1Sql)) {
    fail('Remote D1 export is missing the catalog table.');
  }
  const kv = wrangler(['kv', 'key', 'list', '--binding', KV_BINDING, '--remote']);
  if (kv.status !== 0) fail('Remote KV key list failed: ' + stripAnsi(kv.stdout + '\n' + kv.stderr));
  let keys;
  try {
    keys = JSON.parse(stripAnsi(kv.stdout));
  } catch (e) {
    fail('Could not parse remote KV key list: ' + stripAnsi(kv.stdout).slice(0, 300));
  }
  if (!Array.isArray(keys)) fail('Remote KV key list is not an array.');
  const manifest = {
    namespace: KV_BINDING,
    exportedAt: new Date().toISOString(),
    keyCount: keys.length,
    keys
  };
  fs.writeFileSync(path.join(backupDir, label + '-kv-manifest.json'), JSON.stringify(manifest, null, 2));
  return {
    d1Hash: hashText(d1Sql),
    d1Bytes: Buffer.byteLength(d1Sql),
    d1Sql,
    kvKeys: keys.map((k) => k.name).sort(),
    kvHash: hashText(JSON.stringify(keys.map((k) => [k.name, k.metadata || null])))
  };
}
function parseCatalogRows(sql) {
  const rows = [];
  const re = /INSERT INTO "catalog" \("id","sort_order","data"\) VALUES\('((?:[^']|'')*)',(\d+),'((?:[^']|'')*)'\);/g;
  let m;
  while ((m = re.exec(sql))) rows.push({ id: m[1], sortOrder: Number(m[2]), dataHash: hashText(m[3]) });
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}

info('MOVIEHUB non-destructive deployment guard');
info('Mode: ' + mode);
info('Backup folder: ' + backupDir);

if (mode !== 'verify') {
  fs.mkdirSync(backupDir, { recursive: true });
  // Full copy of the published directory (includes legacy uploads)
  copyDirRecursive(PUBLIC_DIR, path.join(backupDir, 'public'));
  const uploads = localUploadsManifest();
  fs.writeFileSync(path.join(backupDir, 'uploads-manifest.json'), JSON.stringify(uploads, null, 2));
  ok('Copied public/ (' + Object.keys(uploads).length + ' local upload file(s))');
  const pre = remoteSnapshot('pre');
  const rows = parseCatalogRows(pre.d1Sql);
  ok('Remote D1 catalog backed up: ' + rows.length + ' movie record(s), ' + pre.d1Bytes + ' bytes');
  ok('Remote KV manifest backed up: ' + pre.kvKeys.length + ' key(s)');
  fs.writeFileSync(path.join(backupDir, 'snapshot.json'), JSON.stringify({
    d1Hash: pre.d1Hash, kvHash: pre.kvHash,
    catalogRows: rows, kvKeys: pre.kvKeys, uploads
  }, null, 2));

  // Verify backup integrity before allowing any deploy
  const snapshot = JSON.parse(fs.readFileSync(path.join(backupDir, 'snapshot.json'), 'utf8'));
  if (!fs.existsSync(path.join(backupDir, 'pre-d1.sql')) || fs.statSync(path.join(backupDir, 'pre-d1.sql')).size < 100) {
    fail('D1 backup file is missing or too small.');
  }
  for (const [name, hash] of Object.entries(snapshot.uploads)) {
    const copy = path.join(backupDir, 'public', 'uploads', name);
    if (!fs.existsSync(copy) || sha256(copy) !== hash) fail('Upload backup hash mismatch: ' + name);
  }
  ok('Pre-deploy backup verified (D1 SQL + KV manifest + public/uploads hashes)');
}

if (mode === 'backup') {
  ok('Backup-only mode complete. Nothing was deployed or modified remotely.');
  process.exit(0);
}

const snapshotPath = path.join(backupDir, 'snapshot.json');
if (!fs.existsSync(snapshotPath)) fail('No pre-deploy snapshot found in ' + backupDir + '. Run --backup-only first.');
const preSnapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));

if (mode === 'full') {
  info('Deploying ONLY static assets + Pages Functions from public/ ...');
  const deploy = wrangler(['pages', 'deploy', PUBLIC_DIR, '--project-name', PROJECT, '--branch', 'main']);
  if (deploy.status !== 0) {
    fail('Deploy failed: ' + stripAnsi(deploy.stdout + '\n' + deploy.stderr));
  }
  ok('Deployment command succeeded (no cleanup, no DB reset, no KV deletion).');
}

const post = remoteSnapshot('post');
const postRows = parseCatalogRows(post.d1Sql);
const postById = new Map(postRows.map((r) => [r.id, r]));
const missingRows = preSnapshot.catalogRows.filter((r) => !postById.has(r.id) || postById.get(r.id).dataHash !== r.dataHash);
if (missingRows.length) {
  fail('Pre-existing catalog record(s) changed or disappeared during deployment: ' +
    missingRows.map((r) => r.id).join(', ') + '. Backup: ' + path.join(backupDir, 'pre-d1.sql'));
}
const postKvSet = new Set(post.kvKeys);
const missingKeys = preSnapshot.kvKeys.filter((k) => !postKvSet.has(k));
if (missingKeys.length) {
  fail('Remote KV key(s) disappeared during deployment: ' + missingKeys.join(', ') +
    '. Manifest: ' + path.join(backupDir, 'pre-kv-manifest.json'));
}
const uploadsNow = localUploadsManifest();
if (hashText(JSON.stringify(uploadsNow)) !== hashText(JSON.stringify(preSnapshot.uploads))) {
  fail('Local public/uploads changed during deployment!');
}
ok('Post-deploy verification passed: all ' + preSnapshot.catalogRows.length + ' pre-existing catalog record(s), ' +
  preSnapshot.kvKeys.length + ' KV key(s) and ' + Object.keys(uploadsNow).length + ' local upload file(s) intact ' +
  '(current totals: ' + postRows.length + ' records, ' + post.kvKeys.length + ' KV keys).');
info('Backup retained at: ' + backupDir);
