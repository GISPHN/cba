// 実行: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/calc.js');

const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

test('parseNumber: 全角・カンマ・万・単位', () => {
  assert.equal(C.parseNumber('500000'), 500000);
  assert.equal(C.parseNumber('５０万'), 500000);
  assert.equal(C.parseNumber('1,200円'), 1200);
  assert.equal(C.parseNumber('1億2000万'), 120000000);
  assert.equal(C.parseNumber('2.5万'), 25000);
  assert.equal(C.parseNumber('３０％'), 30);
  assert.equal(C.parseNumber('－100'), -100);
  assert.equal(C.parseNumber('120人'), 120);
  assert.ok(Number.isNaN(C.parseNumber('')));
  assert.ok(Number.isNaN(C.parseNumber('abc')));
  assert.ok(Number.isNaN(C.parseNumber('万')));
});

test('CBA: 単年（元のツールと同じ結果になる）', () => {
  const r = C.cba({ costs: [{ unitAmount: 500000 }], benefits: [{ unitAmount: 800000 }], rate: 0 });
  assert.equal(r.netBenefit, 300000);
  close(r.bcr, 1.6);
  close(r.roi, 0.6);
  assert.equal(r.verdict, 'positive');
});

test('CBA: 単価×人数の積み上げ', () => {
  // 費用: 保健師 2人×150万 + 通知 1000通×100円 = 310万
  // 便益: 重症化回避 3人×120万 = 360万
  const r = C.cba({
    costs: [{ unitAmount: 1500000, quantity: 2 }, { unitAmount: 100, quantity: 1000 }],
    benefits: [{ unitAmount: 1200000, quantity: 3 }],
  });
  assert.equal(r.cost, 3100000);
  assert.equal(r.benefit, 3600000);
  close(r.bcr, 3600000 / 3100000);
});

test('CBA: 割引（2%、便益が2年後）', () => {
  const r = C.cba({ costs: [{ unitAmount: 1000000, year: 0 }], benefits: [{ unitAmount: 1040400, year: 2 }], rate: 0.02 });
  close(r.benefit, 1000000); // 1040400 / 1.02^2 = 1,000,000
  assert.equal(r.verdict, 'breakeven');
  assert.equal(r.discounted, true);
});

test('CBA: 費用0では比を出さない', () => {
  const r = C.cba({ costs: [{ unitAmount: 0 }], benefits: [{ unitAmount: 100 }] });
  assert.equal(r.bcr, null);
});

test('ICER: 元のツールの例（NE象限）', () => {
  const r = C.icer({ costA: 2000000, effectA: 10, costB: 1800000, effectB: 8, unit: 'custom', unitLabel: 'QALY' });
  assert.equal(r.deltaCost, 200000);
  assert.equal(r.deltaEffect, 2);
  assert.equal(r.icer, 100000);
  assert.equal(r.quadrant, 'NE');
  assert.equal(r.decision, 'needWTP');
});

test('ICER: 優位（安くて効果が高い）は負のICERを“良い値”として扱わない', () => {
  const r = C.icer({ costA: 1000, effectA: 10, costB: 2000, effectB: 8, unit: 'person' });
  assert.equal(r.quadrant, 'dominant');
  assert.equal(r.decision, 'A');
});

test('ICER: 劣位（高くて効果が低い）', () => {
  const r = C.icer({ costA: 3000, effectA: 5, costB: 2000, effectB: 8, unit: 'person' });
  assert.equal(r.quadrant, 'dominated');
  assert.equal(r.decision, 'B');
  // 元のツールではこのとき ICER = -333.33 と表示され、「優位」と区別がつかなかった
});

test('ICER: SW象限（安いが効果も下がる）は ICER ≥ WTP で A を許容', () => {
  // 100万円節約して 1人分効果が下がる → ICER = 100万円/人
  const base = { costA: 1000000, effectA: 9, costB: 2000000, effectB: 10, unit: 'person' };
  const r1 = C.icer({ ...base, wtp: 500000 }); // 1人に50万円しか払わない → 節約の方が大きい → A
  assert.equal(r1.quadrant, 'SW');
  assert.equal(r1.icer, 1000000);
  assert.equal(r1.decision, 'A');
  const r2 = C.icer({ ...base, wtp: 2000000 }); // 1人に200万円払う価値 → B
  assert.equal(r2.decision, 'B');
});

test('ICER: NMB と WTP 判定（NE）', () => {
  const r = C.icer({ costA: 6000000, effectA: 2, costB: 0, effectB: 1, unit: 'custom', unitLabel: 'QALY', wtp: 5000000 });
  assert.equal(r.icer, 6000000);
  assert.equal(r.nmb, -1000000);
  assert.equal(r.decision, 'B');
});

test('ICER: 効果が同じなら安い方（費用最小化）', () => {
  assert.equal(C.icer({ costA: 100, effectA: 5, costB: 200, effectB: 5, unit: 'person' }).decision, 'A');
  assert.equal(C.icer({ costA: 300, effectA: 5, costB: 200, effectB: 5, unit: 'person' }).decision, 'B');
});

test('割合(%): 対象者数で人数に換算する', () => {
  // 対象者 2,000人、受診率 30% → 40%、総費用 100万円
  const r = C.icer({ costA: 1000000, effectA: 40, costB: 0, effectB: 30, unit: 'percent', population: 2000 });
  assert.equal(r.deltaEffectNative, 10); // 10 %ポイント
  close(r.deltaEffect, 200); // 200人
  close(r.icer, 5000); // 1人あたり 5,000円
  close(r.icerPerPoint, 100000); // 1%ポイントあたり 10万円
});

test('割合(%): 1人あたり費用で入力しても同じ答え', () => {
  // 1人あたり500円 × 2,000人 = 100万円
  const r = C.icer({ costA: 500, effectA: 40, costB: 0, effectB: 30, unit: 'percent', population: 2000, costMode: 'perPerson' });
  close(r.icer, 5000);
});

test('割合(%): 対象者数がないとエラー、0〜1の値には警告', () => {
  const r1 = C.icer({ costA: 1, effectA: 40, costB: 0, effectB: 30, unit: 'percent' });
  assert.ok(r1.errors.length > 0);
  const r2 = C.icer({ costA: 1, effectA: 0.4, costB: 0, effectB: 0.3, unit: 'percent', population: 100 });
  assert.ok(r2.warnings.length > 0);
  const r3 = C.icer({ costA: 1, effectA: 140, costB: 0, effectB: 30, unit: 'percent', population: 100 });
  assert.ok(r3.errors.length > 0);
});

test('1事業: ベースラインを差し引く', () => {
  // 元のツールだと 100万円 ÷ 40 = 25,000 円/単位 と出ていた（ベースライン分まで事業の効果に数えてしまう）
  const r = C.ceaSingle({ cost: 1000000, effect: 40, baselineEffect: 30, unit: 'percent', population: 2000 });
  close(r.icer, 5000);
  const r0 = C.ceaSingle({ cost: 500000, effect: 100, unit: 'person' });
  assert.equal(r0.icer, 5000); // ベースライン0なら元のツールと同じ C/E
});

test('1事業: 効果が増えないとエラー', () => {
  const r = C.ceaSingle({ cost: 1000, effect: 30, baselineEffect: 30, unit: 'person' });
  assert.ok(r.errors.length > 0);
});
