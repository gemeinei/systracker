'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sqlite = require('node:sqlite');

const SqliteDatabase = sqlite.DatabaseSync || sqlite.Database;

const PORT = Number(process.env.PORT || 8080);
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'systracker.db');
const PUBLIC_DIR = path.join(__dirname, 'public');
const TEAM_PIN = String(process.env.TEAM_PIN || '').trim();
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const VALID_TYPES = new Set(['caf', 'alc', 'nic']);

const DEFAULT_SETTINGS = {
  weight: 80,
  gender: 'm',
  alcRate: 0.12,
  cafLimit: 400,
  cafHL: 5,
  nicHL: 2
};

// Datenbank-Ordner sicherstellen & Schema initialisieren
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new SqliteDatabase(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    emoji TEXT NOT NULL DEFAULT '⚡',
    color TEXT NOT NULL DEFAULT '#00e5ff',
    settings_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS entries (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('caf', 'alc', 'nic')),
    label TEXT NOT NULL,
    amount REAL NOT NULL,
    ts INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  );

  CREATE INDEX IF NOT EXISTS idx_entries_user_ts ON entries (user_id, ts DESC);
  CREATE INDEX IF NOT EXISTS idx_entries_ts ON entries (ts DESC);
`);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/manifest+json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Team-Pin');
}

function sendJson(res, status, data) {
  setCorsHeaders(res);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (_) {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function timingSafeMatch(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function checkPin(req, res) {
  if (!TEAM_PIN) return true;
  const provided = req.headers['x-team-pin'];
  if (!timingSafeMatch(provided, TEAM_PIN)) {
    sendJson(res, 401, { error: 'PIN_REQUIRED', message: 'Falscher oder fehlender Team-PIN.' });
    return false;
  }
  return true;
}

function sanitizeId(val, maxLen = 80) {
  const s = String(val || '').trim().replace(/[^a-zA-Z0-9._:-]/g, '');
  return s.slice(0, maxLen);
}

function sanitizeText(val, fallback, maxLen = 60) {
  const s = String(val || '').trim().replace(/[\r\n\t]+/g, ' ');
  return (s || fallback).slice(0, maxLen);
}

function sanitizeColor(val) {
  const s = String(val || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : '#00e5ff';
}

function sanitizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const num = (v, def, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
  };
  return {
    weight: num(src.weight, DEFAULT_SETTINGS.weight, 35, 250),
    gender: src.gender === 'f' ? 'f' : 'm',
    alcRate: num(src.alcRate, DEFAULT_SETTINGS.alcRate, 0.08, 0.25),
    cafLimit: num(src.cafLimit, DEFAULT_SETTINGS.cafLimit, 100, 1000),
    cafHL: num(src.cafHL, DEFAULT_SETTINGS.cafHL, 1, 10),
    nicHL: num(src.nicHL, DEFAULT_SETTINGS.nicHL, 0.5, 6)
  };
}

function parseSettings(jsonStr) {
  try {
    return sanitizeSettings(JSON.parse(jsonStr));
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

// Lokaler Tages-Schlüssel YYYY-MM-DD unter Berücksichtigung des Client-Timezone-Offsets
function toLocalDateKey(tsMs, tzOffsetMinutes) {
  const shifted = new Date(tsMs - tzOffsetMinutes * 60000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getLocalStartOfDayMs(tsMs, tzOffsetMinutes) {
  const shifted = new Date(tsMs - tzOffsetMinutes * 60000);
  const utcMidnight = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return utcMidnight + tzOffsetMinutes * 60000;
}

function calcExpLevel(entries, type, halfLifeHours, tMs) {
  let sum = 0;
  for (const e of entries) {
    if (e.type !== type || e.ts > tMs) continue;
    const hrs = (tMs - e.ts) / 3600000;
    sum += e.amount * Math.pow(0.5, hrs / halfLifeHours);
  }
  return sum;
}

function calcAlcoholPromille(entries, settings, tMs) {
  const r = settings.gender === 'f' ? 0.6 : 0.7;
  const factor = settings.weight * r;
  const rate = settings.alcRate;
  const alcEntries = entries
    .filter(e => e.type === 'alc' && e.ts <= tMs)
    .sort((a, b) => a.ts - b.ts);

  let bac = 0;
  let lastTs = null;
  for (const e of alcEntries) {
    if (lastTs !== null) {
      bac = Math.max(0, bac - ((e.ts - lastTs) / 3600000) * rate);
    }
    bac += e.amount / factor;
    lastTs = e.ts;
  }
  if (lastTs !== null) {
    bac = Math.max(0, bac - ((tMs - lastTs) / 3600000) * rate);
  }
  return bac;
}

function computeStreakDays(lastTs, nowMs) {
  if (!Number.isFinite(lastTs) || lastTs <= 0) return null;
  const diff = nowMs - lastTs;
  if (diff < 0) return 0;
  return Math.floor(diff / 86400000);
}

// Prepared Statements
const upsertUserStmt = db.prepare(`
  INSERT INTO users (id, name, emoji, color, settings_json, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    emoji = excluded.emoji,
    color = excluded.color,
    settings_json = excluded.settings_json,
    updated_at = excluded.updated_at
`);

const upsertEntryStmt = db.prepare(`
  INSERT INTO entries (user_id, id, type, label, amount, ts, deleted, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(user_id, id) DO UPDATE SET
    type = excluded.type,
    label = excluded.label,
    amount = excluded.amount,
    ts = excluded.ts,
    deleted = excluded.deleted,
    updated_at = excluded.updated_at
  WHERE excluded.updated_at >= entries.updated_at
`);

const softDeleteEntryStmt = db.prepare(`
  UPDATE entries SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?
`);

const softDeleteAllUserStmt = db.prepare(`
  UPDATE entries SET deleted = 1, updated_at = ? WHERE user_id = ? AND deleted = 0
`);

const getUserActiveEntriesStmt = db.prepare(`
  SELECT id, type, label, amount, ts, updated_at
  FROM entries
  WHERE user_id = ? AND deleted = 0
  ORDER BY ts DESC
`);

const getUserDeletedIdsStmt = db.prepare(`
  SELECT id FROM entries WHERE user_id = ? AND deleted = 1 AND updated_at >= ?
`);

const getAllUsersStmt = db.prepare(`SELECT id, name, emoji, color, settings_json, updated_at FROM users ORDER BY updated_at DESC`);

const getActiveEntriesSinceStmt = db.prepare(`
  SELECT user_id, type, amount, ts
  FROM entries
  WHERE deleted = 0 AND ts >= ?
`);

const getLastEntryByUserTypeStmt = db.prepare(`
  SELECT user_id, type, MAX(ts) AS last_ts
  FROM entries
  WHERE deleted = 0
  GROUP BY user_id, type
`);

const getArchiveEntriesStmt = db.prepare(`
  SELECT id, type, label, amount, ts
  FROM entries
  WHERE user_id = ? AND deleted = 0 AND ts >= ?
  ORDER BY ts DESC
`);

const getUserExistsStmt = db.prepare(`SELECT id, name, emoji, color, settings_json FROM users WHERE id = ?`);

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method;

  if (method === 'OPTIONS') {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  // Healthcheck ohne PIN-Pflicht (für Docker & Auto-Discovery)
  if (pathname === '/api/health' && method === 'GET') {
    const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    const entryCount = db.prepare('SELECT COUNT(*) AS c FROM entries WHERE deleted = 0').get().c;
    return sendJson(res, 200, {
      ok: true,
      mode: 'portainer-sqlite',
      version: '2.0.0',
      pinRequired: Boolean(TEAM_PIN),
      users: userCount,
      entries: entryCount
    });
  }

  if (!checkPin(req, res)) return;

  if (pathname === '/api/sync' && method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { error: err.message });
    }

    const userId = sanitizeId(body.userId);
    if (!userId || userId.length < 4) {
      return sendJson(res, 400, { error: 'INVALID_USER_ID' });
    }

    const now = Date.now();
    const profile = body.profile && typeof body.profile === 'object' ? body.profile : {};
    const name = sanitizeText(profile.name, 'Spieler', 24);
    const emoji = sanitizeText(profile.emoji, '⚡', 8);
    const color = sanitizeColor(profile.color);
    const settings = sanitizeSettings(body.settings);

    const incomingEntries = Array.isArray(body.entries) ? body.entries.slice(0, 5000) : [];
    const deletedIds = Array.isArray(body.deletedIds) ? body.deletedIds.slice(0, 2000) : [];

    db.exec('BEGIN IMMEDIATE');
    try {
      upsertUserStmt.run(userId, name, emoji, color, JSON.stringify(settings), now);

      for (const e of incomingEntries) {
        if (!e || typeof e !== 'object') continue;
        const id = sanitizeId(e.id);
        const type = String(e.type || '');
        const amount = Number(e.amount);
        const ts = Number(e.ts);
        if (!id || !VALID_TYPES.has(type)) continue;
        if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) continue;
        if (!Number.isFinite(ts) || ts < 946684800000 || ts > now + 86400000) continue;
        const label = sanitizeText(e.label, type.toUpperCase(), 80);
        const updatedAt = Number.isFinite(Number(e.updatedAt)) ? Number(e.updatedAt) : Math.min(ts, now);
        upsertEntryStmt.run(userId, id, type, label, amount, Math.round(ts), 0, Math.round(updatedAt));
      }

      for (const rawDelId of deletedIds) {
        const delId = sanitizeId(rawDelId);
        if (delId) {
          softDeleteEntryStmt.run(now, userId, delId);
        }
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Sync error:', err);
      return sendJson(res, 500, { error: 'DB_ERROR' });
    }

    const activeEntries = getUserActiveEntriesStmt.all(userId).slice(0, 3000);
    const recentDeleted = getUserDeletedIdsStmt.all(userId, now - 90 * 86400000).map(r => r.id);

    return sendJson(res, 200, {
      ok: true,
      serverTime: now,
      entries: activeEntries,
      deletedIds: recentDeleted
    });
  }

  if (pathname === '/api/leaderboard' && method === 'GET') {
    const daysParam = Number(urlObj.searchParams.get('days') || 1);
    const days = [1, 7, 30].includes(daysParam) ? daysParam : 1;
    const tzOffset = Number(urlObj.searchParams.get('tzOffset') || 0);
    const safeTz = Number.isFinite(tzOffset) ? Math.max(-840, Math.min(840, tzOffset)) : 0;
    const now = Date.now();

    const todayStartMs = getLocalStartOfDayMs(now, safeTz);
    const rangeStartMs = days === 1 ? todayStartMs : todayStartMs - (days - 1) * 86400000;
    // Für Live-Werte (Halbwertszeit / Alkohol) reichen die letzten 48 Stunden
    const liveSinceMs = Math.min(rangeStartMs, now - 48 * 3600000);

    const users = getAllUsersStmt.all();
    const rows = getActiveEntriesSinceStmt.all(liveSinceMs);
    const lastRows = getLastEntryByUserTypeStmt.all();

    const lastMap = new Map();
    for (const r of lastRows) {
      lastMap.set(`${r.user_id}:${r.type}`, r.last_ts);
    }

    const entriesByUser = new Map();
    for (const r of rows) {
      if (!entriesByUser.has(r.user_id)) entriesByUser.set(r.user_id, []);
      entriesByUser.get(r.user_id).push(r);
    }

    const members = users.map(u => {
      const settings = parseSettings(u.settings_json);
      const userEntries = entriesByUser.get(u.id) || [];
      let totalCaf = 0;
      let totalAlc = 0;
      let totalNic = 0;
      let count = 0;

      for (const e of userEntries) {
        if (e.ts >= rangeStartMs) {
          count += 1;
          if (e.type === 'caf') totalCaf += e.amount;
          else if (e.type === 'alc') totalAlc += e.amount;
          else if (e.type === 'nic') totalNic += e.amount;
        }
      }

      const liveCaf = calcExpLevel(userEntries, 'caf', settings.cafHL, now);
      const liveAlc = calcAlcoholPromille(userEntries, settings, now);
      const liveNic = calcExpLevel(userEntries, 'nic', settings.nicHL, now);

      return {
        id: u.id,
        name: u.name,
        emoji: u.emoji,
        color: u.color,
        updatedAt: u.updated_at,
        count,
        totals: {
          caf: Math.round(totalCaf),
          alc: Number(totalAlc.toFixed(1)),
          nic: Number(totalNic.toFixed(1))
        },
        live: {
          caf: Math.round(liveCaf),
          alc: Number(liveAlc.toFixed(2)),
          nic: Number(liveNic.toFixed(1))
        },
        streaks: {
          alcFreeDays: computeStreakDays(lastMap.get(`${u.id}:alc`), now),
          nicFreeDays: computeStreakDays(lastMap.get(`${u.id}:nic`), now)
        }
      };
    });

    return sendJson(res, 200, {
      ok: true,
      days,
      rangeStartMs,
      generatedAt: now,
      members
    });
  }

  if (pathname === '/api/archive' && method === 'GET') {
    const userId = sanitizeId(urlObj.searchParams.get('userId'));
    if (!userId) return sendJson(res, 400, { error: 'MISSING_USER_ID' });

    const daysParam = Number(urlObj.searchParams.get('days') || 30);
    const days = [14, 30, 90, 365].includes(daysParam) ? daysParam : 30;
    const tzOffset = Number(urlObj.searchParams.get('tzOffset') || 0);
    const safeTz = Number.isFinite(tzOffset) ? Math.max(-840, Math.min(840, tzOffset)) : 0;
    const now = Date.now();

    const todayStartMs = getLocalStartOfDayMs(now, safeTz);
    const rangeStartMs = todayStartMs - (days - 1) * 86400000;

    const entries = getArchiveEntriesStmt.all(userId, rangeStartMs);
    const user = getUserExistsStmt.get(userId);

    const dayMap = new Map();
    for (let i = days - 1; i >= 0; i--) {
      const key = toLocalDateKey(todayStartMs - i * 86400000, safeTz);
      dayMap.set(key, { date: key, caf: 0, alc: 0, nic: 0, count: 0 });
    }

    let totalCaf = 0;
    let totalAlc = 0;
    let totalNic = 0;

    for (const e of entries) {
      const key = toLocalDateKey(e.ts, safeTz);
      const bucket = dayMap.get(key);
      if (!bucket) continue;
      bucket.count += 1;
      if (e.type === 'caf') { bucket.caf += e.amount; totalCaf += e.amount; }
      else if (e.type === 'alc') { bucket.alc += e.amount; totalAlc += e.amount; }
      else if (e.type === 'nic') { bucket.nic += e.amount; totalNic += e.amount; }
    }

    const daily = Array.from(dayMap.values()).map(d => ({
      date: d.date,
      caf: Math.round(d.caf),
      alc: Number(d.alc.toFixed(1)),
      nic: Number(d.nic.toFixed(1)),
      count: d.count
    }));

    const activeDays = daily.filter(d => d.count > 0).length;
    let peakCaf = { date: null, value: 0 };
    let peakAlc = { date: null, value: 0 };
    let peakNic = { date: null, value: 0 };
    let curAlcFree = 0;
    let maxAlcFree = 0;
    let curNicFree = 0;
    let maxNicFree = 0;

    for (const d of daily) {
      if (d.caf > peakCaf.value) peakCaf = { date: d.date, value: d.caf };
      if (d.alc > peakAlc.value) peakAlc = { date: d.date, value: d.alc };
      if (d.nic > peakNic.value) peakNic = { date: d.date, value: d.nic };
      if (d.alc === 0) { curAlcFree += 1; if (curAlcFree > maxAlcFree) maxAlcFree = curAlcFree; }
      else curAlcFree = 0;
      if (d.nic === 0) { curNicFree += 1; if (curNicFree > maxNicFree) maxNicFree = curNicFree; }
      else curNicFree = 0;
    }

    return sendJson(res, 200, {
      ok: true,
      days,
      user: user ? { id: user.id, name: user.name, emoji: user.emoji, color: user.color } : null,
      daily,
      summary: {
        totalCaf: Math.round(totalCaf),
        totalAlc: Number(totalAlc.toFixed(1)),
        totalNic: Number(totalNic.toFixed(1)),
        totalEntries: entries.length,
        activeDays,
        avgCaf: Math.round(totalCaf / days),
        avgAlc: Number((totalAlc / days).toFixed(1)),
        avgNic: Number((totalNic / days).toFixed(1)),
        peakCaf,
        peakAlc,
        peakNic,
        alcFreeStreakDays: curAlcFree,
        longestAlcFreeDays: maxAlcFree,
        nicFreeStreakDays: curNicFree,
        longestNicFreeDays: maxNicFree
      },
      entries: entries.slice(0, 500)
    });
  }

  const deleteMatch = pathname.match(/^\/api\/entries\/([^/]+)\/([^/]+)$/);
  if (deleteMatch && method === 'DELETE') {
    const userId = sanitizeId(decodeURIComponent(deleteMatch[1]));
    const entryId = sanitizeId(decodeURIComponent(deleteMatch[2]));
    if (!userId || !entryId) return sendJson(res, 400, { error: 'INVALID_IDS' });
    softDeleteEntryStmt.run(Date.now(), userId, entryId);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/reset' && method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (_) {
      return sendJson(res, 400, { error: 'INVALID_JSON' });
    }
    const userId = sanitizeId(body.userId);
    if (!userId) return sendJson(res, 400, { error: 'MISSING_USER_ID' });
    softDeleteAllUserStmt.run(Date.now(), userId);
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: 'NOT_FOUND' });
}

function serveStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/') reqPath = '/index.html';

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const baseName = path.basename(filePath);
  const cacheControl = (baseName === 'index.html' || baseName === 'sw.js' || baseName === 'manifest.json')
    ? 'no-cache, no-store, must-revalidate'
    : 'public, max-age=604800';

  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff'
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  let urlObj;
  try {
    urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch (_) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  if (urlObj.pathname.startsWith('/api/')) {
    handleApi(req, res, urlObj).catch(err => {
      console.error('Unhandled API error:', err);
      sendJson(res, 500, { error: 'INTERNAL_ERROR' });
    });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    res.end('Method Not Allowed');
    return;
  }

  serveStatic(req, res, urlObj);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`SysTracker Server v2 läuft auf Port ${PORT} (DB: ${DB_PATH}, PIN: ${TEAM_PIN ? 'aktiv' : 'aus'})`);
});

function shutdown() {
  server.close(() => {
    try { db.close(); } catch (_) {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
