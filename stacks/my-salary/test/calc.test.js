import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  round2, incomeTaxBeforeCredits, splitShift, shiftPay, grossToNet, calcMonth, dayExtras, DEFAULT_SETTINGS,
} from '../public/calc.js';

const S = { ...DEFAULT_SETTINGS, hourlyWage: 50 };
const MS = { ...S, payType: 'monthly', monthlySalary: 9100, monthlyDivisor: 182, hishtalmutEnabled: true, hishtalmutPct: 2.5 };

const A = { date: '2026-10-19', start: '08:00', end: '18:00' };
const B = { date: '2026-10-20', start: '20:00', end: '06:00' };
const C = { date: '2026-10-23', start: '14:00', end: '23:00' };

describe('round2', () => {
  test('rounds to 2 decimals', () => {
    assert.equal(round2(1.005), 1.01);
    assert.equal(round2(2.675), 2.68);
    assert.equal(round2(240.9012), 240.9);
    assert.equal(round2(0), 0);
  });
});

describe('incomeTaxBeforeCredits', () => {
  const rows = [
    [0, 0],
    [7010, 701],
    [10060, 1128],
    [19000, 2916],
    [25100, 4807],
    [46690, 12363.5],
    [60130, 18680.3],
    [70000, 23615.3],
  ];
  for (const [taxable, expected] of rows) {
    test(`taxable ${taxable} -> ${expected}`, () => {
      assert.equal(incomeTaxBeforeCredits(taxable), expected);
    });
  }
});

