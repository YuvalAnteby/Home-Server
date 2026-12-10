// Pure salary math: no DOM, no I/O. The browser, the tests and server.js (DEFAULT_SETTINGS) import it.
// Yearly update: change TAX only, plus the expected numbers in test/calc.test.js.

export const TAX = {
  brackets: [ // [upTo (inclusive, monthly ₪), rate]; last includes 3% surtax
    [7010, 0.10], [10060, 0.14], [19000, 0.20], [25100, 0.31],
    [46690, 0.35], [60130, 0.47], [Infinity, 0.50],
  ],
  creditPointValue: 242,
  pensionCreditRate: 0.35,
  pensionCreditMaxPct: 0.07,
  pensionCreditIncomeCap: 9700,
  blThreshold: 7703, blCeiling: 51910,
  blLow: 0.0104, blHigh: 0.07,
  healthLow: 0.0323, healthHigh: 0.0517,
};

export const DEFAULT_SETTINGS = {
  payType: 'hourly',        // 'hourly' | 'monthly'
  hourlyWage: 40,
  monthlySalary: 10000,
  monthlyDivisor: 182,
  creditPoints: 2.25,
  pensionPct: 6,
  hishtalmutEnabled: false,
  hishtalmutPct: 2.5,
  dayHours: 8.6,
  nightDayHours: 7,
  shabbatStartHour: 16,     // Friday, local wall-clock hour 0..23
  shabbatEndHour: 20,       // Saturday, local wall-clock hour 0..23
  travelMode: 'monthly',    // 'monthly' | 'daily'
  travelMonthly: 0,
  travelPerDay: 0,          // per work shift, when travelMode is 'daily'
  additionsPerDay: 0,       // per work shift, overridable on the shift
  deductionsPerDay: 0,      // per work shift, overridable on the shift
  breakMinutes: 0,          // default break for a new shift
  reserveDayPay: 344,       // ₪ per reserve-duty (מילואים) day
};

export const BUCKETS = ['regular', 'ot125', 'ot150', 'shabbat150', 'shabbat175', 'shabbat200'];
export const HOURLY_PCT        = { regular: 100, ot125: 125, ot150: 150, shabbat150: 150, shabbat175: 175, shabbat200: 200 };
export const MONTHLY_EXTRA_PCT = { regular: 0,   ot125: 125, ot150: 150, shabbat150: 50,  shabbat175: 175, shabbat200: 200 };
// Monthly pay: regular hours are covered by the salary; a Shabbat regular hour pays only the +50% premium.
// Overtime hours are outside the salary, so they pay the full percentage.

const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

export function round2(x) {
  return Math.round(Number((x * 100).toPrecision(15))) / 100;
}

export function hourlyRate(settings) {
  return settings.payType === 'monthly' ? settings.monthlySalary / settings.monthlyDivisor : settings.hourlyWage;
}

export function splitShift(shift, settings) {
  const [y, mo, d] = shift.date.split('-').map(Number);
  const st = toMin(shift.start);
  let en = toMin(shift.end);
  if (en <= st) en += 1440;
  const totalMinutes = en - st;
  const wd0 = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();

  // shortcut: wall-clock minutes, a shift across a DST change is off by 1h; upgrade if payslips disagree
  let nightCount = 0;
  for (let t = st; t < en; t++) if (t % 1440 >= 1320 || t % 1440 < 360) nightCount++;
  const night = nightCount >= 120;
  const T = Math.round((night ? settings.nightDayHours : settings.dayHours) * 60);

  // shortcut: overtime per shift, not per calendar day and no weekly 42h rule; upgrade if a payslip disagrees
  // shortcut: break taken from the start of the shift; upgrade when breaks are logged separately
  const buckets = Object.fromEntries(BUCKETS.map((b) => [b, 0]));
  let k = 0;
  for (let t = st + (shift.breakMinutes ?? 0); t < en; t++) {
    const w = (wd0 + Math.floor(t / 1440)) % 7;
    const md = t % 1440;
    // shortcut: holidays are a manual per-shift flag, no Jewish-holiday calendar; upgrade to auto-detect
    const shab = shift.holiday || (w === 5 && md >= settings.shabbatStartHour * 60) || (w === 6 && md < settings.shabbatEndHour * 60);
    const tier = k < T ? 0 : k < T + 120 ? 1 : 2;
    buckets[shab ? ['shabbat150', 'shabbat175', 'shabbat200'][tier] : ['regular', 'ot125', 'ot150'][tier]]++;
    k++;
  }
  return { totalMinutes, paidMinutes: k, night, buckets };
}

export function shiftPay(shift, settings) {
  const pct = settings.payType === 'monthly' ? MONTHLY_EXTRA_PCT : HOURLY_PCT;
  const rate = hourlyRate(settings);
  const { buckets } = splitShift(shift, settings);
  return round2(BUCKETS.reduce((sum, b) => sum + buckets[b] * rate * pct[b] / 6000, 0));
}

