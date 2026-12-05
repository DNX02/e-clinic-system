// The per-minute maintenance must not save the database when nothing changed (29.11.2026: an old failed
// Telegram reminder made it save everything every minute). Run: node scripts/test-maintenance-writes.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const port = 31992;
const dataDir = await mkdtemp(join(tmpdir(), "eclinic-maintenance-"));
const dbPath = join(dataDir, "db.json");
const env = { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dataDir, DATABASE_URL: "", INITIAL_ADMIN_PASSWORD: "TestAdmin1234", TELEGRAM_BOT_TOKEN: "000:test-not-real" };
const run = async (ms) => {
  const server = spawn(process.execPath, ["server.js"], { cwd: process.cwd(), env, stdio: "ignore" });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await fetch(`http://127.0.0.1:${port}/api/server-info`).catch(() => {}); // loads (and on first start creates) the database
  await new Promise((resolve) => setTimeout(resolve, ms));
  server.kill();
  await new Promise((resolve) => setTimeout(resolve, 300));
};
try {
  await run(500); // creates db.json
  const db = JSON.parse(await readFile(dbPath, "utf8"));
  db.settings ||= {};
  db.settings.backupStatus = { createdAt: new Date().toISOString(), verified: true }; // today's backup is done
  // and, on a Saturday, today's weekly nurses' report too (Dushanbe date)
  db.settings.weeklyNurseReport = { lastSentDate: new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10) };
  db.reminderQueue = [{ id: "r1", channel: "telegram", status: "error", reason: "Telegram не принял напоминание", scheduledAt: "2026-11-01T00:00:00.000Z" }];
  await writeFile(dbPath, JSON.stringify(db));
  const before = (await stat(dbPath)).mtimeMs;
  await run(7000); // maintenance runs 5 s after start
  assert.equal((await stat(dbPath)).mtimeMs, before, "nothing changed, so nothing is saved");
  console.log("Maintenance writes test passed.");
} finally {
  await rm(dataDir, { recursive: true, force: true });
}
