// Browser end-to-end test (Chromium via Playwright): nurse, doctor, admin and public pages.
// Run: node scripts/e2e-browser.mjs   (needs the `playwright` package, e.g. globally installed)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const port = 31992;
const base = `http://127.0.0.1:${port}`;
const adminPassword = "TestAdmin1234";
const doctorPassword = "DoctorTest1234";
const dataDir = await mkdtemp(join(tmpdir(), "eclinic-e2e-"));
const server = spawn(process.execPath, ["server.js"], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dataDir, DATABASE_URL: "", INITIAL_ADMIN_PASSWORD: adminPassword },
  stdio: "ignore"
});
for (let i = 0; i < 60; i += 1) {
  try { if ((await fetch(`${base}/api/health`)).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 100));
}

const results = [];
const pageProblems = [];
async function step(name, fn) {
  try { await fn(); results.push([true, name]); console.log(`  ok   ${name}`); }
  catch (error) { results.push([false, name, error]); console.log(`  FAIL ${name}\n       ${String(error.message).split("\n").slice(0, process.env.E2E_VERBOSE ? 12 : 1).join("\n       ")}`); }
}
const api = async (path, { method = "POST", body, cookie } = {}) => {
  const response = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, data: await response.json().catch(() => ({})), cookie: (response.headers.get("set-cookie") || "").split(";")[0] };
};
const watch = (page, label) => {
  page.on("pageerror", (e) => pageProblems.push(`${label}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) pageProblems.push(`${label}: ${m.text().slice(0, 160)}`); });
};

const browser = await chromium.launch();
try {
  const adminLogin = await api("/api/login/admin", { body: { username: "admin", password: adminPassword } });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.cookie;
  assert.equal((await api("/api/admin/doctors", { cookie: adminCookie, body: { fullName: "Тестовый Врач", login: "dr1", accessKey: doctorPassword, passport: "T1", clinic: "Поликлиника №1", specialty: "Терапевт", experienceYears: 5 } })).status, 201);
  const clinic2Patient = await api("/api/nurse-surveys", { body: {
    lastName: "Чужой", firstName: "Пациент", birthDate: "1975-03-03", phone: "+992900000099", address: "Душанбе", clinic: "Поликлиника №2", nurseName: "Сестрина Мария",
    sex: "male", age: 51, height: 170, weight: 90, rabitoWaist: 100, activity: "no", vegetables: "no", bpMeds: "no", highGlucose: "no", familyDiabetes: "none", smoker: "no", systolic: 125, diastolic: 80 } });
  assert.equal(clinic2Patient.status, 201);

  // ---------- Nurse (phone) ----------
  console.log("Nurse survey (mobile)");
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const nurse = await phone.newPage();
  watch(nurse, "nurse");
  const nurseFields = {
    high: { nurseName: "Сестрина Мария", lastName: "Рахимов", firstName: "Алишер", birthDate: "1970-05-05", sex: "male", phone: "+992900111222", address: "Душанбе", clinic: "Поликлиника №1",
      height: 170, weight: 95, rabitoWaist: 110, activity: "no", vegetables: "no", bpMeds: "yes", highGlucose: "yes", familyDiabetes: "first", smoker: "yes", systolic: 150, diastolic: 95 },
    low: { nurseName: "Сестрина Мария", lastName: "Саидова", firstName: "Мадина", birthDate: "1998-01-01", sex: "female", phone: "+992900333444", address: "Душанбе", clinic: "Поликлиника №1",
      height: 165, weight: 58, rabitoWaist: 68, activity: "yes", vegetables: "yes", bpMeds: "no", highGlucose: "no", familyDiabetes: "none", smoker: "no", systolic: 115, diastolic: 75 },
    offline: { nurseName: "Сестрина Мария", lastName: "Офлайнов", firstName: "Фарход", birthDate: "1965-07-07", sex: "male", phone: "+992900555666", address: "Душанбе", clinic: "Поликлиника №1",
      height: 175, weight: 100, rabitoWaist: 112, activity: "no", vegetables: "no", bpMeds: "no", highGlucose: "no", familyDiabetes: "second", smoker: "no", systolic: 135, diastolic: 85 }
  };
  const openSurvey = async () => {
    await nurse.goto(`${base}/app-3-patient-survey`);
    await nurse.locator("[data-survey-lang-choice=ru]").click({ timeout: 3000 }).catch(() => {});
    await nurse.waitForSelector("#surveyForm");
  };
  const fillSurvey = async (values) => {
    for (const [name, value] of Object.entries(values)) {
      const field = nurse.locator(`#surveyForm [name="${name}"]`);
      if ((await field.evaluate((el) => el.tagName)) === "SELECT") await field.selectOption(String(value));
      else await field.fill(String(value));
    }
  };
  const resultText = async () => (await nurse.locator("#surveyResult").innerText()).replace(/\s+/g, " ");
  const clinic1Patients = async () => {
    const login = await api("/api/login/doctor", { body: { login: "dr1", accessKey: doctorPassword } });
    return (await api("/api/doctor/workspace", { method: "GET", cookie: login.cookie })).data.surveys;
  };

  await openSurvey();
  await step("form shows required fields and computes age/BMI", async () => {
    await fillSurvey({ birthDate: "1970-05-05", height: 170, weight: 95 });
    assert.equal(await nurse.inputValue('[name="age"]'), String(new Date().getFullYear() - 1970 - (new Date() < new Date(new Date().getFullYear(), 4, 5) ? 1 : 0)));
    assert.equal(await nurse.inputValue('[name="bmi"]'), "32.9");
  });
  await step("empty form is blocked by validation (no request sent)", async () => {
    await openSurvey();
    let posted = 0;
    nurse.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/api/nurse-surveys")) posted += 1; });
    await nurse.click('#surveyForm button[type="submit"]');
    await nurse.waitForTimeout(400);
    assert.equal(posted, 0);
    assert.ok(await nurse.locator("#surveyForm .field-invalid").count() > 3, "empty required fields are outlined in red");
  });
  await step("high-risk patient is referred to a doctor", async () => {
    await openSurvey();
    await fillSurvey(nurseFields.high);
    await nurse.click('#surveyForm button[type="submit"]');
    await nurse.waitForFunction(() => /Направить к врачу/.test(document.querySelector("#surveyResult")?.innerText || ""), null, { timeout: 5000 });
    const text = await resultText();
    assert.match(text, /FINDRISC: 25/);
    assert.match(text, /Высокий/);
  });
  await step("low-risk patient is NOT referred (FINDRISC < 14)", async () => {
    await openSurvey();
    await fillSurvey(nurseFields.low);
    await nurse.click('#surveyForm button[type="submit"]');
    await nurse.waitForFunction(() => /FINDRISC/.test(document.querySelector("#surveyResult")?.innerText || ""), null, { timeout: 5000 });
    assert.doesNotMatch(await resultText(), /Направить к врачу/);
  });
  await step("a wrong number is outlined in red; a comma works like a dot", async () => {
    await openSurvey();
    let posted = 0;
    const count = (r) => { if (r.method() === "POST" && r.url().includes("/api/nurse-surveys")) posted += 1; };
    nurse.on("request", count);
    await fillSurvey({ ...nurseFields.low, nurseName: "Мария", lastName: "Запятова", birthDate: "2099-01-01", phone: "+992900777888", height: "1,65", weight: "70..5", systolic: "75", diastolic: "80" });
    await nurse.click('#surveyForm button[type="submit"]');
    await nurse.waitForTimeout(300);
    assert.equal(posted, 0, "nothing is sent while a field is wrong");
    assert.deepEqual(await nurse.locator("#surveyForm .field-invalid").evaluateAll((els) => els.map((el) => el.name)), ["nurseName", "birthDate", "height", "weight", "systolic"], "every wrong field at once");
    const notes = (await nurse.locator("#surveyForm .field-error-text").allInnerTexts()).join(" | ");
    assert.match(notes, /фамилию и имя медсестры/);
    assert.match(notes, /не может быть в будущем/);
    assert.match(notes, /в сантиметрах/);
    assert.match(notes, /Введите число/);
    assert.match(notes, /Верхнее давление/);
    await fillSurvey({ nurseName: nurseFields.low.nurseName, birthDate: nurseFields.low.birthDate, height: String(nurseFields.low.height) });
    if (process.env.E2E_SHOT) await nurse.locator('#surveyForm [name="weight"]').locator("xpath=..").screenshot({ path: `${process.env.E2E_SHOT}-red.png` }).catch(() => {});
    await nurse.fill('#surveyForm [name="weight"]', "70,5");
    await nurse.fill('#surveyForm [name="systolic"]', "118");
    assert.equal(await nurse.locator("#surveyForm .field-invalid").count(), 0, "the outline goes away once corrected");
    await nurse.click('#surveyForm button[type="submit"]');
    await nurse.waitForFunction(() => /FINDRISC/.test(document.querySelector("#surveyResult")?.innerText || ""), null, { timeout: 5000 });
    nurse.off("request", count);
    const saved = (await clinic1Patients()).find((s) => s.patient.lastName === "Запятова");
    assert.equal(saved.measurements.weight, 70.5);
  });
  await step("same nurse resends the same patient the same day: confirmed, not saved twice", async () => {
    await openSurvey();
    await fillSurvey(nurseFields.high);
    await nurse.click('#surveyForm button[type="submit"]');
    await nurse.waitForFunction(() => /уже сохранена/.test(document.querySelector("#surveyResult")?.innerText || ""), null, { timeout: 5000 });
    assert.equal((await clinic1Patients()).filter((s) => s.patient.lastName === "Рахимов").length, 1);
  });
  await step("another nurse with the same patient gets a clear duplicate message", async () => {
    await openSurvey();
    await fillSurvey({ ...nurseFields.high, nurseName: "Другая Медсестра" });
    await nurse.click('#surveyForm button[type="submit"]');
    await nurse.waitForFunction(() => /уже существует/.test(document.querySelector("#surveyResult")?.innerText || ""), null, { timeout: 5000 });
    assert.equal((await clinic1Patients()).filter((s) => s.patient.lastName === "Рахимов").length, 1);
  });
  await step("taps while the survey is being sent do not send it again", async () => {
    await openSurvey();
    await fillSurvey({ ...nurseFields.low, lastName: "Тапова", phone: "+992900333999" });
    let posted = 0;
    const count = (r) => { if (r.method() === "POST" && r.url().includes("/api/nurse-surveys")) posted += 1; };
    nurse.on("request", count);
    await nurse.route("**/api/nurse-surveys", async (route) => { await new Promise((resolve) => setTimeout(resolve, 800)); await route.continue(); });
    const button = nurse.locator('#surveyForm button[type="submit"]');
    await button.click();
    await button.click({ force: true }).catch(() => {});
    await button.click({ force: true }).catch(() => {});
    await nurse.waitForFunction(() => /FINDRISC/.test(document.querySelector("#surveyResult")?.innerText || ""), null, { timeout: 8000 });
    await nurse.unroute("**/api/nurse-surveys");
    nurse.off("request", count);
    assert.equal(posted, 1, `one tap, one request (got ${posted})`);
    assert.equal((await clinic1Patients()).filter((s) => s.patient.lastName === "Тапова").length, 1);
  });
  await step("offline: survey is queued, then synced after reconnect", async () => {
    await openSurvey();
    await fillSurvey(nurseFields.offline);
    await phone.setOffline(true);
    await nurse.click('#surveyForm button[type="submit"]');
    await nurse.waitForFunction(() => /сохран|офлайн|очеред|синхрониз/i.test(document.querySelector("#surveyResult")?.innerText || ""), null, { timeout: 5000 });
    assert.equal((await clinic1Patients()).some((s) => s.patient.lastName === "Офлайнов"), false, "must not be on the server yet");
    const queued = await nurse.evaluate(async () => new Promise((resolve) => {
      const open = indexedDB.open("eclinic_offline_v2");
      open.onsuccess = () => { const req = open.result.transaction("nurse_surveys").objectStore("nurse_surveys").getAll(); req.onsuccess = () => resolve(req.result.length); };
    }));
    assert.equal(queued, 1, "one survey must be waiting in IndexedDB");
    await phone.setOffline(false); // the "online" event must trigger the sync by itself
    await nurse.waitForFunction(async () => {
      const db = await new Promise((resolve) => { const o = indexedDB.open("eclinic_offline_v2"); o.onsuccess = () => resolve(o.result); });
      return (await new Promise((resolve) => { const r = db.transaction("nurse_surveys").objectStore("nurse_surveys").getAll(); r.onsuccess = () => resolve(r.result.length); })) === 0;
    }, null, { timeout: 8000 });
    assert.equal((await clinic1Patients()).filter((s) => s.patient.lastName === "Офлайнов").length, 1);
  });
  await step("the survey opens with no internet at all (page reloaded offline)", async () => {
    await openSurvey(); // the service worker has the page
    await phone.setOffline(true);
    await nurse.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
    await nurse.waitForSelector("#surveyForm", { timeout: 8000 });
    assert.doesNotMatch(await nurse.locator("body").innerText(), /временно недоступен/);
    await phone.setOffline(false);
  });
  await step("server unreachable: clear message, the retry button works", async () => {
    await nurse.context().route("**/api/me", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Сервер перезагружается, повторите запрос" }) }));
    const doctorUrl = `${base}/app-2-doctor`;
    await nurse.goto(doctorUrl);
    await nurse.waitForSelector("#bootRetryButton");
    assert.match(await nurse.locator("body").innerText(), /временно недоступен/);
    await nurse.context().unroute("**/api/me");
    await nurse.click("#bootRetryButton");
    await nurse.waitForSelector("#doctorLogin", { timeout: 8000 });
    await openSurvey();
  });
  await step("offline copy of the same nurse's patient clears itself on sync", async () => {
    await openSurvey();
    await fillSurvey(nurseFields.high); // Рахимов was sent by this nurse today
    await phone.setOffline(true);
    await nurse.click('#surveyForm button[type="submit"]');
    await nurse.waitForFunction(() => /сохран|офлайн|очеред|синхрониз/i.test(document.querySelector("#surveyResult")?.innerText || ""), null, { timeout: 5000 });
    await phone.setOffline(false);
    await nurse.waitForFunction(() => /Все анкеты отправлены|Ҳама анкетаҳо/.test(document.querySelector("#syncSurveysStatus")?.innerText || ""), null, { timeout: 8000 });
    assert.equal((await clinic1Patients()).filter((s) => s.patient.lastName === "Рахимов").length, 1);
  });
  await step("offline duplicate of another nurse's patient: sync says why it is stuck and stops resending it", async () => {
    await openSurvey();
    await fillSurvey({ ...nurseFields.high, nurseName: "Другая Медсестра" }); // Рахимов is already on the server
    await phone.setOffline(true);
    await nurse.click('#surveyForm button[type="submit"]');
    await nurse.waitForFunction(() => /сохран|офлайн|очеред|синхрониз/i.test(document.querySelector("#surveyResult")?.innerText || ""), null, { timeout: 5000 });
    await phone.setOffline(false);
    await nurse.waitForFunction(() => /Уже есть в базе: 1/.test(document.querySelector("#surveyResult")?.innerText || ""), null, { timeout: 8000 });
    assert.equal(await nurse.locator("#offlineSurveysDrawer .mark-synced-btn").count(), 1, "the list with «Уже в базе» must open by itself");
    let posted = 0;
    nurse.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/api/nurse-surveys")) posted += 1; });
    await nurse.click("#syncSurveysButton");
    await nurse.waitForTimeout(500);
    assert.equal(posted, 0, "a known duplicate must not be resent by the bulk sync");
    await nurse.locator("#offlineSurveysDrawer .mark-synced-btn").click();
    assert.match(await nurse.locator("#syncSurveysStatus").innerText(), /Все анкеты отправлены/);
    assert.equal((await clinic1Patients()).filter((s) => s.patient.lastName === "Рахимов").length, 1);
  });
  await step("language is asked once per phone; the on-page switch changes it to Tajik", async () => {
    await nurse.goto(`${base}/app-3-patient-survey`);
    await nurse.waitForSelector("#surveyForm");
    assert.equal(await nurse.locator("[data-survey-lang-choice]").count(), 0, "the language was chosen before: no prompt on reload");
    await nurse.selectOption("#surveyLanguage", "tg");
    await nurse.waitForFunction(() => !/Опросник медсестры/.test(document.querySelector("#surveyForm h1")?.innerText || "Опросник медсестры"));
    await nurse.goto(`${base}/app-3-patient-survey`);
    await nurse.waitForSelector("#surveyForm");
    assert.equal(await nurse.locator("#surveyLanguage").inputValue(), "tg", "the choice is remembered");
  });
  await step("service worker is active with the current cache", async () => {
    await nurse.goto(`${base}/app-3-patient-survey`);
    const caches = await nurse.evaluate(async () => { await navigator.serviceWorker.ready; return await window.caches.keys(); });
    const expectedCache = (await readFile("public/sw.js", "utf8")).match(/CACHE_NAME = "([^"]+)"/)[1];
    assert.ok(caches.includes(expectedCache), `expected ${expectedCache}, caches: ${caches}`);
  });

  // ---------- Doctor ----------
  console.log("Doctor workspace (desktop)");
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const doctor = await desktop.newPage();
  watch(doctor, "doctor");
  let dialogMessage = "";
  doctor.on("dialog", async (d) => { dialogMessage = d.message(); await d.dismiss(); });
  const doctorLogin = async (key) => {
    await doctor.goto(`${base}/app-2-doctor`);
    await doctor.locator("[data-doctor-lang-choice=ru]").click({ timeout: 3000 }).catch(() => {});
    await doctor.fill('#doctorLogin [name="login"]', "dr1");
    await doctor.fill('#doctorLogin [name="accessKey"]', key);
    await doctor.click("#doctorLogin button");
  };
  await step("wrong key is rejected", async () => {
    await doctorLogin("wrong-key-123");
    await doctor.waitForTimeout(800);
    assert.ok(dialogMessage, "an error must be shown");
    assert.equal(await doctor.locator("#doctorLogin").count(), 1);
  });
  await step("doctor logs in and sees only own-clinic patients", async () => {
    await doctorLogin(doctorPassword);
    await doctor.waitForSelector("text=Картотека больных");
    // The language prompt is shown on every page load and covers the workspace until a choice is made.
    await doctor.locator("[data-doctor-lang-choice=ru]").click({ timeout: 3000 }).catch(() => {});
    const body = await doctor.locator("body").innerText();
    assert.match(body, /Рахимов/);
    assert.match(body, /Саидова/);
    assert.match(body, /Офлайнов/);
    assert.doesNotMatch(body, /Чужой/, "patients of another clinic must not be visible");
  });
  await step("high-risk patient is marked 'К врачу', low-risk is not", async () => {
    const rows = await doctor.locator(".patient-card").filter({ hasText: "Рахимов" }).first().innerText();
    assert.match(rows, /К врачу/);
    const low = await doctor.locator(".patient-card").filter({ hasText: "Саидова" }).first().innerText();
    assert.doesNotMatch(low, /К врачу/);
  });
  await step("doctor opens a patient and saves a visit", async () => {
    await doctor.locator(".patient-card").filter({ hasText: "Рахимов" }).first().getByText("Открыть").click();
    await doctor.waitForSelector("#visitForm");
    await doctor.fill('#visitForm [name="weight"]', "93");
    await doctor.fill('#visitForm [name="height"]', "170");
    await doctor.fill('#visitForm [name="glucose"]', "6,4");
    await doctor.fill('#visitForm [name="systolic"]', "145");
    await doctor.fill('#visitForm [name="diastolic"]', "92");
    await doctor.fill('#visitForm [name="followUpDays"]', "14");
    await doctor.fill('#visitForm [name="diagnosis"]', "Предиабет, АГ 1 ст.");
    await doctor.click('#visitForm button:not([type="button"])');
    await doctor.waitForFunction(() => /Осмотр сохранён/.test(document.querySelector("#doctorVisitSavedNotice")?.innerText || ""), null, { timeout: 5000 });
  });
  await step("examined patient is marked 'Осмотрен' in the card and in the list", async () => {
    const notice = await doctor.locator(".examined-notice").innerText();
    assert.match(notice, /уже осмотрен/i);
    assert.match(notice, /Предиабет/);
    await doctor.selectOption("#doctorPatientFilter", "examined");
    const examined = await doctor.locator("#patientList .patient-card").allInnerTexts();
    assert.equal(examined.length, 1, "only the examined patient");
    assert.match(examined[0], /Рахимов/);
    assert.match(examined[0], /Осмотрен/);
    if (process.env.E2E_SHOT) {
      await doctor.locator(".examined-notice").screenshot({ path: `${process.env.E2E_SHOT}-notice.png` });
      await doctor.locator("#patientList .patient-card").first().screenshot({ path: `${process.env.E2E_SHOT}-card.png` });
    }
    await doctor.selectOption("#doctorPatientFilter", "waiting");
    const waiting = (await doctor.locator("#patientList .patient-card").allInnerTexts()).join("\n");
    assert.doesNotMatch(waiting, /Рахимов/, "an examined patient no longer waits");
    await doctor.selectOption("#doctorPatientFilter", "all");
  });
  await step("doctor sees clinic statistics: hero numbers, 'waiting' shortcut, statistics tab", async () => {
    assert.equal(await doctor.locator(".doctor-hero-metrics").isVisible(), false, "the big numbers step aside while a patient file is open");
    await doctor.locator(".patient-file-bar").getByText("Список").click();
    await doctor.locator(".doctor-hero").scrollIntoViewIfNeeded();
    const hero = await doctor.locator(".doctor-hero-metrics").innerText();
    assert.match(hero, /Направлены к врачу/);
    assert.match(hero, /Осмотрены врачами\s*$|Осмотрены врачами/);
    if (process.env.E2E_SHOT) await doctor.locator(".doctor-hero").screenshot({ path: `${process.env.E2E_SHOT}-hero.png` });
    await doctor.click('[data-action="doctor-show-waiting"]');
    assert.equal(await doctor.locator("#doctorPatientFilter").inputValue(), "waiting");
    const waiting = (await doctor.locator("#patientList .patient-card").allInnerTexts()).join("\n");
    assert.doesNotMatch(waiting, /Рахимов/, "examined patient is not waiting");
    await doctor.click('[data-action="doctor-tab"][data-tab="stats"]');
    const stats = await doctor.locator(".doctor-stats-panel").innerText();
    assert.match(stats, /статистика поликлиники/);
    assert.match(stats, /Осмотры по врачам поликлиники[\s\S]*Тестовый Врач\s+1/);
    if (process.env.E2E_SHOT) await doctor.locator(".doctor-stats-panel").screenshot({ path: `${process.env.E2E_SHOT}-stats.png` });
    await doctor.click('[data-action="doctor-tab"][data-tab="patients"]');
    await doctor.selectOption("#doctorPatientFilter", "all");
  });
  await step("exam saved while the server fails waits on the phone and is sent automatically", async () => {
    await doctor.selectOption("#doctorPatientFilter", "all");
    await doctor.locator(".patient-card").filter({ hasText: "Рахимов" }).first().getByText("Открыть").click();
    await doctor.waitForSelector("#visitForm");
    await doctor.route("**/api/doctor/visits", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "База данных временно недоступна" }) }));
    await doctor.fill('#visitForm [name="weight"]', "92");
    await doctor.fill('#visitForm [name="height"]', "170");
    await doctor.fill('#visitForm [name="systolic"]', "138");
    await doctor.fill('#visitForm [name="diastolic"]', "88");
    await doctor.fill('#visitForm [name="diagnosis"]', "АГ 1 ст., контроль");
    await doctor.click('#visitForm button:not([type="button"])');
    await doctor.waitForFunction(() => /сохранена на этом устройстве|дар ҳамин дастгоҳ/.test(document.querySelector("#visitResult")?.innerText || ""), null, { timeout: 5000 });
    await doctor.unroute("**/api/doctor/visits");
    // Coming back to the app (focus / visibility) sends the queue without any button.
    await doctor.evaluate(() => window.dispatchEvent(new Event("focus")));
    const login = await api("/api/login/doctor", { body: { login: "dr1", accessKey: doctorPassword } });
    let count = 0;
    for (let i = 0; i < 40 && count < 2; i += 1) {
      count = (await api("/api/doctor/workspace", { method: "GET", cookie: login.cookie })).data.visits.length;
      if (count < 2) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(count, 2, "the queued exam reached the server");
    assert.equal(await doctor.evaluate(() => JSON.parse(localStorage.getItem("medical-offline-doctor-actions") || "[]").length).catch(() => 0), 0);
  });
  await step("patient file on a phone: the file alone, key numbers on top, '← Список' brings the list back", async () => {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
    await phone.addCookies((await doctor.context().cookies()).filter((c) => c.name === "sid"));
    const p = await phone.newPage();
    watch(p, "doctor-phone");
    await p.goto(`${base}/app-2-doctor`);
    await p.locator("[data-doctor-lang-choice=ru]").click({ timeout: 3000 }).catch(() => {});
    await p.waitForSelector(".patient-card");
    await p.locator(".patient-card").filter({ hasText: "Саидова" }).first().getByText("Открыть").click();
    await p.waitForSelector("#visitForm");
    assert.equal(await p.locator(".patient-sidebar").isVisible(), false, "the list is hidden while a patient is open");
    assert.match(await p.locator(".patient-file-bar").innerText(), /Саидова/);
    assert.match(await p.locator(".doctor-key-facts").innerText(), /Давление[\s\S]*115\/75/);
    const formTop = await p.evaluate(() => document.querySelector("#visitForm").getBoundingClientRect().top + window.scrollY);
    assert.ok(formTop < 2000, `the exam form is near the top, at ${formTop}px`);
    const order = await p.evaluate(() => {
      const form = document.querySelector("#visitForm");
      const tasks = document.querySelector("[data-doctor-task-form]");
      return form.compareDocumentPosition(tasks) & Node.DOCUMENT_POSITION_FOLLOWING;
    });
    assert.ok(order, "tasks come after the exam form, not before it");
    await p.locator(".patient-file-bar").getByText("Список").click();
    await p.waitForSelector(".patient-sidebar", { state: "visible" });
    assert.equal(await p.locator("#visitForm").count(), 0);
    await phone.close();
  });
  await step("visit is stored and PDF report downloads", async () => {
    const login = await api("/api/login/doctor", { body: { login: "dr1", accessKey: doctorPassword } });
    const ws = (await api("/api/doctor/workspace", { method: "GET", cookie: login.cookie })).data;
    assert.equal(ws.visits.length, 2);
    const patientId = ws.visits[0].surveyId;
    const pdf = await fetch(`${base}/api/doctor/patients/${patientId}/report.pdf`, { headers: { Cookie: login.cookie } });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get("content-type"), "application/pdf");
  });
  await step("doctor cannot open another clinic's patient by id (IDOR)", async () => {
    const login = await api("/api/login/doctor", { body: { login: "dr1", accessKey: doctorPassword } });
    const pdf = await fetch(`${base}/api/doctor/patients/${clinic2Patient.data.survey.id}/report.pdf`, { headers: { Cookie: login.cookie } });
    assert.ok([403, 404].includes(pdf.status), `status ${pdf.status}`);
  });

  // ---------- Admin ----------
  console.log("Admin panel (desktop)");
  const adminPage = await desktop.newPage();
  watch(adminPage, "admin");
  adminPage.on("dialog", (d) => d.dismiss());
  await step("admin logs in through the form", async () => {
    await adminPage.goto(`${base}/app-1-admin-panel`);
    await adminPage.fill('#adminLogin [name="username"]', "admin");
    await adminPage.fill('#adminLogin [name="password"]', adminPassword);
    await adminPage.click("#adminLogin button");
    await adminPage.waitForSelector("nav button, .nav button", { timeout: 6000 });
  });
  await step("admin nav: everyday tabs visible, the rest in the 'Ещё' menu, no duplicate tab", async () => {
    const visible = await adminPage.locator('.nav > button[data-action="admin-tab"]').allInnerTexts();
    assert.deepEqual(visible, ["Статистика", "Контроль диабета", "Пациенты", "Поиск медсестры", "Врачи", "Журнал"]);
    assert.equal(await adminPage.locator('[data-tab="control"]').count(), 0, "duplicate 'control' tab must be gone");
  });
  await step("admin sees every tab render without broken values", async () => {
    const tabs = await adminPage.locator('[data-action="admin-tab"]').evaluateAll((els) => els.map((el) => el.dataset.tab));
    assert.ok(tabs.length >= 10, `tabs: ${tabs}`);
    let sawQrTab = false;
    for (const tab of tabs) {
      if (await adminPage.locator(`.nav-more [data-tab="${tab}"]`).count()) await adminPage.click(".nav-more > summary");
      await adminPage.click(`[data-action="admin-tab"][data-tab="${tab}"]`);
      await adminPage.waitForTimeout(400);
      const text = await adminPage.locator("main").innerText();
      assert.ok(text.length > 40, `tab "${tab}" rendered empty`);
      assert.doesNotMatch(text, /undefined|NaN|\[object Object\]/, `tab "${tab}" shows broken values`);
      if (/Отдельные ссылки приложений/.test(text)) sawQrTab = true;
    }
    assert.ok(sawQrTab, "the links/QR tab must render");
    assert.equal(await adminPage.locator(".nav-more > summary").innerText(), "Ссылки и QR", "the menu shows the active section");
  });
  await step("admin tools (import, backup, Telegram) are collapsed and open on click", async () => {
    await adminPage.click('[data-action="admin-tab"][data-tab="center"]');
    assert.equal(await adminPage.locator("details.admin-tools").evaluate((el) => el.open), false);
    await adminPage.click("details.admin-tools > summary");
    assert.ok(await adminPage.locator("#patientImportFile").isVisible());
  });
  await step("CSV import: quoted cells, Excel dates, row errors listed instead of silent defaults", async () => {
    const csv = "﻿Фамилия;Имя;Дата рождения;Пол;Телефон;Адрес;Поликлиника;Медсестра;Рост, см;Вес, кг;Талия, см;Физическая активность;Овощи/фрукты;Препараты от давления;Высокий сахар;Диабет у родственников;Курение;САД;ДАД\r\n"
      + "Импортов;Сино;05.11.1964;м;+992900777888;\"Душанбе; ул. Рудаки, 1\";Поликлиника №1;Сестрина Мария;170;86;98;нет;да;нет;нет;1 линия;нет;140;90\r\n"
      + "Пустов;Тест;01.01.1970;;+992900777999;Душанбе;Поликлиника №1;Сестрина Мария;170;80;90;нет;да;нет;нет;нет;;120;80\r\n";
    await adminPage.setInputFiles("#patientImportFile", { name: "import.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
    await adminPage.click('[data-action="import-patients"]');
    await adminPage.waitForSelector("#importResult", { timeout: 6000 });
    const text = await adminPage.locator("#importResult").innerText();
    assert.match(text, /Импортировано: 1\. Дублей пропущено: 0\. С ошибками: 1\./);
    assert.match(text, /Строка 3:.*Пол: не указан.*Курение: не указано/s);
    assert.ok(await adminPage.locator('a[download="shablon-importa-pacientov.csv"]').count(), "a template can be downloaded");
  });
  await step("admin on a phone: tabs at the top under the title, stay visible, menu opens below", async () => {
    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
    await mobile.addCookies((await desktop.cookies()).filter((c) => c.name === "sid"));
    const m = await mobile.newPage();
    watch(m, "admin-mobile");
    await m.goto(`${base}/app-1-admin-panel`);
    await m.waitForSelector(".nav-more > summary");
    const [scrollWidth, clientWidth] = await m.evaluate(() => [document.querySelector(".nav").scrollWidth, document.querySelector(".nav").clientWidth]);
    assert.ok(scrollWidth <= clientWidth, "tab bar must not scroll sideways");
    const brand = await m.locator(".topbar .brand").boundingBox();
    const navBox = await m.locator(".nav").boundingBox();
    assert.ok(navBox.y >= brand.y + brand.height - 1, "tab bar must not cover the title");
    assert.ok(navBox.y < 200, `tab bar must be at the top (head nurses find the bottom bar hard to reach), y=${navBox.y}`);
    await m.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await m.waitForTimeout(200);
    const navAfterScroll = await m.locator(".nav").boundingBox();
    assert.ok(navAfterScroll.y >= 0 && navAfterScroll.y < 200, `tabs stay at the top while scrolling, y=${navAfterScroll.y}`);
    await m.click(".nav-more > summary");
    const menu = await m.locator(".nav-more__menu").boundingBox();
    assert.ok(menu.y > navAfterScroll.y && menu.x >= 0 && menu.x + menu.width <= 390, "'Ещё' opens below the tabs, fully on screen");
    await m.click('.nav-more__menu [data-tab="doctors"], .nav-more__menu [data-tab="qr"]');
    // "Поиск медсестры" on the phone: find, open the history, open a patient's card.
    await m.click('[data-action="admin-tab"][data-tab="nurseSearch"]');
    await m.fill("#nurseSearchInput", "сестрина");
    await m.click('#nurseSearchForm button[type="submit"]');
    await m.waitForSelector(".nurse-search-card");
    const card = await m.locator(".nurse-search-card").first().innerText();
    assert.match(card, /Сестрина Мария/);
    await m.locator(".nurse-search-card").first().getByText("История").click();
    await m.waitForSelector("#nurseHistory");
    const historyText = await m.locator("#nurseHistory").innerText();
    assert.match(historyText, /Рахимов/);
    assert.match(historyText, /К врачу/);
    const [sw, cw] = await m.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(sw <= cw + 1, "the history fits the phone screen");
    if (process.env.E2E_SHOT) {
      await m.locator(".nurse-search-card").first().screenshot({ path: `${process.env.E2E_SHOT}-nurse-card.png` });
      await m.locator("#nurseHistory").screenshot({ path: `${process.env.E2E_SHOT}-nurse-history.png` });
    }
    await m.locator("#nurseHistory").getByText("Карточка").first().click();
    await m.waitForFunction(() => /Рахимов|Саидова|Офлайнов/.test(document.querySelector(".audit-modal, .modal, [role=dialog]")?.innerText || document.body.innerText));
    await mobile.close();
  });

  // ---------- Public pages ----------
  console.log("Public pages");
  const publicContext = await browser.newContext({ viewport: { width: 1280, height: 900 } }); // no admin cookie
  const pub = await publicContext.newPage();
  watch(pub, "public");
  for (const [path, expected] of [["/app-4-doctor-knowledge", /Проверка знаний врачей/], ["/app-5-nurse-knowledge", /Тесты медсестер/], ["/app-7-operations-monitor", /Экран наблюдения/], ["/app-8-diabetes-risk", /риск сахарного диабета/], ["/app-6-investor-dashboard", /Вход администратора/]]) {
    await step(`${path} loads`, async () => {
      await pub.goto(base + path, { waitUntil: "networkidle" });
      assert.match(await pub.locator("body").innerText(), expected);
    });
  }
  await step("monitor dashboard shows saved surveys without patient names", async () => {
    await pub.goto(`${base}/app-7-operations-monitor`, { waitUntil: "networkidle" });
    await pub.waitForTimeout(500);
    const body = await pub.locator("body").innerText();
    assert.doesNotMatch(body, /Рахимов|Саидова|Офлайнов|Чужой/, "monitor must not leak patient surnames");
  });
  await step("monitor link for one ГЦЗ (?gcz=2) opens on that clinic", async () => {
    const asked = [];
    const onRequest = (r) => { if (r.url().includes("/api/monitor/dashboard")) asked.push(decodeURIComponent(r.url())); };
    pub.on("request", onRequest);
    await pub.goto(`${base}/app-7-operations-monitor?gcz=2`, { waitUntil: "networkidle" });
    pub.off("request", onRequest);
    assert.equal(await pub.inputValue("#monitorClinic"), "Поликлиника №2");
    assert.ok(asked.some((url) => /clinic=Поликлиника\+№2/.test(url)), asked.join(" "));
  });
  await step("presentation slides navigate (CSP-safe script)", async () => {
    await pub.goto(`${base}/presentation.html`);
    assert.equal((await pub.locator("#currentSlideNum").innerText()).trim(), "1");
    await pub.click("#btnNext");
    assert.equal((await pub.locator("#currentSlideNum").innerText()).trim(), "2");
    await pub.keyboard.press("ArrowLeft");
    assert.equal((await pub.locator("#currentSlideNum").innerText()).trim(), "1");
  });
} finally {
  await browser.close();
  server.kill();
  await rm(dataDir, { recursive: true, force: true });
}

const failed = results.filter(([ok]) => !ok);
const uniqueProblems = [...new Set(pageProblems)];
if (uniqueProblems.length) console.log(`\nBrowser console/page errors:\n${uniqueProblems.map((p) => `  - ${p}`).join("\n")}`);
console.log(`\n${results.length - failed.length}/${results.length} browser checks passed${uniqueProblems.length ? `, ${uniqueProblems.length} console problem(s)` : ""}.`);
process.exit(failed.length || uniqueProblems.length ? 1 : 0);
