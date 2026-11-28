// Signs of made-up screening data, per nurse, over the most recent surveys (GET /api/reports/nurse-quality).
// Only counts and shares leave this module: no patient names, phones, birth dates or ids.
// A sign is a reason to look at the surveys, not proof: a busy nurse can measure many 120/80 in a row.
import { dushanbeDate, nurseNameKey } from "./nurse-report.js";

const clinicOf = (survey) => survey.patient?.clinic || survey.clinic || "";
const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const digits = (phone) => String(phone || "").replace(/\D/g, "");
const ANSWER_KEYS = ["activity", "vegetables", "bpMeds", "highGlucose", "familyDiabetes", "smoker"];

function placeholderPhone(phone) {
  const d = digits(phone).replace(/^992/, "");
  if (d.length < 9) return true;
  if (/^(\d)\1+$/.test(d)) return true;                                  // 999999999
  if (/(0123456|1234567|2345678|3456789|9876543|8765432)/.test(d)) return true;
  if (/(\d)\1{5,}/.test(d)) return true;                                 // 900000000
  return false;
}

function topShare(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  let best = ["", 0];
  for (const entry of counts) if (entry[1] > best[1]) best = entry;
  return { value: best[0], count: best[1] };
}

function metricsFor(list) {
  const n = list.length;
  const m = (survey) => survey.measurements || {};
  const bps = list.map((s) => `${m(s).systolic}/${m(s).diastolic}`);
  const bodies = list.map((s) => `${m(s).height}|${m(s).weight || "r"}|${m(s).waist || m(s).rabitoWaist}`);
  const answers = list.map((s) => ANSWER_KEYS.map((key) => s.answers?.[key] ?? "").join(","));
  const births = list.map((s) => s.patient?.birthDate || "");
  const bodyCounts = new Map();
  for (const key of bodies) bodyCounts.set(key, (bodyCounts.get(key) || 0) + 1);
  const people = new Map(); // phone -> distinct patients
  for (const s of list) {
    const phone = digits(s.patient?.phone).replace(/^992/, "");
    if (!phone) continue;
    const who = `${String(s.patient?.lastName || "").toLowerCase()}|${String(s.patient?.firstName || "").toLowerCase()}|${s.patient?.birthDate || ""}`;
    if (!people.has(phone)) people.set(phone, new Set());
    people.get(phone).add(who);
  }
  const times = list.map((s) => Date.parse(s.createdAt)).filter(Number.isFinite).sort((a, b) => a - b);
  let fast = 0;
  let batch = 0;
  for (let i = 1; i < times.length; i += 1) {
    const gap = (times[i] - times[i - 1]) / 1000;
    if (gap < 10) batch += 1;           // sent together from the phone's queue
    else if (gap < 90) fast += 1;       // a real survey with measurements takes several minutes
  }
  const systolic = list.map((s) => Number(m(s).systolic) || 0).filter(Boolean);
  const mean = systolic.reduce((a, b) => a + b, 0) / (systolic.length || 1);
  const sd = Math.sqrt(systolic.reduce((a, b) => a + (b - mean) ** 2, 0) / (systolic.length || 1));
  const topBp = topShare(bps);
  const topAnswers = topShare(answers);
  const topBirth = topShare(births.filter(Boolean));
  return {
    surveys: n,
    referredPct: pct(list.filter((s) => s.needsDoctor).length, n),
    topBp: topBp.value, topBpPct: pct(topBp.count, n),
    bpEndsIn0Pct: pct(list.filter((s) => Number(m(s).systolic) % 10 === 0 && Number(m(s).diastolic) % 10 === 0).length, n),
    systolicSd: Math.round(sd * 10) / 10,
    sameBodyPct: pct(bodies.filter((key) => bodyCounts.get(key) > 1).length, n),
    sameAnswersPct: pct(topAnswers.count, n),
    noScalesPct: pct(list.filter((s) => !(Number(m(s).weight) > 0)).length, n),
    patientsSharingAPhone: [...people.values()].filter((set) => set.size > 1).reduce((sum, set) => sum + set.size, 0),
    placeholderPhones: list.filter((s) => placeholderPhone(s.patient?.phone)).length,
    sameBirthDateMax: topBirth.count,
    jan1BirthPct: pct(births.filter((b) => /-01-01$/.test(b)).length, n),
    fastGaps: fast,
    batchGaps: batch,
    activeDays: new Set(list.map((s) => dushanbeDate(s.createdAt))).size
  };
}

