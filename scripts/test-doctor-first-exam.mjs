// A patient added by a doctor counts as that doctor's first exam (4.12.2026: doctors saw zeros); a full
// exam the same day replaces it; patients added earlier get it on start. Run: node scripts/test-doctor-first-exam.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const port = 31984;
const base = `http://127.0.0.1:${port}`;
const dataDir = await mkdtemp(join(tmpdir(), "eclinic-first-exam-"));
let server;
const start = async () => {
  server = spawn(process.execPath, ["server.js"], { cwd: process.cwd(), env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dataDir, DATABASE_URL: "", INITIAL_ADMIN_PASSWORD: "TestAdmin1234" }, stdio: "ignore" });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
const stop = () => new Promise((resolve) => { server.once("exit", resolve); server.kill(); });
const post = (path, body, cookie) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
const cookieOf = (response) => (response.headers.get("set-cookie") || "").split(";")[0];
const patient = (last, phone) => ({ lastName: last, firstName: "Тест", birthDate: "1960-01-01", sex: "male", phone, address: "Душанбе", clinic: "Поликлиника №11",
  age: 66, height: 170, weight: 90, rabitoWaist: 100, activity: "no", vegetables: "no", bpMeds: "no", highGlucose: "no", familyDiabetes: "none", smoker: "no", systolic: 150, diastolic: 95 });
try {
  await start();
  const admin = cookieOf(await post("/api/login/admin", { username: "admin", password: "TestAdmin1234" }));
  assert.equal((await post("/api/admin/doctors", { fullName: "Добавлялова Врач", login: "add11", accessKey: "Doctor12345", passport: "T", clinic: "Поликлиника №11", specialty: "Терапевт", experienceYears: 5 }, admin)).status, 201);
  const doctor = cookieOf(await post("/api/login/doctor", { login: "add11", accessKey: "Doctor12345" }));
  const workspace = async () => (await fetch(`${base}/api/doctor/workspace`, { headers: { Cookie: doctor } })).json();

  // 1. Adding a patient counts as the first exam, with the measured values.
  const added = await post("/api/doctor/surveys", patient("Добавленов", "+992900002001"), doctor);
  assert.equal(added.status, 201);
  const { survey, visit } = await added.json();
  assert.equal(visit.source, "doctor_added_patient");
  assert.equal(visit.surveyId, survey.id);
  assert.equal(visit.systolic, 150);
  assert.equal((await workspace()).visits.length, 1, "the doctor's counter is no longer zero");

  // 2. A full exam the same day replaces it: still one exam.
  const full = await post("/api/doctor/visits", { surveyId: survey.id, weight: 90, height: 170, systolic: 145, diastolic: 92, diagnosis: "АГ 1 ст.", referrals: [], diabetesDrugs: [],
    hypertensionDrugs: ["Амлодипин 5 мг"], lifestyleRecommendations: [], laboratoryTests: [] }, doctor);
  assert.equal(full.status, 201);
  const fullBody = await full.json();
  assert.equal(fullBody.replacedVisitId, visit.id);
  const after = (await workspace()).visits;
  assert.equal(after.length, 1);
  assert.equal(after[0].diagnosis, "АГ 1 ст.");
  assert.equal(after[0].source, undefined);

  // 3. A patient added before this change gets the first exam when the server starts.
  await stop();
  const dbPath = join(dataDir, "db.json");
  const db = JSON.parse(await readFile(dbPath, "utf8"));
  db.nurseSurveys.push({ ...survey, id: "old-doctor-patient", clientSurveyId: undefined, patient: { ...survey.patient, lastName: "Старов" }, createdByDoctorId: db.doctors[0].id, createdAt: "2026-12-01T05:00:00.000Z" });
  await writeFile(dbPath, JSON.stringify(db));
  await start();
  const doctor2 = cookieOf(await post("/api/login/doctor", { login: "add11", accessKey: "Doctor12345" }));
  const visits = (await (await fetch(`${base}/api/doctor/workspace`, { headers: { Cookie: doctor2 } })).json()).visits;
  const backfilled = visits.find((item) => item.surveyId === "old-doctor-patient");
  assert.ok(backfilled, "earlier patient got its first exam");
  assert.equal(backfilled.createdAt, "2026-12-01T05:00:00.000Z", "dated by the day the patient was added");
  assert.equal(visits.length, 2);
  console.log("Doctor first exam test passed.");
} finally {
  if (server?.exitCode === null) server.kill();
  await rm(dataDir, { recursive: true, force: true });
}
