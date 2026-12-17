/* 画面の操作・結果の表示（計算そのものは calc.js） */
(function () {
  'use strict';

  var Calc = window.CBACalc;
  var charts = {};
  var copyTexts = {};

  var COLOR = { ink: '#1c1c1c', muted: '#777', rule: '#e2e0db', a: '#23495a', b: '#9a958c', pos: '#2b6b4f', neg: '#a2412e', cost: '#9a958c', benefit: '#23495a' };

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
  function yen(n) { return fmtInt(n) + '円'; }
  function yenApprox(n) { var m = approx(n); return m ? '約' + m + '円' : ''; }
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
  function checked(name) { return $('input[name="' + name + '"]:checked').value; }

  /* ---------------- 結果の部品 ---------------- */
  function emptyState(msg) {
    return '<div class="result-empty">' + (msg || '入力すると、ここに結果が表示されます。') + '</div>';
  }
  function errorBox(errors, warnings) {
    var h = '';
    if (errors && errors.length) {
      h += '<div class="alert alert-warning alert-list"><ul class="mb-0 ps-3">' +
        errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></div>';
    }
    if (warnings && warnings.length) {
      h += '<div class="alert alert-info alert-list"><ul class="mb-0 ps-3">' +
        warnings.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></div>';
    }
    return h;
  }
  function header(subject) {
    return '<div class="result-title">結果</div>' + (subject ? '<div class="result-subject">' + esc(subject) + '</div>' : '<div class="mb-3"></div>');
  }
  function headline(kind, main, sub) {
    return '<div class="headline ' + kind + '"><div class="headline-main">' + main + '</div>' + (sub ? '<div class="headline-sub">' + sub + '</div>' : '') + '</div>';
  }
  function metrics(rows) {
    return '<table class="metrics"><tbody>' + rows.filter(Boolean).map(function (r) {
      return '<tr><th>' + r[0] + (r[2] ? '<small>' + r[2] + '</small>' : '') + '</th><td>' + r[1] + (r[3] ? '<small>' + r[3] + '</small>' : '') + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  function reading(paras) {
    return '<div class="reading"><h4>読み方</h4>' + paras.map(function (t) { return '<p>' + t + '</p>'; }).join('') + '</div>';
  }
  function formula(lines, extraHtml) {
    return '<details class="formula"><summary>計算式</summary><div class="eq">' + esc(lines.join('\n')) + '</div>' + (extraHtml || '') + '</details>';
  }
  function copyButton(key) {
    return '<div class="copy-row"><button type="button" class="btn btn-quiet" data-copy="' + key + '">結果を文章でコピー</button></div>';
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

  /* ---------------- 入力欄の下の「= 500,000円」 ---------------- */
  function updateParsedHints() {
    $$('[data-parsed-for]').forEach(function (hint) {
      var el = document.getElementById(hint.getAttribute('data-parsed-for'));
      var raw = el.value.trim();
      var unit = hint.getAttribute('data-unit') || '';
      hint.classList.remove('bad');
      if (raw === '') { hint.textContent = ''; return; }
      var v = Calc.parseNumber(raw);
      if (isNaN(v)) { hint.textContent = '数字として読み取れません'; hint.classList.add('bad'); return; }
      if (String(v) === raw && Math.abs(v) < 10000) { hint.textContent = ''; return; }
      var m = unit === '円' ? approx(v) : null;
      hint.textContent = '= ' + num(v, 4) + unit + (m ? '（約' + m + '円）' : '');
    });
  }

  /* ---------------- 項目表（単価 × 数量） ---------------- */
  var ROW_PH = {
    cbaCosts: ['例: 保健師の人件費', '例: 3500', '例: 60'],
    cbaBenefits: ['例: 医療費の削減', '例: 30万', '例: 2'],
    ceaCostItems: ['例: 郵送料', '例: 85', '例: 8000'],
    icerACostItems: ['例: 人件費', '例: 3500', '例: 360'],
    icerBCostItems: ['例: 人件費', '例: 3500', '例: 400']
  };

  function addRow(tableId, data) {
    data = data || [];
    var ph = ROW_PH[tableId];
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td><input type="text" class="form-control form-control-sm" data-f="name" aria-label="項目" placeholder="' + ph[0] + '"></td>' +
      '<td><input type="text" inputmode="decimal" class="form-control form-control-sm" data-f="unit" aria-label="単価（円）" placeholder="' + ph[1] + '"></td>' +
      '<td><input type="text" inputmode="decimal" class="form-control form-control-sm" data-f="qty" aria-label="数量" placeholder="' + ph[2] + '"></td>' +
      '<td class="year-col"><input type="text" inputmode="numeric" class="form-control form-control-sm" data-f="year" aria-label="何年後" placeholder="0"></td>' +
      '<td class="subtotal text-end"></td>' +
      '<td><button type="button" class="del" data-del-row aria-label="この行を削除">×</button></td>';
    ['name', 'unit', 'qty', 'year'].forEach(function (k, i) { if (data[i] !== undefined) $('[data-f="' + k + '"]', tr).value = data[i]; });
    $('#' + tableId + ' tbody').appendChild(tr);
  }
  function setRows(tableId, rows) {
    $('#' + tableId + ' tbody').innerHTML = '';
    (rows && rows.length ? rows : [[]]).forEach(function (r) { addRow(tableId, r); });
  }

  function readItems(tableId, multiYear) {
    var items = [];
    var errors = [];
    var total = 0;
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
      if (isNaN(y) || y < 0) { yEl.classList.add('is-invalid'); errors.push('「' + label + '」の「何年後」は 0 以上の数字にしてください。'); ok = false; }
      if (!ok) return;
      sub.textContent = fmtInt(u * q);
      total += u * q;
      items.push({ name: name || label, unitAmount: u, quantity: q, year: y });
    });
    var tot = $('[data-total-for="' + tableId + '"]');
    if (tot) tot.innerHTML = items.length ? '合計 <b>' + yen(total) + '</b>' : '';
    return { items: items, errors: errors, total: total };
  }

  /* 費用ブロック（総額 / 内訳） */
  function readCost(p) {
    var mode = checked(p + 'CostMode');
    $$('[data-cost-mode^="' + p + ':"]').forEach(function (el) { el.hidden = el.getAttribute('data-cost-mode') !== p + ':' + mode; });
    if (mode === 'items') {
      var r = readItems(p + 'CostItems', false);
      return { mode: mode, empty: !r.items.length && !r.errors.length, invalid: r.errors.length > 0, errors: r.errors, value: r.total, items: r.items };
    }
    var n = readNum(p + 'Cost');
    return { mode: mode, empty: n.empty, invalid: n.invalid, errors: [], value: n.value, items: null };
  }
  function costExpr(cost) {
    if (cost.mode !== 'items' || !cost.items) return null;
    return cost.items.map(function (x) { return x.quantity === 1 ? fmtInt(x.unitAmount) : fmtInt(x.unitAmount) + '×' + num(x.quantity, 4); }).join(' + ');
  }

  /* ================================================================
   * 費用便益分析
   * ================================================================ */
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
      if (rr.invalid || rr.value < 0 || rr.value > 50) errors.push('割引率は 0〜50 の数字（%）で入力してください。');
      else rate = rr.value / 100;
    }
    var out = $('#cbaResult');
    var name = $('#cbaName').value.trim();
    destroyChart('cba');
    if (errors.length) { setResult(out, errorBox(errors)); return; }
    if (!c.items.length || !b.items.length) { setResult(out, emptyState('費用と便益を入力すると、ここに結果が表示されます。')); return; }

    var r = Calc.cba({ costs: c.items, benefits: b.items, rate: rate });
    if (r.errors.length) { setResult(out, errorBox(r.errors)); return; }

    var pv = r.discounted ? '（現在価値）' : '';
    var bcrTxt = r.bcr === null ? '—' : num(r.bcr, 2);
    var h = header(name);
    if (r.bcr === null) {
      h += headline('pos', '費用をかけずに便益が得られます', '');
    } else if (r.verdict === 'positive') {
      h += headline('pos', '便益が費用を<span class="verdict-word">上回ります</span>',
        '1円の費用に対して <strong>' + bcrTxt + '円</strong> の便益があり、差し引き <strong>' + yen(r.netBenefit) + '</strong> のプラスです。');
    } else if (r.verdict === 'negative') {
      h += headline('neg', '費用が便益を<span class="verdict-word">上回ります</span>',
        '1円の費用に対して便益は <strong>' + bcrTxt + '円</strong> で、差し引き <strong>' + yen(-r.netBenefit) + '</strong> のマイナスです。');
    } else {
      h += headline('', '費用と便益が同じです', '');
    }
    h += metrics([
      ['費用' + pv, yen(r.cost), '', yenApprox(r.cost)],
      ['便益' + pv, yen(r.benefit), '', yenApprox(r.benefit)],
      ['純便益', signed(r.netBenefit, yen), '便益 − 費用'],
      ['費用便益比', bcrTxt, '便益 ÷ 費用'],
      r.roi !== null ? ['投資収益率', signed(r.roi * 100, function (x) { return num(x, 1) + '%'; }), '（便益 − 費用）÷ 費用'] : null
    ]);
    h += '<div class="chart-box bar"><canvas id="cbaChart" role="img" aria-label="費用と便益の比較"></canvas></div>';

    var read = [];
    if (r.bcr !== null) read.push('費用便益比が 1 を超えていれば、かけた費用以上の便益があることを示します。');
    read.push('金額に換算していない効果（生活の質の向上など）は含まれていません。');
    if (r.discounted) read.push('将来の金額は年 ' + num(rate * 100, 2) + '% で割り引いています。');
    h += reading(read);

    var lines = [];
    var sumLine = function (label, rows, total) {
      var parts = rows.map(function (x) { return x.quantity === 1 ? fmtInt(x.unitAmount) : fmtInt(x.unitAmount) + '×' + num(x.quantity, 4); });
      lines.push(label + ' = ' + parts.join(' + ') + ' = ' + yen(total));
    };
    sumLine('費用 C', r.costs.rows, r.costs.nominal);
    sumLine('便益 B', r.benefits.rows, r.benefits.nominal);
    var extra = '';
    if (r.discounted) {
      lines.push('現在価値 = 金額 ÷ (1 + ' + num(rate, 4) + ')^何年後');
      lines.push('費用の現在価値 C = ' + yen(r.cost) + '、便益の現在価値 B = ' + yen(r.benefit));
      var tr = function (kind, rows) {
        return rows.map(function (x) {
          return '<tr><td>' + kind + '</td><td>' + esc(x.name) + '</td><td class="text-end">' + x.year + '</td><td class="text-end">' + fmtInt(x.amount) + '</td><td class="text-end">' + fmtInt(x.pv) + '</td></tr>';
        }).join('');
      };
      extra = '<table class="table table-sm mb-0"><thead><tr><th></th><th>項目</th><th class="text-end">何年後</th><th class="text-end">金額</th><th class="text-end">現在価値</th></tr></thead><tbody>' +
        tr('費用', r.costs.rows) + tr('便益', r.benefits.rows) + '</tbody></table>';
    }
    lines.push('純便益 = B − C = ' + fmtInt(r.benefit) + ' − ' + fmtInt(r.cost) + ' = ' + yen(r.netBenefit));
    if (r.bcr !== null) {
      lines.push('費用便益比 = B ÷ C = ' + fmtInt(r.benefit) + ' ÷ ' + fmtInt(r.cost) + ' = ' + num(r.bcr, 3));
      lines.push('投資収益率 = (B − C) ÷ C × 100 = ' + num(r.roi * 100, 1) + '%');
    }
    h += formula(lines, extra);
    h += copyButton('cba');
    setResult(out, h);

    copyTexts.cba = [
      '【費用便益分析】' + (name ? name : ''),
      '費用' + pv + '：' + yen(r.cost) + '（' + r.costs.rows.map(function (x) { return x.name + ' ' + yen(x.amount); }).join('、') + '）',
      '便益' + pv + '：' + yen(r.benefit) + '（' + r.benefits.rows.map(function (x) { return x.name + ' ' + yen(x.amount); }).join('、') + '）',
      '純便益：' + signed(r.netBenefit, yen),
      '費用便益比：' + bcrTxt,
      r.discounted ? '割引率：年' + num(rate * 100, 2) + '%' : ''
    ].filter(Boolean).join('\n');

    charts.cba = new Chart(document.getElementById('cbaChart'), {
      type: 'bar',
      data: { labels: ['費用', '便益'], datasets: [{ data: [r.cost, r.benefit], backgroundColor: [COLOR.cost, COLOR.benefit], barThickness: 26 }] },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { return yen(c.raw); } } } },
        scales: {
          x: { beginAtZero: true, grid: { color: COLOR.rule }, border: { display: false }, ticks: { color: COLOR.muted, callback: function (v) { return shortYen(v) + '円'; } } },
          y: { grid: { display: false }, border: { color: COLOR.ink }, ticks: { color: COLOR.ink } }
        }
      }
    });
  }

  /* ================================================================
   * 効果の単位まわり（費用対効果・ICER 共通）
   * ================================================================ */
  function readSetup(prefix) {
    var unit = checked(prefix + 'Unit');
    var unitLabel = $('#' + prefix + 'UnitLabel').value.trim() || '単位';
    return { unit: unit, unitLabel: unitLabel, needPop: unit === 'percent' };
  }
  function effUnit(s) { return s.unit === 'custom' ? s.unitLabel : '人'; }

  function syncUnitUI(prefix) {
    var s = readSetup(prefix);
    var pane = $('#pane-' + prefix);
    $$('[data-show-unit="custom"]', pane).forEach(function (e) { e.hidden = s.unit !== 'custom'; });
    $$('[data-show-pop]', pane).forEach(function (e) { e.hidden = !s.needPop; });
    var ul = s.unit === 'person' ? '（人）' : s.unit === 'percent' ? '（%）' : '（' + s.unitLabel + '）';
    $$('[data-unit-of="' + prefix + '"]', pane).forEach(function (e) { e.textContent = ul; });
    $('[data-wtp-label="' + prefix + '"]').textContent = '効果1' + effUnit(s) + '分';

    var pr = $('[data-wtp-presets="' + prefix + '"]');
    var isQaly = s.unit === 'custom' && /QALY/i.test(s.unitLabel);
    pr.hidden = !isQaly;
    if (isQaly && !pr.childElementCount) {
      pr.innerHTML = '<span>日本の費用対効果評価の基準:</span>' +
        [[5000000, '500万円'], [7500000, '750万円（抗がん剤等）'], [10000000, '1,000万円']].map(function (p) {
          return '<button type="button" data-wtp-set="' + prefix + '" data-v="' + p[0] + '">' + p[1] + '</button>';
        }).join('');
    }
    return s;
  }

  function syncEffectLabels(s) {
    var L;
    if (s.unit === 'person') L = { baseline: '現状の人数', after: '改善後に見込まれる人数', delta: '改善によって増える人数' };
    else if (s.unit === 'percent') L = { baseline: '現状の割合（%）', after: '改善後に見込まれる割合（%）', delta: '改善によって上がる割合（%ポイント）' };
    else L = { baseline: '現状の値（' + s.unitLabel + '）', after: '改善後に見込まれる値（' + s.unitLabel + '）', delta: '改善によって増える分（' + s.unitLabel + '）' };
    $$('#pane-cea [data-eff-label]').forEach(function (e) { e.textContent = L[e.getAttribute('data-eff-label')]; });
    var mode = checked('ceaEffMode');
    $$('#pane-cea [data-eff-mode]').forEach(function (e) { e.hidden = e.getAttribute('data-eff-mode') !== mode; });
    return mode;
  }

  function effectDeltaText(r) {
    if (r.unit === 'percent') return signed(r.deltaEffectNative, function (x) { return num(x, 2) + '%ポイント'; }) + '<small>' + signed(r.deltaEffect, function (x) { return num(x, 1) + '人'; }) + '（対象者 ' + fmtInt(r.population) + '人）</small>';
    return signed(r.deltaEffect, function (x) { return num(x, 2) + r.effectUnit; });
  }
  function plainText(html) { var d = document.createElement('div'); d.innerHTML = html; return d.textContent.replace(/\s+/g, ' ').trim(); }

  /* 費用効果平面 */
  var planePlugin = {
    id: 'cePlane',
    beforeDatasetsDraw: function (chart) {
      var ctx = chart.ctx, a = chart.chartArea, x = chart.scales.x, y = chart.scales.y;
      var x0 = x.getPixelForValue(0), y0 = y.getPixelForValue(0);
      ctx.save();
      ctx.fillStyle = 'rgba(43,107,79,.06)'; ctx.fillRect(x0, y0, a.right - x0, a.bottom - y0);
      ctx.fillStyle = 'rgba(162,65,46,.05)'; ctx.fillRect(a.left, a.top, x0 - a.left, y0 - a.top);
      ctx.strokeStyle = COLOR.ink; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(a.left, y0); ctx.lineTo(a.right, y0); ctx.moveTo(x0, a.top); ctx.lineTo(x0, a.bottom); ctx.stroke();
      var narrow = (a.right - a.left) < 420;
      var T = narrow ? ['効果↑費用↑', '効果↑費用↓', '効果↓費用↑', '効果↓費用↓']
        : ['効果が増え、費用も増える', '効果が増え、費用が減る', '効果が減り、費用が増える', '効果が減り、費用も減る'];
      ctx.font = (narrow ? '10px' : '11px') + ' sans-serif'; ctx.fillStyle = COLOR.muted;
      ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText(T[0], a.right - 6, a.top + 6);
      ctx.textBaseline = 'bottom'; ctx.fillText(T[1], a.right - 6, a.bottom - 6);
      ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(T[2], a.left + 6, a.top + 6);
      ctx.textBaseline = 'bottom'; ctx.fillText(T[3], a.left + 6, a.bottom - 6);
      ctx.restore();
    },
    afterDatasetsDraw: function (chart, args, opts) {
      var meta = chart.getDatasetMeta(0), ctx = chart.ctx;
      ctx.save();
      ctx.font = '12px sans-serif'; ctx.textBaseline = 'middle';
      meta.data.forEach(function (pt, i) {
        var label = (opts.labels || [])[i];
        if (!label) return;
        var right = pt.x < (chart.chartArea.left + chart.chartArea.right) / 2 + 60;
        ctx.textAlign = right ? 'left' : 'right';
        ctx.fillStyle = i === 0 ? COLOR.muted : COLOR.ink;
        ctx.fillText(label, pt.x + (right ? 10 : -10), pt.y + (i === 0 ? 14 : 0));
      });
      ctx.restore();
    }
  };

  function niceStep(x) {
    var e = Math.pow(10, Math.floor(Math.log10(x))), f = x / e;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e;
  }

  function renderPlane(key, canvasId, r, labelA, labelB) {
    var dE = r.deltaEffect, dC = r.deltaCost, u = r.effectUnit;
    var xr0 = Math.abs(dE) * 1.4 || 1;
    var xs = niceStep(xr0 / 2), xr = xs * Math.ceil(xr0 / xs);
    var yr0 = Math.abs(dC) * 1.4 || (r.wtp ? r.wtp * xr : 1) || 1;
    var ys = niceStep(yr0 / 2), yr = ys * Math.ceil(yr0 / ys);
    var ds = [
      { data: [{ x: 0, y: 0 }, { x: dE, y: dC }], pointRadius: [5, 6], pointHoverRadius: 7, backgroundColor: [COLOR.b, COLOR.a], borderWidth: 0, order: 0 },
      { data: [{ x: 0, y: 0 }, { x: dE, y: dC }], showLine: true, pointRadius: 0, borderColor: 'rgba(35,73,90,.45)', borderWidth: 1.5, order: 1 }
    ];
    if (r.wtp) {
      ds.push({ label: '支払意思額 ' + shortYen(r.wtp) + '円/' + u + '（線より下なら費用対効果が良い）', data: [{ x: -xr, y: -r.wtp * xr }, { x: xr, y: r.wtp * xr }],
        showLine: true, pointRadius: 0, borderColor: COLOR.ink, borderDash: [4, 4], borderWidth: 1, order: 2 });
    }
    var axis = function (min, max, step, title, fmt) {
      return { min: min, max: max, title: { display: true, text: title, color: COLOR.muted, font: { size: 11 } },
        ticks: { stepSize: step, autoSkip: false, color: COLOR.muted, font: { size: 11 }, callback: fmt }, grid: { color: 'rgba(0,0,0,.04)' }, border: { display: false } };
    };
    charts[key] = new Chart(document.getElementById(canvasId), {
      type: 'scatter',
      data: { datasets: ds },
      plugins: [planePlugin],
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: {
          cePlane: { labels: [labelB, labelA] },
          legend: { display: !!r.wtp, position: 'bottom', labels: { filter: function (it) { return it.datasetIndex === 2; }, boxHeight: 1, boxWidth: 24, color: COLOR.muted, font: { size: 11 } } },
          tooltip: {
            filter: function (it) { return it.datasetIndex === 0; },
            callbacks: {
              label: function (c) {
                if (c.dataIndex === 0) return labelB;
                return labelA + '：効果 ' + signed(c.raw.x, function (x) { return num(x, 2) + u; }) + '、費用 ' + signed(c.raw.y, yen);
              }
            }
          }
        },
        scales: {
          x: axis(-xr, xr, xs, '効果の差（' + u + '）', function (v) { return num(v, 2); }),
          y: axis(-yr, yr, ys, '費用の差（円）', function (v) { return shortYen(v); })
        }
      }
    });
  }

  /* ================================================================
   * 費用対効果分析（改善案1つ）
   * ================================================================ */
  function updateCEA() {
    var s = syncUnitUI('cea');
    var effMode = syncEffectLabels(s);
    var out = $('#ceaResult');
    var name = $('#ceaName').value.trim();
    destroyChart('cea');

    var cost = readCost('cea');
    var wtp = readNum('ceaWtp', { defaultValue: null });
    var pop = readNum('ceaPop');
    var after, base;
    if (effMode === 'delta') {
      after = readNum('ceaDelta'); base = { empty: false, value: 0 };
    } else {
      after = readNum('ceaEffect'); base = readNum('ceaBaseline');
    }

    var errs = cost.errors.slice();
    if (cost.mode === 'total' && cost.invalid) errs.push('費用が数字として読み取れません。');
    if (after.invalid || base.invalid) errs.push('効果が数字として読み取れません。');
    if (wtp.invalid) errs.push('支払意思額が数字として読み取れません。');
    if (s.needPop && pop.invalid) errs.push('対象者数が数字として読み取れません。');
    if (errs.length) { setResult(out, errorBox(errs)); return; }
    if (cost.empty || after.empty || base.empty) { setResult(out, emptyState('費用と効果を入力すると、ここに結果が表示されます。')); return; }

    var r = Calc.ceaSingle({
      cost: cost.value, effect: after.value, baselineEffect: base.value,
      unit: s.unit, unitLabel: s.unitLabel, population: pop.value, costMode: 'total', wtp: wtp.value
    });
    if (r.errors.length) { setResult(out, errorBox(r.errors, r.warnings)); return; }

    var u = r.effectUnit;
    var kind = '', sub = '';
    if (r.unit === 'percent') sub += '割合を 1%ポイント上げるのにかかる費用は <strong>' + yen(r.icerPerPoint) + '</strong> です。';
    if (r.wtp !== null) {
      if (r.decision === 'A') { kind = 'pos'; sub += (sub ? '<br>' : '') + '支払意思額（' + yen(r.wtp) + '/' + u + '）以下のため、費用対効果は<span class="verdict-word">良い</span>と判断できます。'; }
      else if (r.decision === 'B') { kind = 'neg'; sub += (sub ? '<br>' : '') + '支払意思額（' + yen(r.wtp) + '/' + u + '）を上回るため、費用対効果は<span class="verdict-word">良くない</span>と判断されます。'; }
      else sub += (sub ? '<br>' : '') + '支払意思額と同じです。';
    }
    var h = errorBox(null, r.warnings) + header(name);
    h += headline(kind, '効果を 1' + u + ' 増やすのに<br><span class="figure">' + yen(r.icer) + '</span>', sub);
    h += metrics([
      ['改善案にかかる費用', yen(r.costA), '', yenApprox(r.costA)],
      ['増える効果', effectDeltaText(r)],
      ['効果1' + u + 'あたりの費用', yen(r.icer)],
      r.nmb !== null ? ['純金銭便益', signed(r.nmb, yen), '支払意思額 × 増える効果 − 費用'] : null
    ]);
    h += '<div class="chart-box plane"><canvas id="ceaPlane" role="img" aria-label="費用効果平面"></canvas></div>';

    var read = ['効果1' + u + 'あたりの費用が小さいほど、少ない費用で効果を上げられることを示します。同じ目的の他の事業や、支払意思額と比べて判断します。'];
    if (r.unit === 'percent') read.push('割合の差 ' + num(r.deltaEffectNative, 2) + '%ポイントは、対象者 ' + fmtInt(r.population) + '人のうち ' + num(r.deltaEffect, 1) + '人にあたります。');
    h += reading(read);

    var L = [];
    var ce = costExpr(cost);
    L.push('費用 C = ' + (ce ? ce + ' = ' : '') + yen(r.costA));
    if (effMode === 'delta') L.push('増える効果 ΔE = ' + num(r.deltaEffectNative, 4) + (r.unit === 'percent' ? ' %ポイント' : ' ' + u));
    else L.push('増える効果 ΔE = 改善後 − 現状 = ' + num(after.value, 4) + ' − ' + num(base.value, 4) + ' = ' + num(r.deltaEffectNative, 4) + (r.unit === 'percent' ? ' %ポイント' : ' ' + u));
    if (r.unit === 'percent') L.push('人数に換算 = ' + num(r.deltaEffectNative, 4) + ' ÷ 100 × ' + fmtInt(r.population) + '人 = ' + num(r.deltaEffect, 2) + '人');
    L.push('効果1' + u + 'あたりの費用 = C ÷ ΔE = ' + fmtInt(r.costA) + ' ÷ ' + num(r.deltaEffect, 4) + ' = ' + yen(r.icer));
    if (r.unit === 'percent') L.push('1%ポイントあたりの費用 = ' + fmtInt(r.costA) + ' ÷ ' + num(r.deltaEffectNative, 4) + ' = ' + yen(r.icerPerPoint));
    if (r.nmb !== null) L.push('純金銭便益 = ' + fmtInt(r.wtp) + ' × ' + num(r.deltaEffect, 4) + ' − ' + fmtInt(r.costA) + ' = ' + yen(r.nmb));
    h += formula(L);
    h += copyButton('cea');
    setResult(out, h);

    copyTexts.cea = [
      '【費用対効果分析】' + (name ? name : ''),
      '改善案にかかる費用：' + yen(r.costA) + (cost.items ? '（' + cost.items.map(function (x) { return x.name + ' ' + yen(x.unitAmount * x.quantity); }).join('、') + '）' : ''),
      '増える効果：' + plainText(effectDeltaText(r)),
      '効果1' + u + 'あたりの費用：' + yen(r.icer),
      r.unit === 'percent' ? '1%ポイントあたりの費用：' + yen(r.icerPerPoint) : '',
      r.wtp !== null ? '支払意思額 ' + yen(r.wtp) + '/' + u + ' と比べて：' + (r.decision === 'A' ? '費用対効果は良い' : r.decision === 'B' ? '費用対効果は良くない' : '同等') : ''
    ].filter(Boolean).join('\n');

    renderPlane('cea', 'ceaPlane', r, '改善後', '現状');
  }

  /* ================================================================
   * 2つのやり方の比較（ICER）
   * ================================================================ */
  function updateICER() {
    var s = syncUnitUI('icer');
    var out = $('#icerResult');
    destroyChart('icer');
    var A = $('#icerNameA').value.trim() || '改善案（A）';
    var B = $('#icerNameB').value.trim() || '今のやり方（B）';

    var cA = readCost('icerA'), cB = readCost('icerB');
    var eA = readNum('icerEffectA'), eB = readNum('icerEffectB');
    var wtp = readNum('icerWtp', { defaultValue: null });
    var pop = readNum('icerPop');
    var errs = cA.errors.concat(cB.errors);
    if (cA.mode === 'total' && cA.invalid) errs.push('A の費用が数字として読み取れません。');
    if (cB.mode === 'total' && cB.invalid) errs.push('B の費用が数字として読み取れません。');
    if (eA.invalid || eB.invalid) errs.push('効果が数字として読み取れません。');
    if (wtp.invalid) errs.push('支払意思額が数字として読み取れません。');
    if (s.needPop && pop.invalid) errs.push('対象者数が数字として読み取れません。');
    if (errs.length) { setResult(out, errorBox(errs)); return; }
    if (cA.empty || cB.empty || eA.empty || eB.empty) { setResult(out, emptyState('A と B の費用・効果を入力すると、ここに結果が表示されます。')); return; }

    var r = Calc.icer({
      costA: cA.value, costB: cB.value, effectA: eA.value, effectB: eB.value,
      unit: s.unit, unitLabel: s.unitLabel, population: pop.value, costMode: 'total', wtp: wtp.value
    });
    if (r.errors.length) { setResult(out, errorBox(r.errors, r.warnings)); return; }

    var u = r.effectUnit, aE = esc(A), bE = esc(B);
    var wtpTxt = r.wtp !== null ? yen(r.wtp) + '/' + u : '';
    var kind = '', main = '', sub = '', read = [];
    switch (r.quadrant) {
      case 'dominant':
        kind = 'pos';
        main = aE + ' の方が効果が高く、費用も' + (r.deltaCost < 0 ? '安くなります' : '変わりません');
        sub = aE + ' を<span class="verdict-word">選ぶべき</span>結果です（' + aE + ' が優位）。';
        read.push('効果が高く費用が安い（または同じ）やり方は、支払意思額にかかわらず選ばれます。');
        break;
      case 'dominated':
        kind = 'neg';
        main = aE + ' の方が効果が低く、費用も' + (r.deltaCost > 0 ? '高くなります' : '変わりません');
        sub = bE + ' を<span class="verdict-word">続ける方がよい</span>結果です（' + aE + ' が劣位）。';
        read.push('効果が低く費用が高い（または同じ）やり方は、支払意思額にかかわらず選ばれません。');
        break;
      case 'NE':
        main = '効果を 1' + u + ' 増やすごとに<br><span class="figure">' + yen(r.icer) + '</span> 追加でかかります';
        if (r.wtp === null) sub = '切り替える価値があるかは、支払意思額と比べて判断します。';
        else if (r.decision === 'A') { kind = 'pos'; sub = '支払意思額（' + wtpTxt + '）以下のため、' + aE + ' に<span class="verdict-word">切り替える価値があります</span>。'; }
        else if (r.decision === 'B') { kind = 'neg'; sub = '支払意思額（' + wtpTxt + '）を上回るため、' + bE + ' を<span class="verdict-word">続ける方がよい</span>と判断されます。'; }
        else sub = '支払意思額と同じです。';
        read.push('ICER は、' + bE + ' から ' + aE + ' に切り替えたとき、効果1' + u + 'を増やすために追加でかかる費用です。支払意思額より小さければ費用対効果が良いと判断します。');
        break;
      case 'SW':
        main = aE + ' にすると費用は ' + yen(-r.deltaCost) + ' 減り、効果は ' + num(-r.deltaEffect, 2) + u + ' 減ります';
        sub = '効果1' + u + 'あたり ' + yen(r.icer) + ' の節約です。';
        if (r.wtp !== null && r.decision === 'A') { kind = 'pos'; sub += '支払意思額（' + wtpTxt + '）を上回る節約のため、' + aE + ' を選ぶことも考えられます。'; }
        else if (r.wtp !== null && r.decision === 'B') { kind = 'neg'; sub += '支払意思額（' + wtpTxt + '）に届かないため、' + bE + ' を<span class="verdict-word">続ける方がよい</span>と判断されます。'; }
        read.push('費用も効果も減る場合は、節約できる額が、失う効果の価値（支払意思額）より大きいときに ' + aE + ' を選びます。');
        break;
      case 'equalEffectCheaper':
        kind = 'pos';
        main = '効果は同じで、' + aE + ' の方が ' + yen(-r.deltaCost) + ' 安くなります';
        sub = '効果が同じなら、安い ' + aE + ' を選びます。';
        break;
      case 'equalEffectCostlier':
        kind = 'neg';
        main = '効果は同じで、' + aE + ' の方が ' + yen(r.deltaCost) + ' 高くなります';
        sub = '効果が同じなら、安い ' + bE + ' を選びます。';
        break;
      default:
        main = '費用も効果も同じです';
    }
    if (r.unit === 'percent') read.push('割合の差 ' + num(r.deltaEffectNative, 2) + '%ポイントは、対象者 ' + fmtInt(r.population) + '人のうち ' + num(Math.abs(r.deltaEffect), 1) + '人にあたります。');

    var icerTxt;
    if (r.quadrant === 'NE' || r.quadrant === 'SW') icerTxt = yen(r.icer) + '/' + u;
    else if (r.quadrant === 'dominant') icerTxt = '— <small>A が優位</small>';
    else if (r.quadrant === 'dominated') icerTxt = '— <small>A が劣位</small>';
    else icerTxt = '—';

    var h = errorBox(null, r.warnings) + header(A + ' と ' + B + ' の比較');
    h += headline(kind, main, sub);
    h += metrics([
      ['費用', yen(r.costA) + ' / ' + yen(r.costB), 'A / B'],
      ['費用の差', signed(r.deltaCost, yen), 'A − B'],
      ['効果の差', effectDeltaText(r), 'A − B'],
      ['ICER', icerTxt, '費用の差 ÷ 効果の差'],
      r.nmb !== null ? ['純金銭便益', signed(r.nmb, yen), '支払意思額 × 効果の差 − 費用の差。プラスなら A'] : null
    ]);
    h += '<div class="chart-box plane"><canvas id="icerPlane" role="img" aria-label="費用効果平面"></canvas></div>';
    if (read.length) h += reading(read);

    var L = [];
    var ceA = costExpr(cA), ceB = costExpr(cB);
    L.push('費用 C_A = ' + (ceA ? ceA + ' = ' : '') + yen(r.costA));
    L.push('費用 C_B = ' + (ceB ? ceB + ' = ' : '') + yen(r.costB));
    L.push('費用の差 ΔC = C_A − C_B = ' + yen(r.deltaCost));
    L.push('効果の差 ΔE = ' + num(eA.value, 4) + ' − ' + num(eB.value, 4) + ' = ' + num(r.deltaEffectNative, 4) + (r.unit === 'percent' ? ' %ポイント' : ' ' + u));
    if (r.unit === 'percent') L.push('人数に換算 = ' + num(r.deltaEffectNative, 4) + ' ÷ 100 × ' + fmtInt(r.population) + '人 = ' + num(r.deltaEffect, 2) + '人');
    if (r.icer !== null) L.push('ICER = ΔC ÷ ΔE = ' + fmtInt(r.deltaCost) + ' ÷ ' + num(r.deltaEffect, 4) + ' = ' + yen(r.icer) + '/' + u);
    if (r.nmb !== null) L.push('純金銭便益 = ' + fmtInt(r.wtp) + ' × ' + num(r.deltaEffect, 4) + ' − ' + fmtInt(r.deltaCost) + ' = ' + yen(r.nmb));
    h += formula(L);
    h += copyButton('icer');
    setResult(out, h);

    copyTexts.icer = [
      '【2つのやり方の比較（ICER）】',
      'A ' + A + '：費用 ' + yen(r.costA) + '、効果 ' + num(eA.value, 4) + (r.unit === 'percent' ? '%' : u),
      'B ' + B + '：費用 ' + yen(r.costB) + '、効果 ' + num(eB.value, 4) + (r.unit === 'percent' ? '%' : u),
      '費用の差：' + signed(r.deltaCost, yen) + '、効果の差：' + plainText(effectDeltaText(r)),
      'ICER：' + plainText(icerTxt),
      r.wtp !== null ? '支払意思額：' + yen(r.wtp) + '/' + u + '、純金銭便益：' + signed(r.nmb, yen) : '',
      '結果：' + plainText(main) + '。' + plainText(sub)
    ].filter(Boolean).join('\n');

    renderPlane('icer', 'icerPlane', r, 'A', 'B');
  }

  /* ================================================================
   * 業務の例（数値は架空）
   * ================================================================ */
  function setVal(id, v) { document.getElementById(id).value = v; }
  function setRadio(name, value) { $('input[name="' + name + '"][value="' + value + '"]').checked = true; }

  var templates = {
    cancer: {
      tab: 'cea',
      note: 'がん検診の例：受診勧奨はがきをデザイン委託して見直し、大腸がん検診の受診率を 22% から 25% に上げる想定です。',
      fill: function () {
        setVal('ceaName', '大腸がん検診 受診勧奨はがきの見直し');
        setRadio('ceaUnit', 'percent'); setVal('ceaPop', '8000');
        setRadio('ceaCostMode', 'items');
        setRows('ceaCostItems', [['はがきのデザイン委託', '10万', '1'], ['はがきの印刷', '15', '8000'], ['郵送料', '85', '8000']]);
        setRadio('ceaEffMode', 'levels'); setVal('ceaBaseline', '22'); setVal('ceaEffect', '25');
      }
    },
    maternal: {
      tab: 'cea',
      note: '母子保健の例：乳幼児健診の未受診者に保健師が電話・訪問でフォローし、受診につながる人を 30人から 55人に増やす想定です。',
      fill: function () {
        setVal('ceaName', '乳幼児健診 未受診者フォローの強化');
        setRadio('ceaUnit', 'person');
        setRadio('ceaCostMode', 'items');
        setRows('ceaCostItems', [['保健師の人件費（時給×時間）', '3500', '120'], ['訪問の交通費（1回×回数）', '500', '80']]);
        setRadio('ceaEffMode', 'levels'); setVal('ceaBaseline', '30'); setVal('ceaEffect', '55');
      }
    },
    adult: {
      tab: 'icer',
      note: '成人保健の例：特定保健指導（対象者 200人）を対面のみからオンライン併用に変え、改善者の割合が 24% から 32% になる想定です。',
      fill: function () {
        setRadio('icerUnit', 'percent'); setVal('icerPop', '200');
        setVal('icerNameA', 'オンライン併用'); setVal('icerNameB', '対面のみ');
        setRadio('icerACostMode', 'items'); setRadio('icerBCostMode', 'items');
        setRows('icerACostItems', [['保健師の人件費', '3500', '360'], ['オンライン面談システム', '30万', '1'], ['教材', '300', '200']]);
        setRows('icerBCostItems', [['保健師の人件費', '3500', '400'], ['会場使用料', '5000', '20'], ['教材', '300', '200']]);
        setVal('icerEffectA', '32'); setVal('icerEffectB', '24');
        setVal('icerWtp', '3万');
      }
    },
    education: {
      tab: 'cba',
      note: '健康教育の例：糖尿病予防教室（全6回・40人）を開催し、2人の発症を防ぐことで医療費が削減される想定です。',
      fill: function () {
        setVal('cbaName', '糖尿病予防教室');
        setRows('cbaCosts', [['講師謝金（1回×回数）', '1万', '6'], ['保健師の人件費（時給×時間）', '3500', '60'], ['会場使用料（1回×回数）', '5000', '6'], ['教材・印刷（1人×人数）', '500', '40']]);
        setRows('cbaBenefits', [['発症予防による医療費の削減（1人の年間医療費×人数）', '30万', '2']]);
        $('#cbaMultiYear').checked = false;
      }
    }
  };

  var clears = {
    cba: function () {
      setVal('cbaName', '');
      setRows('cbaCosts'); setRows('cbaBenefits');
      $('#cbaMultiYear').checked = false; setVal('cbaRate', '2');
    },
    cea: function () {
      setRadio('ceaUnit', 'person'); setRadio('ceaCostMode', 'total'); setRadio('ceaEffMode', 'levels');
      ['ceaName', 'ceaUnitLabel', 'ceaPop', 'ceaCost', 'ceaEffect', 'ceaBaseline', 'ceaDelta', 'ceaWtp'].forEach(function (id) { setVal(id, ''); });
      setRows('ceaCostItems');
    },
    icer: function () {
      setRadio('icerUnit', 'person'); setRadio('icerACostMode', 'total'); setRadio('icerBCostMode', 'total');
      ['icerUnitLabel', 'icerPop', 'icerNameA', 'icerNameB', 'icerACost', 'icerBCost', 'icerEffectA', 'icerEffectB', 'icerWtp'].forEach(function (id) { setVal(id, ''); });
      setRows('icerACostItems'); setRows('icerBCostItems');
    }
  };
  var updaters = { cba: updateCBA, cea: updateCEA, icer: updateICER };

  function refresh(key) { updateParsedHints(); updaters[key](); }
  function setNote(key, text) {
    var n = $('#pane-' + key + ' [data-loaded-note]');
    n.textContent = text ? text + '（数値は架空）' : '';
    n.hidden = !text;
  }
  function showTab(key) {
    bootstrap.Tab.getOrCreateInstance(document.getElementById('tab-' + key)).show();
    document.getElementById('analysisTab').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  ['cba', 'cea', 'icer'].forEach(function (key) {
    var pane = document.getElementById('pane-' + key);
    pane.addEventListener('input', function () { refresh(key); });
    pane.addEventListener('change', function () { refresh(key); });
    pane.addEventListener('click', function (e) {
      var t = e.target.closest('button');
      if (!t) return;
      if (t.hasAttribute('data-clear')) { clears[key](); setNote(key, ''); refresh(key); }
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

  $$('[data-template]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var t = templates[btn.getAttribute('data-template')];
      clears[t.tab]();
      t.fill();
      setNote(t.tab, t.note);
      showTab(t.tab);
      refresh(t.tab);
    });
  });
  $$('[data-go]').forEach(function (btn) {
    btn.addEventListener('click', function () { showTab(btn.getAttribute('data-go').replace('tab-', '')); });
  });
  $$('#analysisTab [data-bs-toggle="tab"]').forEach(function (tab) {
    tab.addEventListener('shown.bs.tab', function () { refresh(tab.id.replace('tab-', '')); });
  });

  // 初期化
  ['cbaCosts', 'cbaBenefits', 'ceaCostItems', 'icerACostItems', 'icerBCostItems'].forEach(function (id) { addRow(id); });
  refresh('cba'); refresh('cea'); refresh('icer');
})();