describe('splitShift and shiftPay', () => {
  test('A 2026-10-19 08:00-18:00', () => {
    assert.deepEqual(splitShift(A, S), {
      totalMinutes: 600, paidMinutes: 600, night: false,
      buckets: { regular: 516, ot125: 84, ot150: 0, shabbat150: 0, shabbat175: 0, shabbat200: 0 },
    });
    assert.equal(shiftPay(A, S), 517.5);
  });

  test('A2 2026-10-19 07:00-19:00', () => {
    assert.deepEqual(splitShift({ date: '2026-10-19', start: '07:00', end: '19:00' }, S), {
      totalMinutes: 720, paidMinutes: 720, night: false,
      buckets: { regular: 516, ot125: 120, ot150: 84, shabbat150: 0, shabbat175: 0, shabbat200: 0 },
    });
    assert.equal(shiftPay({ date: '2026-10-19', start: '07:00', end: '19:00' }, S), 660);
  });

  test('B 2026-10-20 20:00-06:00 (night)', () => {
    assert.deepEqual(splitShift(B, S), {
      totalMinutes: 600, paidMinutes: 600, night: true,
      buckets: { regular: 420, ot125: 120, ot150: 60, shabbat150: 0, shabbat175: 0, shabbat200: 0 },
    });
    assert.equal(shiftPay(B, S), 550);
  });

  test('B2 2026-10-20 16:00-00:30 (night)', () => {
    assert.deepEqual(splitShift({ date: '2026-10-20', start: '16:00', end: '00:30' }, S), {
      totalMinutes: 510, paidMinutes: 510, night: true,
      buckets: { regular: 420, ot125: 90, ot150: 0, shabbat150: 0, shabbat175: 0, shabbat200: 0 },
    });
    assert.equal(shiftPay({ date: '2026-10-20', start: '16:00', end: '00:30' }, S), 443.75);
  });

  test('B3 2026-10-20 15:00-23:30 (not night)', () => {
    assert.deepEqual(splitShift({ date: '2026-10-20', start: '15:00', end: '23:30' }, S), {
      totalMinutes: 510, paidMinutes: 510, night: false,
      buckets: { regular: 510, ot125: 0, ot150: 0, shabbat150: 0, shabbat175: 0, shabbat200: 0 },
    });
    assert.equal(shiftPay({ date: '2026-10-20', start: '15:00', end: '23:30' }, S), 425);
  });

  test('B4 2026-10-20 16:00-00:00 (night)', () => {
    assert.deepEqual(splitShift({ date: '2026-10-20', start: '16:00', end: '00:00' }, S), {
      totalMinutes: 480, paidMinutes: 480, night: true,
      buckets: { regular: 420, ot125: 60, ot150: 0, shabbat150: 0, shabbat175: 0, shabbat200: 0 },
    });
    assert.equal(shiftPay({ date: '2026-10-20', start: '16:00', end: '00:00' }, S), 412.5);
  });

  test('B5 2026-10-20 16:00-23:59 (not night)', () => {
    assert.deepEqual(splitShift({ date: '2026-10-20', start: '16:00', end: '23:59' }, S), {
      totalMinutes: 479, paidMinutes: 479, night: false,
      buckets: { regular: 479, ot125: 0, ot150: 0, shabbat150: 0, shabbat175: 0, shabbat200: 0 },
    });
    assert.equal(shiftPay({ date: '2026-10-20', start: '16:00', end: '23:59' }, S), 399.17);
  });

  test('C 2026-10-23 (Fri) 14:00-23:00', () => {
    assert.deepEqual(splitShift(C, S), {
      totalMinutes: 540, paidMinutes: 540, night: false,
      buckets: { regular: 120, ot125: 0, ot150: 0, shabbat150: 396, shabbat175: 24, shabbat200: 0 },
    });
    assert.equal(shiftPay(C, S), 630);
  });

  test('C2 2026-10-24 (Sat) 18:00-22:00', () => {
    assert.deepEqual(splitShift({ date: '2026-10-24', start: '18:00', end: '22:00' }, S), {
      totalMinutes: 240, paidMinutes: 240, night: false,
      buckets: { regular: 120, ot125: 0, ot150: 0, shabbat150: 120, shabbat175: 0, shabbat200: 0 },
    });
    assert.equal(shiftPay({ date: '2026-10-24', start: '18:00', end: '22:00' }, S), 250);
  });

  test('C3 2026-10-23 (Fri night) 22:00-08:00', () => {
    assert.deepEqual(splitShift({ date: '2026-10-23', start: '22:00', end: '08:00' }, S), {
      totalMinutes: 600, paidMinutes: 600, night: true,
      buckets: { regular: 0, ot125: 0, ot150: 0, shabbat150: 420, shabbat175: 120, shabbat200: 60 },
    });
    assert.equal(shiftPay({ date: '2026-10-23', start: '22:00', end: '08:00' }, S), 800);
  });

  test('D 2026-10-21 08:00-17:00 holiday', () => {
    assert.deepEqual(splitShift({ date: '2026-10-21', start: '08:00', end: '17:00', holiday: true }, S), {
      totalMinutes: 540, paidMinutes: 540, night: false,
      buckets: { regular: 0, ot125: 0, ot150: 0, shabbat150: 516, shabbat175: 24, shabbat200: 0 },
    });
    assert.equal(shiftPay({ date: '2026-10-21', start: '08:00', end: '17:00', holiday: true }, S), 680);
  });

  test('E 2026-10-19 08:00-18:00 break 30', () => {
    assert.deepEqual(splitShift({ date: '2026-10-19', start: '08:00', end: '18:00', breakMinutes: 30 }, S), {
      totalMinutes: 600, paidMinutes: 570, night: false,
      buckets: { regular: 516, ot125: 54, ot150: 0, shabbat150: 0, shabbat175: 0, shabbat200: 0 },
    });
    assert.equal(shiftPay({ date: '2026-10-19', start: '08:00', end: '18:00', breakMinutes: 30 }, S), 486.25);
  });

  test('E2 2026-10-23 (Fri) 14:00-23:00 break 60', () => {
    assert.deepEqual(splitShift({ date: '2026-10-23', start: '14:00', end: '23:00', breakMinutes: 60 }, S), {
      totalMinutes: 540, paidMinutes: 480, night: false,
      buckets: { regular: 60, ot125: 0, ot150: 0, shabbat150: 420, shabbat175: 0, shabbat200: 0 },
    });
    assert.equal(shiftPay({ date: '2026-10-23', start: '14:00', end: '23:00', breakMinutes: 60 }, S), 575);
  });

  test('setting sensitivity: dayHours 8 splits A as 480 regular / 120 ot125', () => {
    assert.deepEqual(splitShift(A, { ...S, dayHours: 8 }).buckets, {
      regular: 480, ot125: 120, ot150: 0, shabbat150: 0, shabbat175: 0, shabbat200: 0,
    });
  });

  test('setting sensitivity: shabbatStartHour 18 splits C as 240 regular / 276 shabbat150 / 24 shabbat175', () => {
    assert.deepEqual(splitShift(C, { ...S, shabbatStartHour: 18 }).buckets, {
      regular: 240, ot125: 0, ot150: 0, shabbat150: 276, shabbat175: 24, shabbat200: 0,
    });
  });
});

