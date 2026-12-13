// Экран рабочей страницы: кнопки и вывод разбора. Сети и хранилищ не трогает.

(function () {
  'use strict';

  var CURRENCY_SIGNS = { USD: '$', EUR: '€', BTC: 'BTC' };

  var PATTERN_VIEW = {
    revenge: { title: 'Отыгрыш', unit: ['раз', 'раза', 'раз'] },
    overtrading: { title: 'Овертрейдинг', unit: ['день', 'дня', 'дней'] },
    growth: { title: 'Рост позиции', unit: ['сделка', 'сделки', 'сделок'] }
  };

  var NOT_ENOUGH = {
    'few-trades': 'мало сделок для сравнения',
    'few-days': 'мало дней для сравнения'
  };

  // «мало … для сравнения», с валютой, если валют несколько.
  function notEnough(status, currency, report) {
    return (report.currencies.length > 1 ? currency + ': ' : '') + NOT_ENOUGH[status];
  }

  var numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

  function plural(n, forms) {
    var n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return forms[0];
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
    return forms[2];
  }

  function money(value, currency) {
    var rounded = Math.round(value * 100) / 100;
    var sign = rounded < 0 ? '−' : rounded > 0 ? '+' : '';
    return sign + numberFormat.format(Math.abs(rounded)) + ' ' + (CURRENCY_SIGNS[currency] || currency);
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function formatDate(ms) {
    var d = new Date(ms);
    return pad(d.getUTCDate()) + '.' + pad(d.getUTCMonth() + 1) + '.' + d.getUTCFullYear();
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function row(label, value, extraClass) {
    var r = el('div', 'result-row' + (extraClass ? ' ' + extraClass : ''));
    r.appendChild(el('span', 'result-label', label));
    r.appendChild(el('span', 'mono result-value', value));
    return r;
  }

  function patternValue(key, report) {
    var view = PATTERN_VIEW[key];
    var count = 0;
    var sums = [];
    var notes = [];
    report.currencies.forEach(function (c) {
      var p = c.patterns[key];
      if (p.status !== 'ok') {
        notes.push(notEnough(p.status, c.currency, report));
        return;
      }
      count += p.occurrences.length;
      sums.push(money(p.result, c.currency));
    });
    if (sums.length === 0) return notes.join(' · ');
    var text = count + ' ' + plural(count, view.unit) + ' · ' + sums.join(' · ');
    return notes.length ? text + ' · ' + notes.join(' · ') : text;
  }

  function render(report, options) {
    var out = document.getElementById('result');
    out.textContent = '';

    if (options.example) out.appendChild(el('p', 'example-note', 'Пример. Данные вымышлены'));

    var meta = report.period
      ? 'Период ' + formatDate(report.period.from) + '–' + formatDate(report.period.to) + ' · '
      : '';
    out.appendChild(el('p', 'mono summary', meta + report.tradeCount + ' ' +
      plural(report.tradeCount, ['сделка', 'сделки', 'сделок'])));

    var losses = report.currencies.map(function (c) {
      return c.base.typicalLoss.enough
        ? money(-c.base.typicalLoss.value, c.currency)
        : notEnough('few-trades', c.currency, report);
    });
    out.appendChild(el('p', 'note', 'Типичный убыток: ' + losses.join(' · ')));

    var card = el('div', 'card result');
    var head = el('div', 'result-row result-head');
    head.appendChild(el('span', null, 'Паттерн'));
    head.appendChild(el('span', null, 'результат этих сделок'));
    card.appendChild(head);

    TiltAnalysis.PATTERN_KEYS.forEach(function (key) {
      card.appendChild(row(PATTERN_VIEW[key].title, patternValue(key, report)));
    });

    var totals = report.currencies.map(function (c) { return money(c.total, c.currency); });
    card.appendChild(row('Итого', totals.join(' · '), 'result-total'));
    out.appendChild(card);
  }

  document.getElementById('example-btn').addEventListener('click', function () {
    var report = TiltAnalysis.analyze(TiltExample.build(), TiltAnalysis.DEFAULT_THRESHOLDS);
    render(report, { example: true });
  });
})();