export function incomeTaxBeforeCredits(taxable) {
  // shortcut: monthly withholding only, no annual reconciliation, section 47 or locality benefits; upgrade for a yearly return
  let tax = 0, prev = 0;
  for (const [upTo, rate] of TAX.brackets) {
    if (taxable > prev) tax += (Math.min(taxable, upTo) - prev) * rate;
    prev = upTo;
  }
  return round2(tax);
}

export function grossToNet({ gross, pensionBase, settings, deductions = 0 }) {
  const taxBeforeCredits = incomeTaxBeforeCredits(gross);
  const creditPointsValue = round2(settings.creditPoints * TAX.creditPointValue);
  const pension = round2(pensionBase * settings.pensionPct / 100);
  // shortcut: pension credit simplified to 35% x min(deposit, 7% x min(base, 9700)); upgrade to the full section 45A rules
  const pensionCredit = round2(TAX.pensionCreditRate * Math.min(pension, TAX.pensionCreditMaxPct * Math.min(pensionBase, TAX.pensionCreditIncomeCap)));
  const incomeTax = round2(Math.max(0, taxBeforeCredits - creditPointsValue - pensionCredit));
  const c = Math.min(gross, TAX.blCeiling);
  const lo = Math.min(c, TAX.blThreshold);
  const hi = c - lo;
  const nationalInsurance = round2(lo * TAX.blLow + hi * TAX.blHigh);
  const healthTax = round2(lo * TAX.healthLow + hi * TAX.healthHigh);
  const hishtalmut = settings.hishtalmutEnabled ? round2(pensionBase * settings.hishtalmutPct / 100) : 0;
  const ded = round2(deductions);
  const net = round2(gross - incomeTax - nationalInsurance - healthTax - pension - hishtalmut - ded);
  return { gross, taxBeforeCredits, creditPointsValue, pensionCredit, incomeTax, nationalInsurance, healthTax, pension, hishtalmut, deductions: ded, net };
}

export const isReserve = (shift) => shift.kind === 'reserve';

// Per-day travel/additions/deductions of a work shift: its own value, else the settings default.
// shortcut: counted per shift, so two shifts on one date count twice; upgrade if split shifts are common
export function dayExtras(shift, settings) {
  if (isReserve(shift)) return { travel: 0, additions: 0, deductions: 0 };
  return {
    travel: settings.travelMode === 'daily' ? (shift.travel ?? settings.travelPerDay) : 0,
    additions: shift.additions ?? settings.additionsPerDay,
    deductions: shift.deductions ?? settings.deductionsPerDay,
  };
}

export function calcMonth(shifts, settings, extras) {
  const monthly = settings.payType === 'monthly';
  const rate = hourlyRate(settings);
  const pct = monthly ? MONTHLY_EXTRA_PCT : HOURLY_PCT;
  const work = shifts.filter((sh) => !isReserve(sh));
  const reserveDays = shifts.length - work.length;
  const reservePay = round2(reserveDays * settings.reserveDayPay);
  const daily = { travel: 0, additions: 0, deductions: 0 };
  for (const sh of work) {
    const d = dayExtras(sh, settings);
    for (const k in daily) daily[k] += d[k];
  }
  const travel = round2(settings.travelMode === 'daily' ? daily.travel : (extras?.travel ?? settings.travelMonthly));
  const additions = round2((extras?.additions ?? 0) + daily.additions);
  const deductions = round2((extras?.deductions ?? 0) + daily.deductions);

  const minutes = Object.fromEntries(BUCKETS.map((b) => [b, 0]));
  let totalPaidMinutes = 0;
  for (const shift of work) {
    const s = splitShift(shift, settings);
    for (const b of BUCKETS) minutes[b] += s.buckets[b];
    totalPaidMinutes += s.paidMinutes;
  }
  const pay = Object.fromEntries(BUCKETS.map((b) => [b, round2(minutes[b] * rate * pct[b] / 6000)]));
  const baseSalary = monthly ? settings.monthlySalary : 0;
  const workPay = round2(baseSalary + BUCKETS.reduce((sum, b) => sum + pay[b], 0));
  const gross = round2(workPay + reservePay + travel + additions);
  const pensionBase = round2((monthly ? settings.monthlySalary : totalPaidMinutes * settings.hourlyWage / 60) + reservePay);

  return {
    hourlyRate: round2(rate), minutes, pay, totalPaidMinutes, baseSalary, workPay, travel, additions,
    workDays: work.length, reserveDays, reservePay,
    ...grossToNet({ gross, pensionBase, settings, deductions }),
    pensionBase,
  };
}
