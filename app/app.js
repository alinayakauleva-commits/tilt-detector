// Экран рабочей страницы: кнопки и вывод разбора. Сети и хранилищ не трогает.

(function () {
  'use strict';

  var CURRENCY_SIGNS = { USD: '$', EUR: '€', BTC: 'BTC', BYN: 'Br' };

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
    return (report.currencies.length > 1 ? (currency || 'без валюты') + ': ' : '') + NOT_ENOUGH[status];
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
    var amount = sign + numberFormat.format(Math.abs(rounded));
    if (!currency) return amount; // валюта в файле не указана
    return amount + '\u00a0' + (CURRENCY_SIGNS[currency] || currency);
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

  var MAX_LISTED_LINES = 20;

  // «Пропущено 3 строки: 15, 48, 102 · чаще всего не разобралось: направление» — только на экране.
  function skippedText(lines, problem) {
    var listed = lines.slice(0, MAX_LISTED_LINES).join(', ');
    var rest = lines.length - MAX_LISTED_LINES;
    return 'Пропущено ' + lines.length + ' ' + plural(lines.length, ['строка', 'строки', 'строк']) +
      ': ' + listed + (rest > 0 ? ' и ещё ' + rest : '') +
      (problem ? ' · чаще всего не разобралось: ' + problem : '');
  }

  function clearResult() {
    var out = document.getElementById('result');
    out.textContent = '';
    return out;
  }

  function templateLink(text) {
    var link = el('button', 'link-btn', text);
    link.type = 'button';
    link.addEventListener('click', downloadTemplate);
    return link;
  }

  function renderMessage(text, file) {
    var out = clearResult();
    var p = el('p', 'message', text + ' ');
    p.appendChild(templateLink('Скачать шаблон'));
    out.appendChild(p);
    if (file && file.skipped.length) out.appendChild(el('p', 'note mono', skippedText(file.skipped, file.mainProblem)));
  }

  function render(report, options) {
    var out = clearResult();

    if (options.example) out.appendChild(el('p', 'example-note', 'Пример. Данные вымышлены'));
    if (options.file && options.file.skipped.length) {
      out.appendChild(el('p', 'note mono skipped', skippedText(options.file.skipped, options.file.mainProblem)));
    }
    if (options.file && options.file.accounts.length > 1) {
      out.appendChild(accountPicker(options.file, options.accountIndex));
    } else if (options.file && options.file.accounts[0].name) {
      out.appendChild(el('p', 'note', options.file.accounts[0].name));
    }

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

  function downloadTemplate() {
    var blob = new Blob([TiltFormats.TEMPLATE_TEXT], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'tilt-detector-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000); // Safari и Firefox качают не сразу
  }

  // UTF-8, а если файл не в нём (CSV из Excel под Windows) — windows-1251.
  function decode(buffer) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch (e) {
      return new TextDecoder('windows-1251').decode(buffer);
    }
  }

  // «Счёт: [Счёт 1 ▾]» — выбор счёта, если в журнале их несколько.
  function accountPicker(file, selected) {
    var wrap = el('label', 'account-picker', 'Счёт: ');
    var select = document.createElement('select');
    file.accounts.forEach(function (account, i) {
      var option = el('option', null, account.name + ' · ' + account.trades.length + '\u00a0' +
        plural(account.trades.length, ['сделка', 'сделки', 'сделок']));
      option.value = String(i);
      option.selected = i === selected;
      select.appendChild(option);
    });
    select.addEventListener('change', function () {
      showAccount(file, Number(select.value));
      // список перерисован заново — возвращаем на него фокус клавиатуры
      var again = document.querySelector('.account-picker select');
      if (again) again.focus();
    });
    wrap.appendChild(select);
    return wrap;
  }

  function showAccount(file, index) {
    var trades = file.accounts[index].trades;
    if (trades.length === 0) {
      renderMessage(file.accounts.length > 1
        ? 'В этом счёте нет ни одной закрытой сделки.'
        : 'В файле не нашлось ни одной целой сделки. Проверьте файл по шаблону.', file);
      if (file.accounts.length > 1) document.getElementById('result').appendChild(accountPicker(file, index));
      return;
    }
    render(TiltAnalysis.analyze(trades), { file: file, accountIndex: index });
  }

  function showFile(text) {
    var file = TiltFormats.read(text);
    if (file.status === 'unknown-format') {
      var missing = file.missing.length ? ' Не нашла столбцы: ' + file.missing.join(', ') + '.' : '';
      renderMessage('Не узнала формат.' + missing + ' Переименуйте эти столбцы или переложите сделки в шаблон.');
      return;
    }
    if (file.accounts.length === 0) {
      renderMessage('В файле не нашлось ни одной целой сделки. Проверьте файл по шаблону.', file);
      return;
    }
    showAccount(file, 0);
  }

  var fileInput = document.getElementById('file-input');
  fileInput.addEventListener('change', function () {
    var file = fileInput.files[0];
    if (!file) return;
    file.arrayBuffer().then(function (buffer) {
      showFile(decode(buffer));
    }).catch(function () {
      renderMessage('Не получилось прочитать файл. Проверьте его по шаблону.');
    });
    fileInput.value = ''; // тот же файл можно выбрать снова
  });

  document.getElementById('example-btn').addEventListener('click', function () {
    render(TiltAnalysis.analyze(TiltExample.build()), { example: true });
  });

  document.getElementById('template-btn').addEventListener('click', downloadTemplate);
})();
