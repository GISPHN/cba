/* 画面の操作・結果の表示（計算そのものは calc.js） */
(function () {
  'use strict';

  var Calc = window.CBACalc;
  var charts = {};
  var copyTexts = {};

  /* ---------------- 小さな道具 ---------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtInt(n) { return Math.round(n).toLocaleString('ja-JP'); }
  function num(n, d) { return Number(n).toLocaleString('ja-JP', { maximumFractionDigits: d === undefined ? 2 : d }); }
  function approx(n) {
    var a = Math.abs(n);
    if (a >= 1e8) return num(n / 1e8, 2) + '億';
    if (a >= 1e4) return num(n / 1e4, 1) + '万';
    return null;
  }
  function yen(n) {
    var m = approx(n);
    return fmtInt(n) + '円' + (m ? '（約' + m + '円）' : '');
  }
  function shortYen(n) {
    var a = Math.abs(n);
    if (a >= 1e8) return num(n / 1e8, 1) + '億';
    if (a >= 1e4) return num(n / 1e4, 1) + '万';
    return num(n, 0);
  }
  function signed(n, f) {
    if (n > 0) return '+' + f(n);
    if (n < 0) return '−' + f(-n);
    return f(0);
  }
  function readNum(id, opts) {
    opts = opts || {};
    var el = document.getElementById(id);
    var raw = el.value.trim();
    if (raw === '') {
      el.classList.remove('is-invalid');
      return { empty: true, value: opts.defaultValue === undefined ? NaN : opts.defaultValue };
    }
    var v = Calc.parseNumber(raw);
    el.classList.toggle('is-invalid', isNaN(v));
    return { empty: false, value: v, invalid: isNaN(v) };
  }
  function emptyState(msg) {
    return '<div class="result-empty">' + (msg || '数字を入力すると、ここに結果が表示されます。<br>まずは「例を入れてみる」を押してみてください。') + '</div>';
  }
  function errorBox(errors, warnings) {
    var h = '';
    if (errors && errors.length) {
      h += '<div class="alert alert-warning alert-list"><strong>入力を確認してください</strong><ul class="mb-0 mt-1">' +
        errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></div>';
    }
    if (warnings && warnings.length) {
      h += '<div class="alert alert-info alert-list"><ul class="mb-0">' +
        warnings.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></div>';
    }
    return h;
  }
  function kpi(label, value, note) {
    return '<div class="kpi"><div class="kpi-label">' + label + '</div><div class="kpi-value">' + value + '</div>' +
      (note ? '<div class="kpi-note">' + note + '</div>' : '') + '</div>';
  }
  function verdict(kind, label, main, sub) {
    return '<div class="verdict ' + kind + '"><div class="verdict-label">' + label + '</div><div class="verdict-main">' + main + '</div>' +
      (sub ? '<div class="verdict-sub">' + sub + '</div>' : '') + '</div>';
  }
  function reading(items) {
    return '<div class="reading"><h4>この結果の読み方</h4><ul>' + items.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul></div>';
  }
  function formula(lines, extraHtml) {
    return '<details class="formula"><summary>計算式を見る</summary><div class="eq">' + esc(lines.join('\n')) + '</div>' + (extraHtml || '') + '</details>';
  }
  function copyButton(key) {
    return '<div class="copy-row"><button type="button" class="btn btn-sm btn-outline-secondary" data-copy="' + key + '">結果を文章でコピー（レポート用）</button></div>';
  }
  function setResult(out, html) {
    var d = out.querySelector('details.formula');
    var wasOpen = !!(d && d.open);
    out.innerHTML = html;
    if (wasOpen) { var nd = out.querySelector('details.formula'); if (nd) nd.open = true; }
  }
  function destroyChart(key) {
    if (charts[key]) { charts[key].destroy(); delete charts[key]; }
  }

  /* ---------------- 入力のその場チェック（「= 500,000円」表示） ---------------- */
  function updateParsedHints() {
    $$('[data-parsed-for]').forEach(function (hint) {
      var el = document.getElementById(hint.getAttribute('data-parsed-for'));
      var raw = el.value.trim();
      var unit = hint.getAttribute('data-unit') || '';
      hint.classList.remove('bad');
      if (raw === '') { hint.textContent = ''; return; }
      var v = Calc.parseNumber(raw);
      if (isNaN(v)) { hint.textContent = '数字として読み取れません'; hint.classList.add('bad'); return; }
      var m = unit === '円' ? approx(v) : null;
      hint.textContent = '= ' + num(v, 4) + ' ' + unit + (m ? '（約' + m + '円）' : '');
    });
  }

  /* ================================================================
   * ① 費用便益分析
   * ================================================================ */
  var ROW_PLACEHOLDER = {
    cbaCosts: ['例: 保健師の人件費', '例: 4000', '例: 300'],
    cbaBenefits: ['例: 医療費の削減', '例: 120万', '例: 3']
  };

  function addRow(tableId, data) {
    data = data || [];
    var ph = ROW_PLACEHOLDER[tableId];
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td><input type="text" class="form-control form-control-sm" data-f="name" aria-label="項目名" placeholder="' + ph[0] + '"></td>' +
      '<td><input type="text" inputmode="decimal" class="form-control form-control-sm" data-f="unit" aria-label="単価（円）" placeholder="' + ph[1] + '"></td>' +
      '<td class="col-qty"><input type="text" inputmode="decimal" class="form-control form-control-sm" data-f="qty" aria-label="数量" placeholder="' + ph[2] + '"></td>' +
      '<td class="year-col"><input type="text" inputmode="numeric" class="form-control form-control-sm" data-f="year" aria-label="何年後" placeholder="0"></td>' +
      '<td class="subtotal text-end"></td>' +
      '<td><button type="button" class="btn btn-sm btn-link text-danger p-0" data-del-row aria-label="この行を削除">✕</button></td>';
    var f = ['name', 'unit', 'qty', 'year'];
    f.forEach(function (k, i) { if (data[i] !== undefined) $('[data-f="' + k + '"]', tr).value = data[i]; });
    $('#' + tableId + ' tbody').appendChild(tr);
  }

  function readItems(tableId, multiYear) {
    var items = [];
    var errors = [];
    $$('#' + tableId + ' tbody tr').forEach(function (tr, idx) {
      var get = function (k) { return $('[data-f="' + k + '"]', tr); };
      var name = get('name').value.trim();
      var uEl = get('unit'), qEl = get('qty'), yEl = get('year');
      var uRaw = uEl.value.trim(), qRaw = qEl.value.trim(), yRaw = yEl.value.trim();
      var sub = $('.subtotal', tr);
      [uEl, qEl, yEl].forEach(function (e) { e.classList.remove('is-invalid'); });
      sub.textContent = '';
      if (uRaw === '') return;
      var label = name || ((idx + 1) + '行目');
      var u = Calc.parseNumber(uRaw);
      var q = qRaw === '' ? 1 : Calc.parseNumber(qRaw);
      var y = (!multiYear || yRaw === '') ? 0 : Calc.parseNumber(yRaw);
      var ok = true;
      if (isNaN(u)) { uEl.classList.add('is-invalid'); errors.push('「' + label + '」の単価が数字として読み取れません。'); ok = false; }
      if (isNaN(q)) { qEl.classList.add('is-invalid'); errors.push('「' + label + '」の数量が数字として読み取れません。'); ok = false; }
      if (!isNaN(y) && y < 0) { yEl.classList.add('is-invalid'); errors.push('「' + label + '」の「何年後」は 0 以上にしてください。'); ok = false; }
      if (isNaN(y)) { yEl.classList.add('is-invalid'); errors.push('「' + label + '」の「何年後」が数字として読み取れません。'); ok = false; }
      if (!ok) return;
      sub.textContent = fmtInt(u * q) + '円';
      items.push({ name: name || label, unitAmount: u, quantity: q, year: y });
    });
    return { items: items, errors: errors };
  }

  function updateCBA() {
    var multi = $('#cbaMultiYear').checked;
    $('#cbaDiscountBox').hidden = !multi;
    $$('#pane-cba table.items').forEach(function (t) { t.classList.toggle('show-year', multi); });

    var c = readItems('cbaCosts', multi);
    var b = readItems('cbaBenefits', multi);
    var errors = c.errors.concat(b.errors);
    var rate = 0;
    if (multi) {
      var rr = readNum('cbaRate', { defaultValue: 0 });
      if (rr.invalid || rr.value < 0 || rr.value > 50) errors.push('割引率は 0〜50 の範囲の数字（%）で入力してください。');
      else rate = rr.value / 100;
    }
    var out = $('#cbaResult');
    destroyChart('cba');
    if (!c.items.length && !b.items.length && !errors.length) { out.innerHTML = emptyState(); return; }
    if (errors.length) { out.innerHTML = errorBox(errors); return; }
    if (!c.items.length) { out.innerHTML = emptyState('「1 費用」を入力すると結果が表示されます。'); return; }
    if (!b.items.length) { out.innerHTML = emptyState('「2 便益」を入力すると結果が表示されます。'); return; }

    var r = Calc.cba({ costs: c.items, benefits: b.items, rate: rate });
    if (r.errors.length) { out.innerHTML = errorBox(r.errors); return; }

    var pvNote = r.discounted ? '（現在価値）' : '';
    var bcrTxt = r.bcr === null ? '—' : num(r.bcr, 2);
    var v;
    if (r.bcr === null) {
      v = verdict('good', '結論', '費用がかからずに便益が得られています', '費用が 0 円のため、費用便益比は計算できません。');
    } else if (r.verdict === 'positive') {
      v = verdict('good', '結論', '便益が費用を上回っています',
        '1円の費用に対して、約 <strong>' + bcrTxt + '円</strong> の便益が得られる計算です。お金の面から見て、実施する価値があると言えます。');
    } else if (r.verdict === 'negative') {
      v = verdict('bad', '結論', '費用が便益を上回っています',
        '1円の費用に対して、便益は約 <strong>' + bcrTxt + '円</strong> にとどまります。お金に換算した範囲では元が取れていません。');
    } else {
      v = verdict('neutral', '結論', '費用と便益がちょうど同じです', '費用便益比は 1.00 です。');
    }

    var h = v;
    h += '<div class="kpis">' +
      kpi('純便益' + pvNote, signed(r.netBenefit, yen), '便益 − 費用。プラスなら得') +
      kpi('費用便益比（B/C）', bcrTxt, '1 を超えれば便益が上回る') +
      kpi('投資収益率（ROI）', r.roi === null ? '—' : signed(r.roi * 100, function (x) { return num(x, 1) + '%'; }), '（便益 − 費用）÷ 費用') +
      '</div>';
    h += '<div class="chart-box bar"><canvas id="cbaChart" aria-label="費用と便益の比較グラフ" role="img"></canvas></div>';

    var read = [];
    read.push('純便益 ' + signed(r.netBenefit, yen) + ' は、事業によって' + (r.netBenefit >= 0 ? '得られた' : '失われた') + '金額（便益 − 費用）です。');
    if (r.bcr !== null) read.push('費用便益比 ' + bcrTxt + ' は「1円かけると何円返ってくるか」を表します。1 より大きければ費用以上の便益があります。');
    read.push('お金に換算できなかった効果（生活の質の向上、安心感など）は含まれていません。それらがある場合、実際の価値はこの結果より大きい可能性があります。');
    if (!multi) read.push('費用や便益が何年にもわたって発生する場合は、ステップ3にチェックを入れて「割引」を考慮してください。');
    if (r.discounted) read.push('将来の金額は年 ' + num(rate * 100, 2) + '% で割り引いて、現在の価値に直してから比べています。');
    h += reading(read);

    var lines = [];
    var sumLine = function (label, rows, total) {
      var parts = rows.map(function (x) { return x.quantity === 1 ? fmtInt(x.unitAmount) : fmtInt(x.unitAmount) + '×' + num(x.quantity, 4); });
      lines.push(label + ' = ' + parts.join(' + ') + ' = ' + fmtInt(total) + '円');
    };
    sumLine('費用の合計 C', r.costs.rows, r.costs.nominal);
    sumLine('便益の合計 B', r.benefits.rows, r.benefits.nominal);
    var extra = '';
    if (r.discounted) {
      lines.push('');
      lines.push('現在価値 = 金額 ÷ (1 + ' + num(rate, 4) + ')^何年後');
      lines.push('費用の現在価値 C = ' + fmtInt(r.cost) + '円');
      lines.push('便益の現在価値 B = ' + fmtInt(r.benefit) + '円');
      var tr = function (kind, rows) {
        return rows.map(function (x) {
          return '<tr><td>' + kind + '</td><td>' + esc(x.name) + '</td><td class="text-end">' + x.year + '</td><td class="text-end">' + fmtInt(x.amount) + '</td><td class="text-end">' + fmtInt(x.pv) + '</td></tr>';
        }).join('');
      };
      extra = '<table class="table table-sm mb-0"><thead><tr><th></th><th>項目</th><th class="text-end">何年後</th><th class="text-end">金額</th><th class="text-end">現在価値</th></tr></thead><tbody>' +
        tr('費用', r.costs.rows) + tr('便益', r.benefits.rows) + '</tbody></table>';
    }
    lines.push('');
    lines.push('純便益 = B − C = ' + fmtInt(r.benefit) + ' − ' + fmtInt(r.cost) + ' = ' + fmtInt(r.netBenefit) + '円');
    if (r.bcr !== null) {
      lines.push('費用便益比 = B ÷ C = ' + fmtInt(r.benefit) + ' ÷ ' + fmtInt(r.cost) + ' = ' + num(r.bcr, 3));
      lines.push('投資収益率 = (B − C) ÷ C × 100 = ' + num(r.roi * 100, 1) + '%');
    }
    h += formula(lines, extra);
    h += copyButton('cba');
    setResult(out, h);

    copyTexts.cba = [
      '【費用便益分析の結果】',
      '費用' + pvNote + '：' + yen(r.cost),
      '便益' + pvNote + '：' + yen(r.benefit),
      '純便益（便益−費用）：' + signed(r.netBenefit, yen),
      '費用便益比（B/C）：' + bcrTxt,
      r.discounted ? '割引率：年' + num(rate * 100, 2) + '%' : '',
      '解釈：' + (r.verdict === 'positive' ? '便益が費用を上回っており、1円の費用に対して約' + bcrTxt + '円の便益が得られる。' : r.verdict === 'negative' ? '費用が便益を上回っており、金銭換算した範囲では費用に見合う便益が得られていない。' : '費用と便益が等しい。')
    ].filter(Boolean).join('\n');

    var ctx = document.getElementById('cbaChart');
    charts.cba = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: ['費用', '便益'],
        datasets: [{ data: [r.cost, r.benefit], backgroundColor: ['rgba(217,83,79,.75)', 'rgba(31,157,107,.75)'], borderRadius: 4, barThickness: 34 }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return yen(c.raw); } } } },
        scales: { x: { beginAtZero: true, ticks: { callback: function (v) { return shortYen(v) + '円'; } } } }
      }
    });
  }

  /* ================================================================
   * 効果の単位まわり（②③共通）
   * ================================================================ */
  function readSetup(prefix) {
    var unit = $('input[name="' + prefix + 'Unit"]:checked').value;
    var unitLabel = $('#' + prefix + 'UnitLabel').value.trim() || '単位';
    var costMode = $('#' + prefix + 'CostMode').value;
    return { unit: unit, unitLabel: unitLabel, costMode: costMode, needPop: unit === 'percent' || costMode === 'perPerson' };
  }

  function effUnit(setup) { return setup.unit === 'custom' ? setup.unitLabel : '人'; }

  function syncUnitUI(prefix) {
    var s = readSetup(prefix);
    var pane = $('#pane-' + prefix);
    $$('[data-show-unit="custom"]', pane).forEach(function (e) { e.hidden = s.unit !== 'custom'; });
    $$('[data-show-unit="percent"]', pane).forEach(function (e) { e.hidden = s.unit !== 'percent'; });
    $$('[data-show-pop]', pane).forEach(function (e) { e.hidden = !s.needPop; });
    var ul = s.unit === 'person' ? '（人）' : s.unit === 'percent' ? '（%）' : '（' + s.unitLabel + '）';
    $$('[data-unit-of="' + prefix + '"]', pane).forEach(function (e) { e.textContent = ul; });
    var wl = $('[data-wtp-label="' + prefix + '"]');
    wl.textContent = '効果1' + effUnit(s) + '分';
    $$('[data-cost-label]', pane).forEach(function (e) {
      e.textContent = s.costMode === 'perPerson' ? '費用（円／対象者1人あたり）' : '費用（円・総額）';
    });
    var pr = $('[data-wtp-presets="' + prefix + '"]');
    var isQaly = s.unit === 'custom' && /QALY/i.test(s.unitLabel);
    pr.hidden = !isQaly;
    if (isQaly && !pr.childElementCount) {
      pr.innerHTML = '<span class="hint me-1 mb-0 align-self-center">日本の基準:</span>' +
        [[5000000, '500万円（標準）'], [7500000, '750万円（抗がん剤等）'], [10000000, '1,000万円']].map(function (p) {
          return '<button type="button" class="btn btn-sm btn-outline-secondary" data-wtp-set="' + prefix + '" data-v="' + p[0] + '">' + p[1] + '</button>';
        }).join('');
    }
  }

  function effectDeltaText(r, digits) {
    if (r.unit === 'percent') return signed(r.deltaEffectNative, function (x) { return num(x, 2) + '%ポイント'; }) + '（= ' + signed(r.deltaEffect, function (x) { return num(x, 1) + '人'; }) + '）';
    return signed(r.deltaEffect, function (x) { return num(x, digits === undefined ? 2 : digits) + r.effectUnit; });
  }

  function effectFormulaLines(r, labelA, labelB, eA, eB) {
    var L = [];
    var u = r.unit === 'percent' ? '%' : r.effectUnit;
    L.push('効果の差 ΔE = ' + labelA + ' − ' + labelB + ' = ' + num(eA, 4) + ' − ' + num(eB, 4) + ' = ' + num(r.deltaEffectNative, 4) + (r.unit === 'percent' ? ' %ポイント' : ' ' + u));
    if (r.unit === 'percent') {
      L.push('人数に換算 = ' + num(r.deltaEffectNative, 4) + ' ÷ 100 × 対象者 ' + fmtInt(r.population) + '人 = ' + num(r.deltaEffect, 2) + '人');
    }
    return L;
  }

  function costFormulaLines(r, setup, rawA, rawB, labelA, labelB) {
    var L = [];
    if (setup.costMode === 'perPerson') {
      L.push('費用の総額 ' + labelA + ' = 1人あたり ' + fmtInt(rawA) + '円 × ' + fmtInt(r.population) + '人 = ' + fmtInt(r.costA) + '円');
      if (labelB) L.push('費用の総額 ' + labelB + ' = 1人あたり ' + fmtInt(rawB) + '円 × ' + fmtInt(r.population) + '人 = ' + fmtInt(r.costB) + '円');
    } else {
      L.push('費用の総額 ' + labelA + ' = ' + fmtInt(r.costA) + '円');
      if (labelB) L.push('費用の総額 ' + labelB + ' = ' + fmtInt(r.costB) + '円');
    }
    return L;
  }

  /* 費用効果平面（横軸: 効果の差、縦軸: 費用の差） */
  var planePlugin = {
    id: 'cePlane',
    beforeDatasetsDraw: function (chart) {
      var ctx = chart.ctx, a = chart.chartArea, x = chart.scales.x, y = chart.scales.y;
      var x0 = x.getPixelForValue(0), y0 = y.getPixelForValue(0);
      ctx.save();
      function fill(x1, y1, x2, y2, c) { ctx.fillStyle = c; ctx.fillRect(x1, y1, x2 - x1, y2 - y1); }
      fill(x0, y0, a.right, a.bottom, 'rgba(31,157,107,.12)');   // 右下: 優位
      fill(a.left, a.top, x0, y0, 'rgba(217,83,79,.10)');        // 左上: 劣位
      fill(x0, a.top, a.right, y0, 'rgba(47,111,219,.06)');      // 右上
      fill(a.left, y0, x0, a.bottom, 'rgba(138,143,152,.08)');   // 左下
      ctx.strokeStyle = '#6b7380'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(a.left, y0); ctx.lineTo(a.right, y0); ctx.moveTo(x0, a.top); ctx.lineTo(x0, a.bottom); ctx.stroke();
      var narrow = (a.right - a.left) < 420;
      var T = narrow
        ? ['効果↑費用↑', '優位', '劣位', '効果↓費用↓']
        : ['効果↑ 費用↑（ICERで判断）', '効果↑ 費用↓（A が優位）', '効果↓ 費用↑（A が劣位）', '効果↓ 費用↓（ICERで判断）'];
      ctx.font = (narrow ? '10px' : '11px') + ' sans-serif'; ctx.fillStyle = '#4a5260';
      ctx.textAlign = 'right'; ctx.textBaseline = 'top';
      ctx.fillText(T[0], a.right - 6, a.top + 6);
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = '#146c43';
      ctx.fillText(T[1], a.right - 6, a.bottom - 6);
      ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillStyle = '#a5322e';
      ctx.fillText(T[2], a.left + 6, a.top + 6);
      ctx.textBaseline = 'bottom'; ctx.fillStyle = '#4a5260';
      ctx.fillText(T[3], a.left + 6, a.bottom - 6);
      ctx.restore();
    },
    afterDatasetsDraw: function (chart, args, opts) {
      var meta = chart.getDatasetMeta(0);
      var ctx = chart.ctx;
      ctx.save();
      ctx.font = 'bold 12px sans-serif';
      ctx.textBaseline = 'middle';
      meta.data.forEach(function (pt, i) {
        var label = (opts.labels || [])[i];
        if (!label) return;
        var right = pt.x < (chart.chartArea.left + chart.chartArea.right) / 2 + 60;
        ctx.textAlign = right ? 'left' : 'right';
        ctx.fillStyle = i === 0 ? '#555b66' : '#1d4e89';
        ctx.fillText(label, pt.x + (right ? 11 : -11), pt.y + (i === 0 ? 14 : 0));
      });
      ctx.restore();
    }
  };

  function renderPlane(key, canvasId, r, labelA, labelB) {
    var dE = r.deltaEffect, dC = r.deltaCost;
    function niceStep(x) {
      var e = Math.pow(10, Math.floor(Math.log10(x))), f = x / e;
      return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e;
    }
    var xr0 = Math.abs(dE) * 1.4 || 1;
    var xs = niceStep(xr0 / 2), xr = xs * Math.ceil(xr0 / xs);
    var yr0 = Math.abs(dC) * 1.4 || (r.wtp ? r.wtp * xr : 1) || 1;
    var ys = niceStep(yr0 / 2), yr = ys * Math.ceil(yr0 / ys);
    var u = r.effectUnit;
    var ds = [
      { label: '方法', data: [{ x: 0, y: 0 }, { x: dE, y: dC }], pointRadius: 8, pointHoverRadius: 9,
        backgroundColor: ['#8a8f98', '#2f6fdb'], borderColor: '#fff', borderWidth: 2, order: 0 },
      { label: '_arrow', data: [{ x: 0, y: 0 }, { x: dE, y: dC }], showLine: true, pointRadius: 0, borderColor: 'rgba(47,111,219,.55)', borderWidth: 2, order: 1 }
    ];
    if (r.wtp) {
      ds.push({ label: '支払意思額のライン（' + shortYen(r.wtp) + '円/' + u + '）　線より下なら費用対効果が良い', data: [{ x: -xr, y: -r.wtp * xr }, { x: xr, y: r.wtp * xr }],
        showLine: true, pointRadius: 0, borderColor: '#d39a00', borderDash: [6, 4], borderWidth: 2, order: 2 });
    }
    charts[key] = new Chart(document.getElementById(canvasId), {
      type: 'scatter',
      data: { datasets: ds },
      plugins: [planePlugin],
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: {
          cePlane: { labels: [labelB, labelA] },
          legend: { display: !!r.wtp, position: 'bottom', labels: { filter: function (it) { return it.datasetIndex === 2; }, boxHeight: 2, font: { size: 11 } } },
          tooltip: {
            filter: function (it) { return it.datasetIndex === 0; },
            callbacks: {
              label: function (c) {
                if (c.dataIndex === 0) return labelB + '（基準: 0, 0）';
                return labelA + '：効果の差 ' + signed(c.raw.x, function (x) { return num(x, 2) + u; }) + '、費用の差 ' + signed(c.raw.y, yen);
              }
            }
          }
        },
        scales: {
          x: { min: -xr, max: xr, title: { display: true, text: '効果の差 ΔE（' + u + '）→ 右ほど効果が高い' }, ticks: { stepSize: xs, autoSkip: false, callback: function (v) { return num(v, 2); } }, grid: { color: 'rgba(0,0,0,.04)' } },
          y: { min: -yr, max: yr, title: { display: true, text: '費用の差 ΔC（円）→ 上ほど高い' }, ticks: { stepSize: ys, callback: function (v) { return shortYen(v); } }, grid: { color: 'rgba(0,0,0,.04)' } }
        }
      }
    });
  }

  /* ================================================================
   * ② 費用対効果分析（1つの事業）
   * ================================================================ */
  function updateCEA() {
    syncUnitUI('cea');
    var s = readSetup('cea');
    var out = $('#ceaResult');
    destroyChart('cea');

    var cost = readNum('ceaCost');
    var eff = readNum('ceaEffect');
    var base = readNum('ceaBaseline', { defaultValue: 0 });
    var wtp = readNum('ceaWtp', { defaultValue: null });
    var pop = readNum('ceaPop');

    var errs = [];
    if (cost.invalid) errs.push('費用が数字として読み取れません。');
    if (eff.invalid) errs.push('「実施した結果」が数字として読み取れません。');
    if (base.invalid) errs.push('「しなかった場合」が数字として読み取れません。');
    if (wtp.invalid) errs.push('支払意思額が数字として読み取れません。');
    if (s.needPop && pop.invalid) errs.push('対象者数が数字として読み取れません。');
    if (errs.length) { out.innerHTML = errorBox(errs); return; }
    if (cost.empty || eff.empty) { out.innerHTML = emptyState(); return; }

    var r = Calc.ceaSingle({
      cost: cost.value, effect: eff.value, baselineEffect: base.value,
      unit: s.unit, unitLabel: s.unitLabel, population: pop.value, costMode: s.costMode, wtp: wtp.value
    });
    if (r.errors.length) { out.innerHTML = errorBox(r.errors, r.warnings); return; }

    var u = r.effectUnit;
    var h = errorBox(null, r.warnings);
    var main = '効果を 1' + u + ' 増やすのに、約 <span class="verdict-big">' + fmtInt(r.icer) + '円</span> かかりました';
    var sub = '';
    if (r.unit === 'percent') sub += '（割合を 1%ポイント上げるのに約 ' + yen(r.icerPerPoint) + '。対象者 ' + fmtInt(r.population) + '人の場合）<br>';
    var kind = 'neutral';
    if (r.wtp !== null) {
      if (r.decision === 'A') { kind = 'good'; sub += '支払意思額（' + yen(r.wtp) + '/' + u + '）<strong>以下</strong>なので、費用対効果は<strong>良い</strong>と判断できます。'; }
      else if (r.decision === 'B') { kind = 'bad'; sub += '支払意思額（' + yen(r.wtp) + '/' + u + '）を<strong>上回る</strong>ため、費用対効果は<strong>良くない</strong>と判断されます。'; }
      else { sub += '支払意思額とちょうど同じです。'; }
    } else {
      sub += 'この金額が高いか安いかは、支払意思額（ステップ4）や他の事業と比べて判断します。';
    }
    h += verdict(kind, '結果', main, sub);

    h += '<div class="kpis">' +
      kpi('事業の費用（総額）', yen(r.costA)) +
      kpi('事業で増えた効果', effectDeltaText(r), '実施 − しなかった場合') +
      kpi('効果1' + u + 'あたりの費用', fmtInt(r.icer) + '円', '小さいほど効率的') +
      (r.nmb !== null ? kpi('純金銭便益（NMB）', signed(r.nmb, yen), 'プラスなら実施する価値あり') : '') +
      '</div>';
    h += '<div class="chart-box plane"><canvas id="ceaPlane" role="img" aria-label="費用効果平面"></canvas></div>';

    var read = [];
    read.push('「効果1' + u + 'あたりの費用」は、値が<strong>小さいほど効率よく効果を上げている</strong>ことを表します。');
    read.push('この数字だけで良し悪しは決まりません。同じ目的の他の事業の値や、支払意思額と比べて判断します。2つの方法を直接比べたいときは「③ 2つの方法を比べる」を使ってください。');
    if (r.baselineEffect === 0) read.push('「事業をしなかった場合」を 0 としています。事業がなくても一定の効果がある（自然に受診する人がいる など）場合は、その値を入れないと費用対効果を良く見せすぎてしまいます。');
    if (r.unit === 'percent') read.push('割合の差（' + num(r.deltaEffectNative, 2) + '%ポイント）に対象者数（' + fmtInt(r.population) + '人）を掛けて、人数（' + num(r.deltaEffect, 1) + '人）に直して計算しています。');
    read.push('グラフの青い点が「事業をしなかった場合」から見た事業の位置です。右上にあるほど「効果も費用も増えた」ことを意味します。');
    h += reading(read);

    var L = costFormulaLines(r, s, cost.value, null, 'C', null);
    L = L.concat(effectFormulaLines(r, '実施', 'しなかった場合', eff.value, r.baselineEffect));
    L.push('効果1' + u + 'あたりの費用 = C ÷ ΔE = ' + fmtInt(r.costA) + ' ÷ ' + num(r.deltaEffect, 4) + ' = ' + fmtInt(r.icer) + '円/' + u);
    if (r.unit === 'percent') L.push('（参考）1%ポイントあたり = ' + fmtInt(r.costA) + ' ÷ ' + num(r.deltaEffectNative, 4) + ' = ' + fmtInt(r.icerPerPoint) + '円');
    if (r.nmb !== null) L.push('純金銭便益 NMB = 支払意思額 × ΔE − C = ' + fmtInt(r.wtp) + ' × ' + num(r.deltaEffect, 4) + ' − ' + fmtInt(r.costA) + ' = ' + fmtInt(r.nmb) + '円');
    h += formula(L);
    h += copyButton('cea');
    setResult(out, h);

    copyTexts.cea = [
      '【費用対効果分析の結果】',
      '費用（総額）：' + yen(r.costA),
      '事業で増えた効果：' + effectDeltaText(r).replace(/^\+/, ''),
      '効果1' + u + 'あたりの費用：' + yen(r.icer),
      r.unit === 'percent' ? '1%ポイントあたりの費用：' + yen(r.icerPerPoint) + '（対象者' + fmtInt(r.population) + '人）' : '',
      r.wtp !== null ? '支払意思額：' + yen(r.wtp) + '/' + u + ' → ' + (r.decision === 'A' ? '費用対効果は良い' : r.decision === 'B' ? '費用対効果は良くない' : '支払意思額と同等') : ''
    ].filter(Boolean).join('\n');

    renderPlane('cea', 'ceaPlane', r, '事業あり', '事業なし');
  }

  /* ================================================================
   * ③ ICER（2つの方法の比較）
   * ================================================================ */
  function updateICER() {
    syncUnitUI('icer');
    var s = readSetup('icer');
    var out = $('#icerResult');
    destroyChart('icer');
    var A = $('#icerNameA').value.trim() || 'A';
    var B = $('#icerNameB').value.trim() || 'B';

    var cA = readNum('icerCostA'), cB = readNum('icerCostB');
    var eA = readNum('icerEffectA'), eB = readNum('icerEffectB');
    var wtp = readNum('icerWtp', { defaultValue: null });
    var pop = readNum('icerPop');
    var errs = [];
    [[cA, 'A の費用'], [cB, 'B の費用'], [eA, 'A の効果'], [eB, 'B の効果'], [wtp, '支払意思額']].forEach(function (p) {
      if (p[0].invalid) errs.push(p[1] + 'が数字として読み取れません。');
    });
    if (s.needPop && pop.invalid) errs.push('対象者数が数字として読み取れません。');
    if (errs.length) { out.innerHTML = errorBox(errs); return; }
    if (cA.empty || cB.empty || eA.empty || eB.empty) { out.innerHTML = emptyState('A と B の費用・効果をすべて入力すると、結果が表示されます。<br>まずは「例を入れてみる」を押してみてください。'); return; }

    var r = Calc.icer({
      costA: cA.value, costB: cB.value, effectA: eA.value, effectB: eB.value,
      unit: s.unit, unitLabel: s.unitLabel, population: pop.value, costMode: s.costMode, wtp: wtp.value
    });
    if (r.errors.length) { out.innerHTML = errorBox(r.errors, r.warnings); return; }

    var u = r.effectUnit;
    var aE = esc(A), bE = esc(B);
    var icerTxt = r.icer === null ? null : fmtInt(Math.abs(r.icer));
    var kind = 'neutral', main = '', sub = '', read = [];
    var wtpTxt = r.wtp !== null ? yen(r.wtp) + '/' + u : '';

    switch (r.quadrant) {
      case 'dominant':
        kind = 'good';
        main = aE + ' の方が効果が高く、費用も' + (r.deltaCost < 0 ? '安く' : '同じで') + '済みます';
        sub = '「' + aE + ' が優位（ドミナント）」です。迷わず ' + aE + ' を選んでよい結果で、ICER を計算する必要はありません。';
        read.push('効果が高くて費用も安い（または同じ）方法は、どんな支払意思額でも選ばれます。');
        read.push('このとき ICER を計算するとマイナスになりますが、マイナスの ICER は「優位」と「劣位」の正反対の両方で起こるため、数字そのものは使いません。');
        break;
      case 'dominated':
        kind = 'bad';
        main = aE + ' は ' + bE + ' より効果が低く、費用も' + (r.deltaCost > 0 ? '高く' : '同じ') + 'なります';
        sub = '「' + aE + ' が劣位（ドミネーテッド）」です。' + bE + ' を続ける方が良い結果です。';
        read.push('効果が低くて費用も高い（または同じ）方法は、どんな支払意思額でも選ばれません。');
        read.push('このとき ICER を計算するとマイナスになりますが、「優位」の場合もマイナスになるため、数字だけで判断するのは誤りです。');
        break;
      case 'NE':
        main = aE + ' にすると、効果を 1' + u + ' 増やすごとに約 <span class="verdict-big">' + icerTxt + '円</span> 多くかかります';
        if (r.wtp === null) sub = '効果も費用も増えるので、' + aE + ' に切り替える価値があるかは<strong>支払意思額</strong>（ステップ3）と比べて決まります。';
        else if (r.decision === 'A') { kind = 'good'; sub = '支払意思額（' + wtpTxt + '）<strong>以下</strong>なので、' + aE + ' に切り替える価値があると判断できます。'; }
        else if (r.decision === 'B') { kind = 'bad'; sub = '支払意思額（' + wtpTxt + '）を<strong>上回る</strong>ため、費用の増加に見合わず、' + bE + ' を続ける方が良いと判断されます。'; }
        else sub = '支払意思額とちょうど同じです。';
        read.push('ICER（' + icerTxt + '円/' + u + '）は「' + bE + ' から ' + aE + ' に切り替えたとき、追加で得られる効果1' + u + 'のために追加で払う金額」です。');
        read.push('ICER が支払意思額より小さければ費用対効果が良い、大きければ悪いと判断します。グラフでは青い点が黄色の点線より下にあれば「良い」です。');
        break;
      case 'SW':
        main = aE + ' にすると費用は ' + yen(-r.deltaCost) + ' 安くなりますが、効果は ' + num(-r.deltaEffect, 2) + u + ' 減ります';
        sub = '効果を 1' + u + ' 失うごとに約 ' + icerTxt + '円 節約できる計算です。';
        if (r.wtp === null) sub += '<br>節約が効果の減少に見合うかは、支払意思額（ステップ3）と比べて決まります。';
        else if (r.decision === 'A') { kind = 'good'; sub += '<br>節約額が支払意思額（' + wtpTxt + '）を<strong>上回る</strong>ので、' + aE + ' を選ぶことも合理的です。'; }
        else if (r.decision === 'B') { kind = 'bad'; sub += '<br>失う効果の価値（支払意思額 ' + wtpTxt + '）の方が大きいので、' + bE + ' を続ける方が良いと判断されます。'; }
        read.push('「安いが効果も下がる」場合、ICER は「効果1' + u + 'を手放す代わりに節約できる金額」を意味します。');
        read.push('この場合は判断の向きが逆になり、ICER が支払意思額より<strong>大きければ</strong> ' + aE + ' を選んでよい、となります。');
        break;
      case 'equalEffectCheaper':
        kind = 'good';
        main = '効果は同じで、' + aE + ' の方が ' + yen(-r.deltaCost) + ' 安く済みます';
        sub = '効果が同じなら安い方を選びます（費用最小化分析）。' + aE + ' を選ぶ結果です。';
        read.push('効果の差が 0 のため ICER は計算できません（0 で割ることになるため）。費用だけを比べます。');
        break;
      case 'equalEffectCostlier':
        kind = 'bad';
        main = '効果は同じで、' + aE + ' の方が ' + yen(r.deltaCost) + ' 高くなります';
        sub = '効果が同じなら安い方を選びます（費用最小化分析）。' + bE + ' を続ける結果です。';
        read.push('効果の差が 0 のため ICER は計算できません（0 で割ることになるため）。費用だけを比べます。');
        break;
      default:
        main = '費用も効果もまったく同じです';
        sub = 'どちらを選んでも、費用対効果の面では差がありません。';
    }
    if (r.unit === 'percent') read.push('割合の差（' + num(r.deltaEffectNative, 2) + '%ポイント）に対象者数（' + fmtInt(r.population) + '人）を掛けて、人数（' + num(r.deltaEffect, 1) + '人）に直して計算しています。');
    if (r.nmb !== null) read.push('純金銭便益（NMB）' + signed(r.nmb, yen) + ' は、効果の差を支払意思額でお金に換算し、費用の差を引いたものです。プラスなら ' + aE + '、マイナスなら ' + bE + ' が良いと判断でき、どの場合でも同じ向きで読めます。');

    var h = errorBox(null, r.warnings);
    h += verdict(kind, '結果', main, sub);
    var icerKpi;
    if (r.quadrant === 'NE' || r.quadrant === 'SW') icerKpi = fmtInt(r.icer) + '円/' + u;
    else if (r.quadrant === 'dominant') icerKpi = '— <small>（' + aE + ' が優位）</small>';
    else if (r.quadrant === 'dominated') icerKpi = '— <small>（' + aE + ' が劣位）</small>';
    else icerKpi = '— <small>（効果の差が0）</small>';
    h += '<div class="kpis">' +
      kpi('費用の差 ΔC（A − B）', signed(r.deltaCost, yen)) +
      kpi('効果の差 ΔE（A − B）', effectDeltaText(r)) +
      kpi('ICER', icerKpi, 'ΔC ÷ ΔE') +
      (r.nmb !== null ? kpi('純金銭便益（NMB）', signed(r.nmb, yen), 'プラスなら ' + aE + ' を選ぶ') : '') +
      '</div>';
    h += '<div class="chart-box plane"><canvas id="icerPlane" role="img" aria-label="費用効果平面"></canvas></div>';
    read.push('グラフは「費用効果平面」です。灰色の点（' + bE + '）を基準に、青い点（' + aE + '）がどこにあるかで判断します。右下（緑）なら ' + aE + ' が優位、左上（赤）なら劣位です。');
    h += reading(read);

    var L = costFormulaLines(r, s, cA.value, cB.value, 'C_A', 'C_B');
    L.push('費用の差 ΔC = C_A − C_B = ' + fmtInt(r.costA) + ' − ' + fmtInt(r.costB) + ' = ' + fmtInt(r.deltaCost) + '円');
    L = L.concat(effectFormulaLines(r, 'E_A', 'E_B', eA.value, eB.value));
    if (r.icer !== null) {
      L.push('ICER = ΔC ÷ ΔE = ' + fmtInt(r.deltaCost) + ' ÷ ' + num(r.deltaEffect, 4) + ' = ' + fmtInt(r.icer) + '円/' + u);
      if (r.quadrant === 'dominant' || r.quadrant === 'dominated') L.push('  ※ ICER がマイナスなので、数値ではなく「' + (r.quadrant === 'dominant' ? '優位' : '劣位') + '」として判断します。');
      if (r.unit === 'percent') L.push('（参考）1%ポイントあたり = ΔC ÷ ' + num(r.deltaEffectNative, 4) + ' = ' + fmtInt(r.icerPerPoint) + '円');
    } else {
      L.push('ICER = ΔC ÷ 0 → 計算できない（効果が同じなので費用だけで比較）');
    }
    if (r.nmb !== null) L.push('純金銭便益 NMB = 支払意思額 × ΔE − ΔC = ' + fmtInt(r.wtp) + ' × ' + num(r.deltaEffect, 4) + ' − ' + fmtInt(r.deltaCost) + ' = ' + fmtInt(r.nmb) + '円');
    h += formula(L);
    h += copyButton('icer');
    setResult(out, h);

    var plain = function (html) { var d = document.createElement('div'); d.innerHTML = html; return d.textContent.replace(/\s+/g, ' ').trim(); };
    copyTexts.icer = [
      '【増分費用効果比（ICER）の結果】',
      'A（' + A + '）：費用 ' + yen(r.costA) + '、効果 ' + num(eA.value, 4) + (r.unit === 'percent' ? '%' : r.effectUnit),
      'B（' + B + '）：費用 ' + yen(r.costB) + '、効果 ' + num(eB.value, 4) + (r.unit === 'percent' ? '%' : r.effectUnit),
      '費用の差 ΔC：' + signed(r.deltaCost, yen),
      '効果の差 ΔE：' + effectDeltaText(r),
      'ICER：' + plain(icerKpi),
      r.wtp !== null ? '支払意思額：' + yen(r.wtp) + '/' + u + '、NMB：' + signed(r.nmb, yen) : '',
      '解釈：' + plain(main) + '。' + plain(sub)
    ].filter(Boolean).join('\n');

    renderPlane('icer', 'icerPlane', r, A, B);
  }

  /* ================================================================
   * 例・クリア・イベント
   * ================================================================ */
  function setVal(id, v) { document.getElementById(id).value = v; }
  function setUnit(prefix, v) { document.getElementById(prefix + 'Unit' + v.charAt(0).toUpperCase() + v.slice(1)).checked = true; }
  function exampleNote(paneId, on) {
    var bar = $('#' + paneId + ' [data-example]').parentNode;
    var n = $('.example-note', bar);
    if (on && !n) { n = document.createElement('span'); n.className = 'example-note hint align-self-center mb-0'; n.textContent = '※ 例の数値は説明用の架空のものです'; bar.appendChild(n); }
    if (!on && n) n.remove();
  }

  var examples = {
    cba: function () {
      $('#cbaCosts tbody').innerHTML = '';
      $('#cbaBenefits tbody').innerHTML = '';
      addRow('cbaCosts', ['保健師の人件費（時給×時間）', '4000', '300']);
      addRow('cbaCosts', ['受診勧奨通知の郵送（1通×通数）', '110', '500']);
      addRow('cbaCosts', ['研修・教材費', '20万', '']);
      addRow('cbaBenefits', ['人工透析への移行を防いだことによる医療費削減（1人×人数）', '500万', '1']);
      addRow('cbaBenefits', ['重症化予防による外来医療費の削減（1人×人数）', '5万', '20']);
      $('#cbaMultiYear').checked = false;
    },
    cea: function () {
      setUnit('cea', 'percent');
      setVal('ceaUnitLabel', '');
      setVal('ceaPop', '5000');
      setVal('ceaCost', '75万');
      $('#ceaCostMode').value = 'total';
      setVal('ceaEffect', '26');
      setVal('ceaBaseline', '20');
      setVal('ceaWtp', '');
    },
    icer: function () {
      setUnit('icer', 'percent');
      setVal('icerUnitLabel', '');
      setVal('icerPop', '1000');
      $('#icerCostMode').value = 'perPerson';
      setVal('icerNameA', 'オンライン保健指導');
      setVal('icerNameB', '対面の保健指導');
      setVal('icerCostA', '18000');
      setVal('icerCostB', '15000');
      setVal('icerEffectA', '35');
      setVal('icerEffectB', '25');
      setVal('icerWtp', '5万');
    }
  };
  var clears = {
    cba: function () {
      $('#cbaCosts tbody').innerHTML = '';
      $('#cbaBenefits tbody').innerHTML = '';
      addRow('cbaCosts'); addRow('cbaBenefits');
      $('#cbaMultiYear').checked = false;
      setVal('cbaRate', '2');
    },
    cea: function () {
      setUnit('cea', 'person');
      ['ceaUnitLabel', 'ceaPop', 'ceaCost', 'ceaEffect', 'ceaBaseline', 'ceaWtp'].forEach(function (id) { setVal(id, ''); });
      $('#ceaCostMode').value = 'total';
    },
    icer: function () {
      setUnit('icer', 'person');
      ['icerUnitLabel', 'icerPop', 'icerNameA', 'icerNameB', 'icerCostA', 'icerCostB', 'icerEffectA', 'icerEffectB', 'icerWtp'].forEach(function (id) { setVal(id, ''); });
      $('#icerCostMode').value = 'total';
    }
  };
  var updaters = { cba: updateCBA, cea: updateCEA, icer: updateICER };

  function refresh(key) { updateParsedHints(); updaters[key](); }

  ['cba', 'cea', 'icer'].forEach(function (key) {
    var pane = document.getElementById('pane-' + key);
    pane.addEventListener('input', function () { refresh(key); });
    pane.addEventListener('change', function () { refresh(key); });
    pane.addEventListener('click', function (e) {
      var t = e.target.closest('button');
      if (!t) return;
      if (t.hasAttribute('data-example')) { examples[key](); exampleNote('pane-' + key, true); refresh(key); }
      else if (t.hasAttribute('data-clear')) { clears[key](); exampleNote('pane-' + key, false); refresh(key); }
      else if (t.hasAttribute('data-add-row')) { addRow(t.getAttribute('data-add-row')); refresh(key); }
      else if (t.hasAttribute('data-del-row')) {
        var tbody = t.closest('tbody');
        t.closest('tr').remove();
        if (!tbody.children.length) addRow(tbody.parentNode.id);
        refresh(key);
      }
      else if (t.hasAttribute('data-wtp-set')) { setVal(key + 'Wtp', t.getAttribute('data-v')); refresh(key); }
      else if (t.hasAttribute('data-copy')) {
        var text = copyTexts[t.getAttribute('data-copy')] || '';
        var done = function () { var o = t.textContent; t.textContent = 'コピーしました'; setTimeout(function () { t.textContent = o; }, 1500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { window.prompt('コピーしてください', text); });
        else window.prompt('コピーしてください', text);
      }
    });
  });

  // 「どの分析を使う？」→ タブ切り替え
  $$('[data-go]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var tab = document.getElementById(btn.getAttribute('data-go'));
      bootstrap.Tab.getOrCreateInstance(tab).show();
      document.getElementById('analysisTab').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  // タブ表示時にグラフの大きさを合わせ直す
  $$('#analysisTab [data-bs-toggle="tab"]').forEach(function (tab) {
    tab.addEventListener('shown.bs.tab', function () { refresh(tab.id.replace('tab-', '')); });
  });

  // 初期化
  addRow('cbaCosts');
  addRow('cbaBenefits');
  refresh('cba'); refresh('cea'); refresh('icer');
})();