describe('grossToNet', () => {
  const g = (gross) => grossToNet({ gross, pensionBase: gross, settings: DEFAULT_SETTINGS });

  test('gross 5000', () => {
    assert.deepEqual(g(5000), {
      gross: 5000, taxBeforeCredits: 500, creditPointsValue: 544.5, pensionCredit: 105, incomeTax: 0,
      nationalInsurance: 52, healthTax: 161.5, pension: 300, hishtalmut: 0, deductions: 0, net: 4486.5,
    });
  });

  test('gross 10000', () => {
    assert.deepEqual(g(10000), {
      gross: 10000, taxBeforeCredits: 1119.6, creditPointsValue: 544.5, pensionCredit: 210, incomeTax: 365.1,
      nationalInsurance: 240.9, healthTax: 367.56, pension: 600, hishtalmut: 0, deductions: 0, net: 8426.44,
    });
  });

  test('gross 15000', () => {
    assert.deepEqual(g(15000), {
      gross: 15000, taxBeforeCredits: 2116, creditPointsValue: 544.5, pensionCredit: 237.65, incomeTax: 1333.85,
      nationalInsurance: 590.9, healthTax: 626.06, pension: 900, hishtalmut: 0, deductions: 0, net: 11549.19,
    });
  });

  test('gross 25000', () => {
    assert.deepEqual(g(25000), {
      gross: 25000, taxBeforeCredits: 4776, creditPointsValue: 544.5, pensionCredit: 237.65, incomeTax: 3993.85,
      nationalInsurance: 1290.9, healthTax: 1143.06, pension: 1500, hishtalmut: 0, deductions: 0, net: 17072.19,
    });
  });

  test('gross 60000 (above BL/health ceiling for the cap, pension credit capped)', () => {
    assert.deepEqual(g(60000), {
      gross: 60000, taxBeforeCredits: 18619.2, creditPointsValue: 544.5, pensionCredit: 237.65, incomeTax: 17837.05,
      nationalInsurance: 3174.6, healthTax: 2534.31, pension: 3600, hishtalmut: 0, deductions: 0, net: 32854.04,
    });
  });

  test('gross 70000 (BL/health capped at 51910)', () => {
    assert.deepEqual(g(70000), {
      gross: 70000, taxBeforeCredits: 23615.3, creditPointsValue: 544.5, pensionCredit: 237.65, incomeTax: 22833.15,
      nationalInsurance: 3174.6, healthTax: 2534.31, pension: 4200, hishtalmut: 0, deductions: 0, net: 37257.94,
    });
  });

  test('creditPoints 0 removes the credit value (gross 10000)', () => {
    const r = grossToNet({ gross: 10000, pensionBase: 10000, settings: { ...DEFAULT_SETTINGS, creditPoints: 0 } });
    assert.equal(r.incomeTax, 909.6);
    assert.equal(r.net, 7881.94);
  });
});

