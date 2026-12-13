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

  function formatDateTime(ms) {
    var d = new Date(ms);
    return formatDate(ms) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  }

  var ratioFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });

  function instruments(trades) {
    var names = [];
    trades.forEach(function (t) { if (names.indexOf(t.instrument) < 0) names.push(t.instrument); });
    return names.length > 3 ? names.slice(0, 3).join(', ') + ' и др.' : names.join(', ');
  }

  // Срабатывание -> { time, when, instrument, result, note } для списка под паттерном.
  // Пояснения — только факты, без советов и оценок.
  var DESCRIBE = {
    revenge: function (o, c) {
      var after = o.trades.slice(1);
      var minutes = Math.round((after[0].openTime - o.trigger.closeTime) / 60000);
      var note = 'через ' + minutes + '\u00a0мин после убытка ' + money(o.trigger.pnl, c.currency);
      if (after.length > 1) note += ', всего ' + after.length + '\u00a0' + plural(after.length, ['сделка', 'сделки', 'сделок']) + ' после него';
      return { time: o.trigger.closeTime, when: formatDateTime(o.trigger.closeTime), instrument: instruments(o.trades), note: note };
    },
    overtrading: function (o, c) {
      return {
        time: o.day, when: formatDate(o.day), instrument: instruments(o.trades),
        note: o.dayCount + '\u00a0' + plural(o.dayCount, ['сделка', 'сделки', 'сделок']) + ' при обычных ' + c.base.usualDay.value +
          ', сверх обычного ' + o.trades.length
      };
    },
    growth: function (o, c) {
      var ratio = Math.abs(o.trade.quantity * o.trade.price) / c.base.typicalSize.value;
      return {
        time: o.trade.openTime, when: formatDateTime(o.trade.openTime), instrument: o.trade.instrument,
        note: 'после ' + o.streak + '\u00a0' + plural(o.streak, ['прибыльной', 'прибыльных', 'прибыльных']) + ' подряд, позиция ×' + ratioFormat.format(ratio)
      };
    }
  };

  function occurrenceItems(key, report) {
    var items = [];
    report.currencies.forEach(function (c) {
      var p = c.patterns[key];
      if (p.status !== 'ok') return;
      p.occurrences.forEach(function (o) {
        var item = DESCRIBE[key](o, c);
        item.result = money(o.result, c.currency);
        items.push(item);
      });
    });
    return items.sort(function (a, b) { return a.time - b.time; });
  }

  // ---------- Пояснения к паттернам ----------

  // «в 2 раза», «в 1,5 раза», «в 5 раз».
  function times(n) {
    var word = n === Math.floor(n) ? plural(n, ['раз', 'раза', 'раз']) : 'раза';
    return 'в ' + thresholdText(n) + '\u00a0' + word;
  }

  // Сумма без знака: «56,01 $» (для порогов, а не результатов).
  function amount(value, currency) {
    return money(Math.abs(value), currency).replace(/^\+/, '');
  }

  // Базовая величина в цифрах, если валюта одна и данных хватает: « — от 56 $».
  function concrete(report, pick) {
    if (report.currencies.length !== 1) return '';
    var value = pick(report.currencies[0]);
    return value == null ? '' : value;
  }

  // Что значит паттерн — простыми словами, на «вы», с текущими порогами.
  // Только определение: без советов и оценок.
  var DEFINE = {
    revenge: function (report) {
      var th = report.thresholds;
      var limit = concrete(report, function (c) {
        return c.base.typicalLoss.enough
          ? ' Сейчас это убыток больше ' + amount(c.base.typicalLoss.value * th.revengeLossMultiple, c.currency) + '.'
          : null;
      });
      return 'Новая сделка в течение ' + th.revengeMinutes + '\u00a0мин после крупного для вас убытка — больше вашего обычного ' +
        times(th.revengeLossMultiple) + '.' + limit;
    },
    overtrading: function (report) {
      var th = report.thresholds;
      var usual = concrete(report, function (c) {
        return c.base.usualDay.enough ? ' (' + c.base.usualDay.value + ')' : null;
      });
      return 'Убыточный день, в котором сделок больше вашего обычного дня' + usual + ' ' + times(th.overtradeDayMultiple) +
        '. Считаются сделки сверх обычного количества.';
    },
    growth: function (report) {
      var th = report.thresholds;
      var size = concrete(report, function (c) {
        return c.base.typicalSize.enough ? ' (' + amount(Math.round(c.base.typicalSize.value), c.currency) + ')' : null;
      });
      return 'Сделка крупнее вашей обычной' + size + ' ' + times(th.growthSizeMultiple) + ' сразу после ' + th.growthStreak +
        ' или больше прибыльных подряд.';
    }
  };

  // Строка паттерна с пояснением; если есть срабатывания — раскрывается в их список.
  function patternBlock(key, report) {
    var items = occurrenceItems(key, report);
    var definition = el('span', 'pattern-def', DEFINE[key](report));
    if (items.length === 0) {
      var plain = el('div', 'pattern pattern-static');
      plain.appendChild(row(PATTERN_VIEW[key].title, patternValue(key, report)));
      plain.appendChild(definition);
      return plain;
    }
    var line = row(PATTERN_VIEW[key].title, patternValue(key, report), null, 'span');

    var details = el('details', 'pattern');
    details.dataset.pattern = key;
    var summary = el('summary');
    summary.appendChild(line);
    summary.appendChild(definition);
    details.appendChild(summary);
    var list = el('ol', 'occurrences');
    items.forEach(function (item) {
      var li = el('li', 'occurrence');
      var head = el('div', 'occurrence-head');
      head.appendChild(el('span', 'mono', item.when + ' · ' + item.instrument));
      head.appendChild(el('span', 'mono occurrence-result', item.result));
      li.appendChild(head);
      li.appendChild(el('div', 'note occurrence-note', item.note));
      list.appendChild(li);
    });
    details.appendChild(list);
    return details;
  }

  // «Покупки: 80 сделок, −120 $ · Продажи: 40 сделок, −390 $» — только на экране.
  function sidesText(report) {
    var parts = [['buy', 'Покупки'], ['sell', 'Продажи'], ['unknown', 'Без направления']]
      .filter(function (s) { return s[0] !== 'unknown' || report.sides.unknown.count > 0; })
      .map(function (s) {
        var g = report.sides[s[0]];
        var sums = Object.keys(g.sums).map(function (cur) { return money(g.sums[cur], cur); });
        return s[1] + ': ' + g.count + '\u00a0' + plural(g.count, ['сделка', 'сделки', 'сделок']) +
          (sums.length ? ', ' + sums.join(', ') : '');
      });
    return parts.join(' · ');
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // tag: 'div' или 'span' (внутри <summary> допустим только строчный элемент).
  function row(label, value, extraClass, tag) {
    var r = el(tag || 'div', 'result-row' + (extraClass ? ' ' + extraClass : ''));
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
    shown = null; // разбора на экране нет — пересчитывать нечего, пороги прячем
    document.getElementById('thresholds').hidden = true;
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
    out.appendChild(el('p', 'mono sides', sidesText(report)));

    var card = el('div', 'card result');
    var head = el('div', 'result-row result-head');
    head.appendChild(el('span', null, 'Паттерн'));
    head.appendChild(el('span', null, 'результат этих сделок'));
    card.appendChild(head);

    TiltAnalysis.PATTERN_KEYS.forEach(function (key) {
      card.appendChild(patternBlock(key, report));
    });

    var totals = report.currencies.map(function (c) { return money(c.total, c.currency); });
    card.appendChild(row('Итого', totals.join(' · '), 'result-total'));
    out.appendChild(card);
    out.appendChild(el('p', 'note result-caption',
      '«Результат этих сделок» — сумма результатов сделок под паттерном со своим знаком. Это не «сколько вы потеряли»: ' +
      'сумма бывает и в плюсе. В «Итого» сделка, попавшая в несколько паттернов, учтена один раз.'));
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

  // ---------- Пороги ----------

  var THRESHOLD_FIELDS = [
    { key: 'revengeLossMultiple', letter: 'K', name: 'Крупный убыток: больше типичного в … раз', integer: false },
    { key: 'revengeMinutes', letter: 'M', name: 'Отыгрыш: новая сделка в течение … мин', integer: true },
    { key: 'overtradeDayMultiple', letter: 'D', name: 'Овертрейдинг: в убыточный день сделок больше обычного в … раз', integer: false },
    { key: 'growthStreak', letter: 'S', name: 'Рост позиции: прибыльных сделок подряд', integer: true },
    { key: 'growthSizeMultiple', letter: 'P', name: 'Рост позиции: позиция больше типичной в … раз', integer: false }
  ];

  var thresholds = Object.assign({}, TiltAnalysis.DEFAULT_THRESHOLDS);
  var shown = null; // { trades, options } — что сейчас на экране, для пересчёта
  var RERENDER_DELAY = 300; // мс после ввода: не перерисовывать и не озвучивать разбор на каждую цифру
  var rerenderTimer = null;

  // Поле порога: верное значение или текст ошибки под ним (виден и на телефоне).
  function setThresholdState(input, field, n) {
    var error = document.getElementById(input.id + '-error');
    input.setAttribute('aria-invalid', n == null ? 'true' : 'false');
    error.textContent = n == null ? (field.integer ? 'Нужно целое число от 1' : 'Нужно число больше 0, например 1,5') : '';
  }

  // «1,5» или «1.5» -> 1.5; null, если порог не подходит.
  function parseThreshold(value, field) {
    var s = value.trim().replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    var n = parseFloat(s);
    if (field.integer ? (n < 1 || n !== Math.floor(n)) : n <= 0) return null;
    return n;
  }

  function thresholdText(n) { return String(n).replace('.', ','); }

  function buildThresholdFields() {
    var box = document.getElementById('threshold-fields');
    THRESHOLD_FIELDS.forEach(function (field) {
      var id = 'threshold-' + field.key;
      var wrap = el('div', 'threshold');
      var label = el('label', 'threshold-name', field.letter + ' · ' + field.name);
      label.htmlFor = id;
      var input = document.createElement('input');
      input.id = id;
      input.type = 'text';
      input.inputMode = field.integer ? 'numeric' : 'decimal';
      input.autocomplete = 'off';
      input.value = thresholdText(thresholds[field.key]);
      input.setAttribute('aria-describedby', id + '-error');
      var error = el('div', 'threshold-error');
      error.id = id + '-error';
      error.setAttribute('aria-live', 'polite');
      input.addEventListener('input', function () {
        var n = parseThreshold(input.value, field);
        setThresholdState(input, field, n);
        if (n == null) return;
        thresholds[field.key] = n;
        clearTimeout(rerenderTimer);
        rerenderTimer = setTimeout(rerender, RERENDER_DELAY);
      });
      wrap.appendChild(label);
      wrap.appendChild(input);
      box.appendChild(wrap);
      box.appendChild(error);
    });
    document.getElementById('thresholds-reset').addEventListener('click', function () {
      thresholds = Object.assign({}, TiltAnalysis.DEFAULT_THRESHOLDS);
      THRESHOLD_FIELDS.forEach(function (field) {
        var input = document.getElementById('threshold-' + field.key);
        input.value = thresholdText(thresholds[field.key]);
        setThresholdState(input, field, thresholds[field.key]);
      });
      clearTimeout(rerenderTimer);
      rerender();
    });
  }

  // Разбор с текущими порогами. Пороги видны, как только на экране есть разбор.
  function show(trades, options) {
    shown = { trades: trades, options: options };
    render(TiltAnalysis.analyze(trades, thresholds), options);
    document.getElementById('thresholds').hidden = false;
  }

  // Пересчёт после смены порога; раскрытые списки остаются раскрытыми.
  function rerender() {
    if (!shown) return;
    var open = Array.prototype.map.call(document.querySelectorAll('details.pattern[open]'),
      function (d) { return d.dataset.pattern; });
    show(shown.trades, shown.options);
    open.forEach(function (key) {
      var d = document.querySelector('details.pattern[data-pattern="' + key + '"]');
      if (d) d.open = true;
    });
  }

  buildThresholdFields();

  function showAccount(file, index) {
    var trades = file.accounts[index].trades;
    if (trades.length === 0) {
      renderMessage(file.accounts.length > 1
        ? 'В этом счёте нет ни одной закрытой сделки.'
        : 'В файле не нашлось ни одной целой сделки. Проверьте файл по шаблону.', file);
      if (file.accounts.length > 1) document.getElementById('result').appendChild(accountPicker(file, index));
      return;
    }
    show(trades, { file: file, accountIndex: index });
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
    show(TiltExample.build(), { example: true });
  });

  document.getElementById('template-btn').addEventListener('click', downloadTemplate);

  // Ссылка «Демо» с лендинга ведёт на app/#example: сразу показываем пример
  if (location.hash === '#example') show(TiltExample.build(), { example: true });
})();
