/**
 * Scripto cloud sync — Cloudflare Pages Functions (D1 backed).
 *
 * The sync key the writer types is never stored. The workspace is the
 * SHA-256 of that key, and every row is scoped to it.
 *
 *   GET  /api/library               full snapshot for this workspace
 *   POST /api/sync                  bulk merge (LWW) + snapshot
 *   POST /api/projects              upsert one project (LWW)
 *   POST /api/projects/:id/delete   tombstone one project (LWW)
 *   POST /api/initialized           mark the workspace as seeded
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

const MAX_BODY = 2_500_000;
const ID_RE = /^[A-Za-z0-9_-]{1,96}$/;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS,
    },
  });
}

function fail(status, error) {
  return json({ error }, status);
}

async function workspaceFor(key) {
  const bytes = new TextEncoder().encode(key);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function readKey(request) {
  const raw = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  const key = (match ? match[1] : '').trim();
  if (key.length < 8 || key.length > 200) return null;
  return key;
}

function msOf(value) {
  if (typeof value !== 'string') return NaN;
  return Date.parse(value);
}

function normalizeIso(ms) {
  return new Date(ms).toISOString();
}

function validateProject(project) {
  if (!project || typeof project !== 'object' || Array.isArray(project)) return null;
  if (typeof project.id !== 'string' || !ID_RE.test(project.id)) return null;
  const ms = msOf(project.updatedAt);
  if (!Number.isFinite(ms)) return null;
  if (!Array.isArray(project.blocks)) return null;
  return { project, ms: Math.round(ms) };
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return { error: fail(413, 'That sync payload is too large.') };
  if (!text) return { body: {} };
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { error: fail(400, 'Expected a JSON object.') };
    }
    return { body };
  } catch {
    return { error: fail(400, 'Body is not valid JSON.') };
  }
}

async function readSnapshot(env, workspace) {
  const results = await env.DB.batch([
    env.DB.prepare(
      'SELECT data FROM projects WHERE workspace = ? AND deleted = 0 ORDER BY updated_ms DESC',
    ).bind(workspace),
    env.DB.prepare(
      'SELECT id, updated_at FROM projects WHERE workspace = ? AND deleted = 1 ORDER BY updated_ms DESC',
    ).bind(workspace),
    env.DB.prepare('SELECT initialized FROM meta WHERE workspace = ?').bind(workspace),
  ]);

  const projects = [];
  for (const row of results[0].results || []) {
    try {
      projects.push(JSON.parse(row.data));
    } catch {
      // Skip a damaged row rather than failing the whole library.
    }
  }
  const deleted = (results[1].results || []).map((row) => ({
    id: row.id,
    deletedAt: row.updated_at,
  }));
  const initialized = (results[2].results || []).some((row) => row.initialized === 1);
  return { initialized, projects, deleted };
}

function upsertProjectStmt(env, workspace, project, ms) {
  const iso = normalizeIso(ms);
  return env.DB.prepare(
    `INSERT INTO projects (workspace, id, data, updated_at, updated_ms, deleted)
     VALUES (?, ?, ?, ?, ?, 0)
     ON CONFLICT(workspace, id) DO UPDATE SET
       data = excluded.data,
       updated_at = excluded.updated_at,
       updated_ms = excluded.updated_ms,
       deleted = 0
     WHERE excluded.updated_ms >= projects.updated_ms`,
  ).bind(workspace, project.id, JSON.stringify(project), iso, ms);
}

function deleteProjectStmt(env, workspace, id, deletedAt, ms) {
  const iso = normalizeIso(ms);
  return env.DB.prepare(
    `INSERT INTO projects (workspace, id, data, updated_at, updated_ms, deleted)
     VALUES (?, ?, NULL, ?, ?, 1)
     ON CONFLICT(workspace, id) DO UPDATE SET
       data = NULL,
       updated_at = excluded.updated_at,
       updated_ms = excluded.updated_ms,
       deleted = 1
     WHERE excluded.updated_ms >= projects.updated_ms`,
  ).bind(workspace, id, iso, ms);
}

async function runChunked(env, statements) {
  const chunk = 40;
  for (let i = 0; i < statements.length; i += chunk) {
    await env.DB.batch(statements.slice(i, i + chunk));
  }
}

async function handle(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (!path.startsWith('/api/')) return fail(404, 'Not found.');

  const key = readKey(request);
  if (!key) return fail(401, 'Add a sync key to connect.');

  if (!env.DB) return fail(500, 'Cloud sync storage is not configured.');
  const workspace = await workspaceFor(key);

  if (path === '/api/library') {
    if (request.method !== 'GET') return fail(405, 'Use GET.');
    try {
      return json(await readSnapshot(env, workspace));
    } catch (error) {
      return fail(500, `Couldn’t read the library: ${error?.message || error}`);
    }
  }

  if (request.method !== 'POST') return fail(405, 'Use POST.');

  if (path === '/api/projects') {
    const { body, error } = await readBody(request);
    if (error) return error;
    const validated = validateProject(body.project);
    if (!validated) return fail(400, 'That project is missing an id, blocks or a valid timestamp.');
    try {
      await upsertProjectStmt(env, workspace, validated.project, validated.ms).run();
      const row = await env.DB.prepare(
        'SELECT data, updated_at, deleted FROM projects WHERE workspace = ? AND id = ?',
      )
        .bind(workspace, validated.project.id)
        .first();
      if (!row || row.deleted === 1) {
        return json({ project: null, deletedAt: row?.updated_at ?? null });
      }
      return json({ project: JSON.parse(row.data), deletedAt: null });
    } catch (err) {
      return fail(500, `Couldn’t save the project: ${err?.message || err}`);
    }
  }

  const deleteMatch = /^\/api\/projects\/([^/]+)\/delete$/.exec(path);
  if (deleteMatch) {
    const id = decodeURIComponent(deleteMatch[1]);
    if (!ID_RE.test(id)) return fail(400, 'Unsupported project id.');
    const { body, error } = await readBody(request);
    if (error) return error;
    const ms = Number.isFinite(msOf(body.deletedAt)) ? Math.round(msOf(body.deletedAt)) : Date.now();
    try {
      await deleteProjectStmt(env, workspace, id, body.deletedAt, ms).run();
      const row = await env.DB.prepare(
        'SELECT updated_at, deleted FROM projects WHERE workspace = ? AND id = ?',
      )
        .bind(workspace, id)
        .first();
      if (!row || row.deleted === 0) return json({ id, deleted: false, deletedAt: null });
      return json({ id, deleted: true, deletedAt: row.updated_at });
    } catch (err) {
      return fail(500, `Couldn’t delete the project: ${err?.message || err}`);
    }
  }

  if (path === '/api/initialized') {
    try {
      const iso = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO meta (workspace, initialized, updated_at) VALUES (?, 1, ?)
         ON CONFLICT(workspace) DO UPDATE SET initialized = 1, updated_at = excluded.updated_at`,
      )
        .bind(workspace, iso)
        .run();
      return json({ initialized: true });
    } catch (err) {
      return fail(500, `Couldn’t update the library marker: ${err?.message || err}`);
    }
  }

  if (path === '/api/sync') {
    const { body, error } = await readBody(request);
    if (error) return error;
    const projects = Array.isArray(body.projects) ? body.projects : [];
    const deletions = Array.isArray(body.deletions) ? body.deletions : [];
    if (projects.length > 2000 || deletions.length > 2000) {
      return fail(413, 'Too many items in one sync.');
    }
    const statements = [];
    for (const item of projects) {
      const validated = validateProject(item);
      if (!validated) continue;
      statements.push(upsertProjectStmt(env, workspace, validated.project, validated.ms));
    }
    for (const item of deletions) {
      if (!item || typeof item.id !== 'string' || !ID_RE.test(item.id)) continue;
      const ms = Number.isFinite(msOf(item.deletedAt)) ? Math.round(msOf(item.deletedAt)) : Date.now();
      statements.push(deleteProjectStmt(env, workspace, item.id, item.deletedAt, ms));
    }
    if (body.initialized === true) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO meta (workspace, initialized, updated_at) VALUES (?, 1, ?)
           ON CONFLICT(workspace) DO UPDATE SET initialized = 1, updated_at = excluded.updated_at`,
        ).bind(workspace, new Date().toISOString()),
      );
    }
    try {
      await runChunked(env, statements);
      return json(await readSnapshot(env, workspace));
    } catch (err) {
      return fail(500, `Couldn’t sync: ${err?.message || err}`);
    }
  }

  return fail(404, 'Not found.');
}

export async function onRequest(context) {
  try {
    return await handle(context.request, context.env);
  } catch (error) {
    return json({ error: `Unexpected sync error: ${error?.message || error}` }, 500);
  }
}
