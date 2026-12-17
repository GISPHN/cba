/**
 * 費用便益分析 / 費用対効果分析 / ICER の計算ロジック
 * ブラウザ（window.CBACalc）と Node.js（require）の両方から使えるようにしてある。
 * 画面（app.js）とは切り離してあるので、tests/calc.test.js で単体テストできる。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CBACalc = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var EPS = 1e-9;

  /* ------------------------------------------------------------------
   * 数値の読み取り
   *   全角数字・カンマ・「万」「億」「千」・末尾の単位（円, 人, % など）を許容する。
   *   例: "５０万" → 500000, "1,200円" → 1200, "1億2000万" → 120000000
   * ------------------------------------------------------------------ */
  function parseNumber(input) {
    if (input === null || input === undefined) return NaN;
    if (typeof input === 'number') return input;
    var s = String(input).normalize('NFKC').trim();
    if (s === '') return NaN;
    s = s.replace(/[\u2212\u2010-\u2015\u30FC]/g, '-'); // 各種マイナス・長音記号 → -
    s = s.replace(/[,、\s]/g, '');
    s = s.replace(/(円|人|名|件|回|%|ポイント|pt|QALY|年)$/i, '');
    var sign = 1;
    if (s.charAt(0) === '-') { sign = -1; s = s.slice(1); }
    else if (s.charAt(0) === '+') { s = s.slice(1); }
    if (s === '') return NaN;

    var mult = { '億': 1e8, '万': 1e4, '千': 1e3 };
    var re = /^(\d+(?:\.\d+)?|\.\d+)(億|万|千)/;
    var total = 0;
    var m;
    var matched = false;
    while ((m = re.exec(s)) !== null) {
      total += parseFloat(m[1]) * mult[m[2]];
      s = s.slice(m[0].length);
      matched = true;
    }
    if (s !== '') {
      if (!/^(\d+(?:\.\d+)?|\.\d+)$/.test(s)) return NaN;
      total += parseFloat(s);
    } else if (!matched) {
      return NaN;
    }
    return sign * total;
  }

  /* ------------------------------------------------------------------
   * 割引（将来の金額を現在の価値に直す）
   *   現在価値 = 金額 ÷ (1 + 割引率)^年
   *   year = 0 は「今年（割引しない）」。
   * ------------------------------------------------------------------ */
  function presentValue(amount, year, rate) {
    var t = year || 0;
    var r = rate || 0;
    return amount / Math.pow(1 + r, t);
  }

  /**
   * 項目の積み上げ。各項目 = 単価 × 数量（人数・回数など）。
   * @param {Array<{name?:string, unitAmount:number, quantity?:number, year?:number}>} items
   * @param {number} rate 割引率（0.02 = 2%）
   */
  function sumItems(items, rate) {
    var nominal = 0;
    var pv = 0;
    var rows = (items || []).map(function (it) {
      var q = (it.quantity === undefined || it.quantity === null || isNaN(it.quantity)) ? 1 : it.quantity;
      var amount = it.unitAmount * q;
      var p = presentValue(amount, it.year || 0, rate);
      nominal += amount;
      pv += p;
      return { name: it.name || '', unitAmount: it.unitAmount, quantity: q, year: it.year || 0, amount: amount, pv: p };
    });
    return { nominal: nominal, pv: pv, rows: rows };
  }

  /* ------------------------------------------------------------------
   * 費用便益分析（CBA）
   *   純便益 NB = 便益の現在価値 − 費用の現在価値
   *   費用便益比 B/C = 便益の現在価値 ÷ 費用の現在価値
   *   投資収益率 ROI = 純便益 ÷ 費用
   * ------------------------------------------------------------------ */
  function cba(params) {
    var rate = params.rate || 0;
    var errors = [];
    var c = sumItems(params.costs, rate);
    var b = sumItems(params.benefits, rate);
    if (c.rows.some(function (r) { return r.amount < 0; })) errors.push('費用にマイナスの値があります。費用の削減は「便益」側に入力してください。');
    if (b.rows.some(function (r) { return r.amount < 0; })) errors.push('便益にマイナスの値があります。追加でかかるお金は「費用」側に入力してください。');
    var cost = c.pv;
    var benefit = b.pv;
    var net = benefit - cost;
    var bcr = cost > EPS ? benefit / cost : null;
    var roi = cost > EPS ? net / cost : null;
    var verdict;
    if (Math.abs(net) <= EPS * Math.max(1, Math.abs(cost))) verdict = 'breakeven';
    else verdict = net > 0 ? 'positive' : 'negative';
    return {
      errors: errors,
      rate: rate,
      costs: c,
      benefits: b,
      cost: cost,
      benefit: benefit,
      netBenefit: net,
      bcr: bcr,
      roi: roi,
      discounted: rate > 0 && (c.rows.concat(b.rows)).some(function (r) { return r.year > 0; }),
      verdict: verdict
    };
  }

  /* ------------------------------------------------------------------
   * 効果の単位
   *   person  : 人数（受診者数・禁煙成功者数など）
   *   percent : 割合（受診率・達成率など、0〜100 の % で入力）
   *             → 対象者数 N を掛けて「人数」に換算して計算する。
   *   custom  : QALY・件・生存年など自由な単位
   * ------------------------------------------------------------------ */

  /**
   * 費用を総額に直す。
   * costMode: 'total'（総額）| 'perPerson'（対象者1人あたり → × N）
   */
  function totalCost(value, costMode, population) {
    if (costMode === 'perPerson') return value * population;
    return value;
  }

  /** 割合（%）→ 人数 */
  function percentToPersons(pct, population) {
    return pct / 100 * population;
  }

  function validateEffectInputs(p) {
    var errors = [];
    var warnings = [];
    var needsPop = p.unit === 'percent' || p.costMode === 'perPerson';
    if (needsPop) {
      if (!(p.population > 0)) {
        errors.push(p.unit === 'percent'
          ? '効果を「割合（%）」で入力する場合は、対象者数（分母となる人数）を入力してください。割合は対象者数を掛けないと「何人分の効果か」が決まりません。'
          : '費用を「1人あたり」で入力する場合は、対象者数を入力してください。');
      }
    }
    if (p.unit === 'percent') {
      [['A', p.effectA], ['B', p.effectB]].forEach(function (pair) {
        var v = pair[1];
        if (v === null || v === undefined || isNaN(v)) return;
        if (v < 0 || v > 100) errors.push('割合は 0〜100（%）の範囲で入力してください（入力値: ' + v + '）。');
        else if (v > 0 && v < 1) warnings.push('「' + v + '」は ' + v + '% として計算しています。' + Math.round(v * 1000) / 10 + '% のつもりなら「' + Math.round(v * 1000) / 10 + '」と入力してください。');
      });
    }
    ['costA', 'costB'].forEach(function (k) {
      if (p[k] < 0) errors.push('費用にマイナスの値は入力できません。');
    });
    return { errors: errors, warnings: warnings };
  }

  /* ------------------------------------------------------------------
   * 増分費用効果比（ICER）と判定
   *   A = 評価したい方法（新しい事業）、B = 比較対象（今の方法／何もしない）
   *   ΔC = C_A − C_B, ΔE = E_A − E_B, ICER = ΔC ÷ ΔE
   *   割合（%）の場合、ΔE は「人数」に換算した値（= Δ%pt ÷ 100 × N）を使う。
   *
   *   判定（費用効果平面の象限）
   *     ΔE>0, ΔC≤0 : A が優位（dominant）… 効果が高く費用も同じか安い → ICER は計算不要
   *     ΔE<0, ΔC≥0 : A が劣位（dominated）… 効果が低く費用も同じか高い
   *     ΔE>0, ΔC>0 : 効果も費用も増える … ICER を支払意思額（WTP）と比べて判断
   *     ΔE<0, ΔC<0 : 効果も費用も減る … 節約額/失う効果（=ICER）が WTP 以上なら A を許容
   *     ΔE=0       : 効果が同じ … 安い方を選ぶ（費用最小化）
   *   純金銭便益 NMB = WTP × ΔE − ΔC（> 0 なら A を選ぶ）はどの象限でも使える。
   * ------------------------------------------------------------------ */
  function icer(p) {
    var v = validateEffectInputs(p);
    var res = { errors: v.errors, warnings: v.warnings };
    if (v.errors.length) return res;

    var N = p.population;
    var costA = totalCost(p.costA, p.costMode, N);
    var costB = totalCost(p.costB, p.costMode, N);
    var dC = costA - costB;

    var dNative = p.effectA - p.effectB; // 入力した単位での差（% の場合は %ポイント）
    var dE; // 計算に使う効果の差（% の場合は人数）
    var effectUnit;
    if (p.unit === 'percent') {
      dE = percentToPersons(dNative, N);
      effectUnit = '人';
    } else if (p.unit === 'person') {
      dE = dNative;
      effectUnit = '人';
    } else {
      dE = dNative;
      effectUnit = p.unitLabel || '単位';
    }

    var scaleC = Math.max(1, Math.abs(costA), Math.abs(costB));
    var scaleE = Math.max(1e-12, Math.abs(p.effectA), Math.abs(p.effectB));
    var cZero = Math.abs(dC) <= EPS * scaleC;
    var eZero = Math.abs(dNative) <= EPS * scaleE;
    if (cZero) dC = 0;
    if (eZero) { dE = 0; dNative = 0; }

    var quadrant;
    if (eZero && cZero) quadrant = 'same';
    else if (eZero) quadrant = dC < 0 ? 'equalEffectCheaper' : 'equalEffectCostlier';
    else if (dE > 0 && dC <= 0) quadrant = 'dominant';
    else if (dE < 0 && dC >= 0) quadrant = 'dominated';
    else if (dE > 0 && dC > 0) quadrant = 'NE';
    else quadrant = 'SW';

    var ratio = eZero ? null : dC / dE;
    var ratioPerPoint = (p.unit === 'percent' && !eZero) ? dC / dNative : null; // 円 / %ポイント

    var wtp = (p.wtp !== null && p.wtp !== undefined && !isNaN(p.wtp) && p.wtp >= 0) ? p.wtp : null;
    var nmb = wtp !== null ? wtp * dE - dC : null;

    // 判定: 'A'（Aを選ぶ）| 'B'（Bを選ぶ）| 'either'（同等）| 'needWTP'（WTPがないと決まらない）
    var decision;
    switch (quadrant) {
      case 'dominant':
      case 'equalEffectCheaper':
        decision = 'A'; break;
      case 'dominated':
      case 'equalEffectCostlier':
        decision = 'B'; break;
      case 'same':
        decision = 'either'; break;
      default:
        if (wtp === null) decision = 'needWTP';
        else if (Math.abs(nmb) <= EPS * scaleC) decision = 'either';
        else decision = nmb > 0 ? 'A' : 'B';
    }

    res.costA = costA;
    res.costB = costB;
    res.deltaCost = dC;
    res.deltaEffect = dE;
    res.deltaEffectNative = dNative;
    res.effectUnit = effectUnit;
    res.unit = p.unit;
    res.population = N;
    res.icer = ratio;
    res.icerPerPoint = ratioPerPoint;
    res.quadrant = quadrant;
    res.wtp = wtp;
    res.nmb = nmb;
    res.decision = decision;
    return res;
  }

  /* ------------------------------------------------------------------
   * 1つの事業の費用対効果
   *   「事業をしなかった場合（費用0・効果=ベースライン）」と比べた ICER として計算する。
   *   効果は“事業によって増えた分”で割るのが正しい。
   *   例: 受診率 30% → 40% の事業なら、40% ではなく 10%ポイント分で割る。
   * ------------------------------------------------------------------ */
  function ceaSingle(p) {
    var baseline = (p.baselineEffect === null || p.baselineEffect === undefined || isNaN(p.baselineEffect)) ? 0 : p.baselineEffect;
    var r = icer({
      costA: p.cost,
      costB: 0,
      effectA: p.effect,
      effectB: baseline,
      unit: p.unit,
      unitLabel: p.unitLabel,
      population: p.population,
      costMode: p.costMode,
      wtp: p.wtp
    });
    r.baselineEffect = baseline;
    if (!r.errors.length && r.deltaEffect <= 0) {
      r.errors.push('事業によって効果が増えていません（実施後の値がベースライン以下です）。効果が増えない事業は費用対効果を計算できません。');
    }
    if (!r.errors.length && r.deltaCost <= 0) {
      r.errors.push('費用が0以下のため、効果1あたりの費用は計算できません。');
    }
    return r;
  }

  return {
    parseNumber: parseNumber,
    presentValue: presentValue,
    sumItems: sumItems,
    cba: cba,
    totalCost: totalCost,
    percentToPersons: percentToPersons,
    icer: icer,
    ceaSingle: ceaSingle
  };
});