describe('calcMonth', () => {
  test('hourly [A,B,C], extras undefined', () => {
    assert.deepEqual(calcMonth([A, B, C], S, undefined), {
      hourlyRate: 50,
      minutes: { regular: 1056, ot125: 204, ot150: 60, shabbat150: 396, shabbat175: 24, shabbat200: 0 },
      pay: { regular: 880, ot125: 212.5, ot150: 75, shabbat150: 495, shabbat175: 35, shabbat200: 0 },
      totalPaidMinutes: 1740, baseSalary: 0, workPay: 1697.5, travel: 0, additions: 0, workDays: 3, reserveDays: 0, reservePay: 0, gross: 1697.5,
      taxBeforeCredits: 169.75, creditPointsValue: 544.5, pensionCredit: 30.45, incomeTax: 0,
      nationalInsurance: 17.65, healthTax: 54.83, pension: 87, hishtalmut: 0, deductions: 0, net: 1538.02,
      pensionBase: 1450,
    });
  });

  test('monthly [A,C] with extras travel 312.5, deductions 100, hishtalmut on', () => {
    assert.deepEqual(calcMonth([A, C], MS, { travel: 312.5, additions: 0, deductions: 100 }), {
      hourlyRate: 50,
      minutes: { regular: 636, ot125: 84, ot150: 0, shabbat150: 396, shabbat175: 24, shabbat200: 0 },
      pay: { regular: 0, ot125: 87.5, ot150: 0, shabbat150: 165, shabbat175: 35, shabbat200: 0 },
      totalPaidMinutes: 1140, baseSalary: 9100, workPay: 9387.5, travel: 312.5, additions: 0, workDays: 2, reserveDays: 0, reservePay: 0, gross: 9700,
      taxBeforeCredits: 1077.6, creditPointsValue: 544.5, pensionCredit: 191.1, incomeTax: 342,
      nationalInsurance: 219.9, healthTax: 352.05, pension: 546, hishtalmut: 227.5, deductions: 100, net: 7912.55,
      pensionBase: 9100,
    });
  });

  test('monthly shiftPay(C) is the monthly extra premium only (200)', () => {
    assert.equal(shiftPay(C, MS), 200);
  });

  describe('travel default (settings.travelMonthly = 200)', () => {
    const T = { ...S, travelMonthly: 200 };

    test('extras undefined uses settings default', () => {
      assert.equal(calcMonth([], T, undefined).travel, 200);
    });

    test('explicit travel 0 stays 0', () => {
      assert.equal(calcMonth([], T, { travel: 0, additions: 0, deductions: 0 }).travel, 0);
    });

    test('travel null uses settings default', () => {
      assert.equal(calcMonth([], T, { travel: null, additions: 0, deductions: 0 }).travel, 200);
    });
  });

  describe('reserve days and per-day extras', () => {
    const DS = { ...S, travelMode: 'daily', travelPerDay: 20, additionsPerDay: 10, deductionsPerDay: 5, reserveDayPay: 400 };
    const A2 = { ...A, date: '2026-10-20', travel: 0, additions: 30, deductions: null };
    const R = { date: '2026-10-21', kind: 'reserve', start: '', end: '' };
    const r = calcMonth([A, A2, R], DS, { travel: 999, additions: 5, deductions: 1 });

    test('daily travel ignores the monthly value; overrides beat defaults', () => {
      assert.equal(r.travel, 20);
      assert.equal(r.additions, 45);
      assert.equal(r.deductions, 11);
    });

    test('reserve day pays reserveDayPay and adds to the pension base', () => {
      assert.equal(r.workDays, 2);
      assert.equal(r.reserveDays, 1);
      assert.equal(r.reservePay, 400);
      assert.equal(r.workPay, 1035);
      assert.equal(r.gross, 1500);
      assert.equal(r.pensionBase, 1400);
    });

    test('dayExtras: reserve day has none; monthly mode has no per-day travel', () => {
      assert.deepEqual(dayExtras(R, DS), { travel: 0, additions: 0, deductions: 0 });
      assert.deepEqual(dayExtras(A, { ...DS, travelMode: 'monthly' }), { travel: 0, additions: 10, deductions: 5 });
    });
  });
});
