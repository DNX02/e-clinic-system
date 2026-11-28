// Signs of made-up data per nurse: an honest nurse is not flagged, a nurse copying values is; no patient data out.
// Run: node scripts/test-nurse-quality.mjs
import assert from "node:assert/strict";
import { buildNurseQuality } from "../nurse-quality.js";

const start = Date.parse("2026-11-27T04:00:00Z");
const surveys = [];
const rnd = (i, a, b) => a + ((i * 7919) % (b - a + 1));
for (let i = 0; i < 40; i += 1) { // honest: varied values, 6–15 minutes apart
  surveys.push({ id: `h${i}`, nurse: { fullName: "Честная Мадина" }, createdAt: new Date(start + i * rnd(i, 360, 900) * 1000).toISOString(),
    patient: { clinic: "Поликлиника №4", lastName: `Пациентов${i}`, firstName: "Али", birthDate: `19${50 + (i % 40)}-0${1 + (i % 9)}-1${i % 9}`, phone: `+99290${rnd(i, 1000000, 9999999)}` },
    measurements: { systolic: rnd(i, 105, 175), diastolic: rnd(i * 3, 65, 105), height: rnd(i, 150, 185), weight: rnd(i * 5, 55, 110), waist: rnd(i * 2, 70, 120) },
    answers: { activity: i % 2 ? "yes" : "no", vegetables: i % 3 ? "yes" : "no", bpMeds: i % 4 ? "no" : "yes", highGlucose: i % 5 ? "no" : "yes", familyDiabetes: ["none", "first", "second"][i % 3], smoker: i % 6 ? "no" : "yes" },
    needsDoctor: i % 6 === 0 });
}
for (let i = 0; i < 40; i += 1) { // copying: same BP, same body, same answers, 40 s apart, fake phones
  surveys.push({ id: `f${i}`, nurse: { fullName: "Быстрова Зарина" }, createdAt: new Date(start + 3600000 + i * 40000).toISOString(),
    patient: { clinic: "Поликлиника №4", lastName: `Фиктивов${i}`, firstName: "Али", birthDate: "1970-01-01", phone: i % 2 ? "+992999999999" : "+992901234567" },
    measurements: { systolic: 120, diastolic: 80, height: 165, weight: 70, waist: 90 },
    answers: { activity: "yes", vegetables: "yes", bpMeds: "no", highGlucose: "no", familyDiabetes: "none", smoker: "no" }, needsDoctor: false });
}
const report = buildNurseQuality({ nurseSurveys: surveys }, { last: 2000, clinicKey: (v) => String(v).match(/\d+/)?.[0] });
const byName = Object.fromEntries(report.nurses.map((nurse) => [nurse.name, nurse]));
assert.deepEqual(byName["Честная Мадина"].flags, [], "an honest nurse is not flagged");
const faker = byName["Быстрова Зарина"];
const text = faker.flags.join(" | ");
for (const sign of [/давление 120\/80/, /одинаковые рост/, /выдуманные/, /датой рождения/, /90 секунд/, /одними и теми же телефонами/]) assert.match(text, sign);
assert.equal(report.nurses[0].name, "Быстрова Зарина", "the most suspicious first");
assert.equal(report.period.surveys, 80);
assert.doesNotMatch(JSON.stringify(report), /Пациентов|Фиктивов|999999999|1234567|1970-01-01/, "no patient data in the report");
console.log("Nurse quality test passed.");