function flagsFor(x, base) {
  const flags = [];
  if (x.surveys < 15) return flags;
  if (x.topBpPct >= 30) flags.push(`одно и то же давление ${x.topBp} в ${x.topBpPct}% анкет`);
  if (x.systolicSd > 0 && x.systolicSd < 5) flags.push(`верхнее давление почти не меняется (разброс ${x.systolicSd})`);
  if (x.bpEndsIn0Pct >= 90 && base.bpEndsIn0Pct < 70) flags.push(`${x.bpEndsIn0Pct}% давлений «круглые» (на 0), в среднем ${base.bpEndsIn0Pct}%`);
  if (x.sameBodyPct >= 25) flags.push(`одинаковые рост/вес/талия у ${x.sameBodyPct}% пациентов`);
  if (x.sameAnswersPct >= 70 && x.sameAnswersPct > base.sameAnswersPct + 25) flags.push(`одинаковые ответы на вопросы в ${x.sameAnswersPct}% анкет (в среднем ${base.sameAnswersPct}%)`);
  if (x.patientsSharingAPhone >= 6) flags.push(`${x.patientsSharingAPhone} разных пациентов записаны с одними и теми же телефонами`);
  if (x.placeholderPhones >= 3) flags.push(`${x.placeholderPhones} телефонов похожи на выдуманные (одна цифра подряд, цифры по порядку, слишком короткие)`);
  if (x.sameBirthDateMax >= 4) flags.push(`${x.sameBirthDateMax} пациентов с одной и той же датой рождения`);
  if (x.jan1BirthPct >= 20 && x.jan1BirthPct > base.jan1BirthPct * 3) flags.push(`${x.jan1BirthPct}% дат рождения — 1 января`);
  if (x.fastGaps >= 10 && x.fastGaps / x.surveys >= 0.3) flags.push(`${x.fastGaps} анкет отправлены через 10–90 секунд после предыдущей`);
  if (x.surveys >= 30 && base.referredPct >= 8 && x.referredPct < base.referredPct / 4) flags.push(`к врачу направлено ${x.referredPct}% (в среднем ${base.referredPct}%)`);
  if (x.noScalesPct >= 95 && base.noScalesPct < 50) flags.push(`почти никого не взвешивала (${x.noScalesPct}% по Rabito)`);
  return flags;
}

export function buildNurseQuality(db, { last = 2000, isExcludedClinic = () => false, clinicKey = (v) => v } = {}) {
  const surveys = (db.nurseSurveys || [])
    .filter((s) => !s.archivedAt && !isExcludedClinic(clinicOf(s)) && s.nurse?.fullName)
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .slice(0, Math.max(100, Math.min(20000, Number(last) || 2000)));
  const base = metricsFor(surveys);
  const groups = new Map();
  for (const s of surveys) {
    const key = `${clinicKey(clinicOf(s))}|${nurseNameKey(s.nurse.fullName)}`;
    if (!groups.has(key)) groups.set(key, { names: new Map(), clinic: clinicOf(s), list: [] });
    const group = groups.get(key);
    group.names.set(s.nurse.fullName.trim(), (group.names.get(s.nurse.fullName.trim()) || 0) + 1);
    group.list.push(s);
  }
  const nurses = [...groups.values()].map((group) => {
    const metrics = metricsFor(group.list);
    const flags = flagsFor(metrics, base);
    return { name: [...group.names.entries()].sort((a, b) => b[1] - a[1])[0][0], clinic: group.clinic, flags, ...metrics };
  }).sort((a, b) => b.flags.length - a.flags.length || b.surveys - a.surveys);
  const days = surveys.map((s) => dushanbeDate(s.createdAt)).filter(Boolean).sort();
  return {
    generatedAt: new Date().toISOString(),
    period: { from: days[0] || "", to: days.at(-1) || "", surveys: surveys.length },
    baseline: base,
    flagged: nurses.filter((nurse) => nurse.flags.length).length,
    nurses
  };
}
