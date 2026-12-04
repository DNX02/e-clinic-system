import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

export function labHasResult(lab) {
  return Boolean(String(lab.result || '').trim() || Object.values(lab.fields || {}).some(value => String(value || '').trim()));
}

export function patientChanges(before, after) {
  return Object.keys(after).filter(key => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
    .map(field => ({ field, before: before[field] ?? null, after: after[field] ?? null }));
}

export function waitingPatients(db, now = Date.now()) {
  const visited = new Set((db.doctorVisits || []).map(visit => visit.surveyId));
  return (db.nurseSurveys || []).filter(survey => survey.needsDoctor && !survey.archivedAt && !visited.has(survey.id))
    .map(survey => ({ id: survey.id, patientName: [survey.patient?.lastName, survey.patient?.firstName, survey.patient?.middleName].filter(Boolean).join(' '),
      clinic: survey.patient?.clinic || survey.clinic || '', phone: survey.patient?.phone || '',
      waitingDays: Math.max(0, Math.floor((now - Date.parse(survey.createdAt)) / 86400000)),
      status: survey.outreach?.status || 'pending', updatedAt: survey.outreach?.updatedAt || '' }))
    .sort((a, b) => b.waitingDays - a.waitingDays);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

export async function verifyBackupRestore(snapshot, { pool, directory, collections, timeoutMs = 0 }) {
  const counts = {};
  for (const name of collections) {
    if (!Array.isArray(snapshot[name])) throw new Error(`В копии отсутствует коллекция ${name}`);
    const ids = snapshot[name].map(item => item.id);
    if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error(`Неверные идентификаторы: ${name}`);
    counts[name] = ids.length;
  }
  if (!snapshot.admins.some(admin => admin.role === 'owner' && admin.passwordHash)) throw new Error('В копии отсутствует доступ главного администратора');
  if (pool) {
    const client = await pool.connect();
    const schema = `restore_check_${randomUUID().replaceAll('-', '')}`;
    try {
      await client.query('BEGIN');
      // The whole database goes through here once a night: it needs more than the 8 s meant for user requests
      // (29.11.2026: five "Query read timeout" in a row before it passed).
      if (timeoutMs) await client.query(`SET LOCAL statement_timeout = ${Math.round(timeoutMs)}`);
      const query = (text, values) => client.query(timeoutMs ? { text, values, query_timeout: timeoutMs } : { text, values });
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`CREATE TABLE "${schema}".records (collection text, id text, data jsonb, PRIMARY KEY(collection, id))`);
      // In batches of 1000 with running hashes: the whole database at once took ~1 GB of memory and froze the
      // server for 10 s, and on 4.12.2026 the nightly backup ran out of memory and took the service down.
      const byId = (a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
      for (const name of collections) {
        const sorted = [...snapshot[name]].sort(byId);
        const written = createHash('sha256');
        for (let i = 0; i < sorted.length; i += 1000) {
          const batch = sorted.slice(i, i + 1000);
          const json = batch.map(item => JSON.stringify(canonical(item)));
          for (const line of json) written.update(line).update('\n');
          await query(`INSERT INTO "${schema}".records SELECT $1, item->>'id', item FROM jsonb_array_elements($2::jsonb) item`, [name, `[${json.join(',')}]`]);
          await new Promise(resolve => setImmediate(resolve));
        }
        const restored = createHash('sha256');
        let last = '';
        let read = 0;
        for (;;) {
          const page = await query(`SELECT id, data FROM "${schema}".records WHERE collection=$1 AND id COLLATE "C" > $2 ORDER BY id COLLATE "C" LIMIT 1000`, [name, last]);
          for (const row of page.rows) restored.update(JSON.stringify(canonical(row.data))).update('\n');
          read += page.rows.length;
          if (page.rows.length < 1000) break;
          last = page.rows.at(-1).id;
          await new Promise(resolve => setImmediate(resolve));
        }
        if (read !== sorted.length || restored.digest('hex') !== written.digest('hex')) throw new Error(`Не совпали восстановленные данные: ${name}`);
      }
      await client.query(`CREATE TABLE "${schema}".settings (data jsonb)`);
      await client.query(`INSERT INTO "${schema}".settings VALUES ($1::jsonb)`, [JSON.stringify(snapshot.settings || {})]);
      const settings = await client.query(`SELECT data FROM "${schema}".settings`);
      if (digest(settings.rows[0].data) !== digest(snapshot.settings || {})) throw new Error('Не совпали восстановленные настройки');
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
  } else {
    const temporary = await mkdtemp(join(directory, 'restore-check-'));
    try {
      await writeFile(join(temporary, 'db.json'), JSON.stringify(snapshot), { mode: 0o600 });
      const restored = JSON.parse(await readFile(join(temporary, 'db.json'), 'utf8'));
      if (digest(restored) !== digest(snapshot)) throw new Error('Не совпали восстановленные данные');
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
  return { verifiedAt: new Date().toISOString(), mode: pool ? 'postgres-isolated-schema' : 'isolated-file-database', counts };
}
