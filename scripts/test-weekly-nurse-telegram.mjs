// The weekly nurses' PDF goes to the Telegram report chat (sendDocument). A local stand-in plays Telegram.
// Run: node scripts/test-weekly-nurse-telegram.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const received = [];
const telegram = createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => { received.push({ url: req.url, type: req.headers["content-type"] || "", body: Buffer.concat(chunks) }); res.setHeader("Content-Type", "application/json"); res.end('{"ok":true}'); });
}).listen(31981, "127.0.0.1");
const port = 31980, base = `http://127.0.0.1:${port}`, TOKEN = "w".repeat(40);
const dataDir = await mkdtemp(join(tmpdir(), "eclinic-weekly-"));
const server = spawn(process.execPath, ["server.js"], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dataDir, DATABASE_URL: "", INITIAL_ADMIN_PASSWORD: "TestAdmin1234",
  REPORT_API_TOKEN: TOKEN, TELEGRAM_BOT_TOKEN: "123:test", TELEGRAM_REPORT_CHAT_ID: "-100777", TELEGRAM_API_BASE: "http://127.0.0.1:31981" }, stdio: "ignore" });
try {
  for (let i = 0; i < 100; i += 1) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const call = (q) => fetch(`${base}/api/reports/nurse-weekly-telegram${q}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal((await fetch(`${base}/api/reports/nurse-weekly-telegram?send=1`)).status, 401, "needs the report key");
  const info = await (await call("")).json();
  assert.match(info.period.from, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(info.telegramConfigured, true);
  const before = received.filter((r) => r.url.includes("sendDocument")).length;
  const sent = await call("?send=1");
  assert.equal(sent.status, 200);
  const doc = received.filter((r) => r.url.includes("sendDocument"));
  assert.equal(doc.length, before + 1);
  const last = doc.at(-1);
  assert.match(last.url, /\/bot123:test\/sendDocument$/);
  assert.match(last.type, /multipart\/form-data/);
  const text = last.body.toString("latin1");
  assert.ok(text.includes("-100777"), "to the report chat");
  assert.ok(text.includes("%PDF-"), "a PDF file is attached");
  assert.match(last.body.toString("utf8"), /Анкеты медсестёр за/);
  console.log("Weekly nurse Telegram test passed.");
} finally {
  server.kill(); telegram.close();
  await rm(dataDir, { recursive: true, force: true });
}
