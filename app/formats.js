// Распознавание формата файла и приведение строк к сделкам.
// Понимает шаблон и похожие выгрузки сделок: столбцы узнаются по знакомым
// названиям, лишние пропускаются. Журнал исполнений добавится отдельно.

(function (global) {
  'use strict';

  var TEMPLATE_COLUMNS = ['open_time', 'close_time', 'instrument', 'side', 'quantity', 'price', 'pnl', 'currency'];

  var TEMPLATE_TEXT = TEMPLATE_COLUMNS.join(',') + '\n' +
    '2026-03-02 10:15,2026-03-02 10:42,BTC,buy,0.02,64000,-35.5,USD\n' +
    '2026-03-02 11:05:30,2026-03-02 11:20:00,AAPL,sell,10,190.25,12.4,USD\n';

  // Знакомые названия столбцов для каждого поля, по приоритету. Сравниваются
  // после normalizeName: без регистра, пробелов, знаков и единиц в скобках.
  // Поля разбираются по порядку, каждое берёт первый слева свободный столбец:
  // так в выгрузке с двумя «Time» и двумя «Price» первые — открытие.
  var FIELDS = [
    { key: 'open_time', label: 'время открытия', required: true,
      names: ['opentime', 'opendate', 'opened', 'openingtime', 'entrytime', 'entrydate', 'timeopen',
        'времяоткрытия', 'датаоткрытия', 'открытие', 'time', 'date', 'datetime', 'время', 'дата'] },
    { key: 'close_time', label: 'время закрытия', required: true,
      names: ['closetime', 'closedate', 'closed', 'closingtime', 'exittime', 'exitdate', 'timeclose',
        'времязакрытия', 'датазакрытия', 'закрытие', 'time', 'date', 'datetime', 'время', 'дата'] },
    { key: 'instrument', label: 'инструмент', required: true,
      names: ['instrument', 'symbol', 'ticker', 'asset', 'pair', 'market', 'contract', 'item', 'security',
        'instrumentsymbol', 'инструмент', 'тикер', 'символ', 'актив', 'бумага'] },
    { key: 'side', label: 'направление', required: true,
      names: ['side', 'direction', 'type', 'action', 'buysell', 'tradetype', 'positiontype',
        'направление', 'тип', 'сторона', 'операция'] },
    { key: 'quantity', label: 'объём', required: true,
      names: ['quantity', 'qty', 'volume', 'size', 'lots', 'lot', 'units', 'объем', 'количество', 'лоты', 'лот'] },
    { key: 'price', label: 'цена открытия', required: true,
      names: ['price', 'openprice', 'entryprice', 'avgprice', 'averageprice', 'avgentryprice',
        'цена', 'ценаоткрытия', 'ценавхода'] },
    { key: 'pnl', label: 'результат', required: true,
      names: ['pnl', 'profit', 'profitloss', 'pl', 'realizedpnl', 'realisedpnl', 'netpnl', 'netprofit',
        'result', 'gain', 'прибыль', 'результат', 'прибыльубыток', 'финрезультат'] },
    { key: 'currency', label: 'валюта', required: false,
      names: ['currency', 'ccy', 'curr', 'accountcurrency', 'валюта'] }
  ];

  var SIDES = Object.assign(Object.create(null), {
    buy: 'buy', long: 'buy', b: 'buy', покупка: 'buy', купить: 'buy', лонг: 'buy',
    sell: 'sell', short: 'sell', s: 'sell', продажа: 'sell', продать: 'sell', шорт: 'sell'
  });

  // «Buy», «BUY LIMIT», «sell stop» -> buy / sell; иначе undefined.
  function parseSide(value) {
    var word = value.trim().toLowerCase().split(/[\s_-]+/)[0];
    return SIDES[word];
  }

  // Валюта из заголовка результата: «Прибыль (USD)», «Profit, EUR».
  function currencyFromHeader(name) {
    var m = /[(\[,\s]([A-Za-z]{3})[)\]]?\s*$/.exec(name.trim());
    return m ? m[1].toUpperCase() : '';
  }

  var CURRENCY_ALIASES = { '$': 'USD', '€': 'EUR', '₽': 'RUB' };

  var SPACES = new RegExp('[\\s' + String.fromCharCode(0x00a0, 0x202f) + ']', 'g');
  var MINUS = String.fromCharCode(0x2212);

  function normalizeName(name) {
    return name.toLowerCase().replace(/ё/g, 'е').replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-zа-я0-9]/g, '');
  }

  // Какой столбец за какое поле отвечает: { columns: {key: index}, missing: [label] }.
  function matchColumns(headerFields) {
    var names = headerFields.map(normalizeName);
    var requiredLast = -1;
    var used = {};
    var columns = {};
    var missing = [];
    FIELDS.forEach(function (field) {
      for (var n = 0; n < field.names.length && columns[field.key] == null; n++) {
        for (var i = 0; i < names.length; i++) {
          if (!used[i] && names[i] === field.names[n]) { columns[field.key] = i; used[i] = true; break; }
        }
      }
      if (columns[field.key] == null && field.required) missing.push(field.label + ' (' + field.key + ')');
      if (columns[field.key] != null && field.required) requiredLast = Math.max(requiredLast, columns[field.key]);
    });
    var fixedCurrency = columns.currency == null && columns.pnl != null
      ? currencyFromHeader(headerFields[columns.pnl]) : '';
    return { columns: columns, missing: missing, requiredLast: requiredLast, fixedCurrency: fixedCurrency };
  }

  // Время из файла как есть, без часовых поясов (храним как UTC).
  // YYYY-MM-DD, YYYY.MM.DD, YYYY/MM/DD или DD.MM.YYYY; затем HH:MM[:SS[.ms]], «T» и «Z» допустимы.
  function parseTime(value) {
    var v = value.trim();
    var y, mo, d, rest;
    var m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(.*)$/.exec(v);
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; rest = m[4]; } else {
      m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(.*)$/.exec(v);
      if (!m) return null;
      d = +m[1]; mo = +m[2]; y = +m[3]; rest = m[4];
    }
    var t = /^[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?Z?$/.exec(rest);
    if (!t) return null;
    var h = +t[1], mi = +t[2], s = t[3] ? +t[3] : 0;
    if (h > 23 || mi > 59 || s > 59) return null;
    var ms = Date.UTC(y, mo - 1, d, h, mi, s);
    var check = new Date(ms);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
    return ms;
  }

  // Число: пробелы-разделители разрядов убираются, «−» считается минусом.
  // В файле с «;» дробная часть пишется через запятую.
  function parseNumber(value, dialect) {
    var s = value.trim().replace(SPACES, '').replace(MINUS, '-');
    if (dialect.decimal === ',') s = s.replace(',', '.');
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s)) return null;
    return parseFloat(s);
  }

  function parseCurrency(value) {
    var v = value.trim();
    if (v === '') return '';
    if (CURRENCY_ALIASES[v]) return CURRENCY_ALIASES[v];
    v = v.toUpperCase();
    return /^[A-Z]{2,6}$/.test(v) ? v : null;
  }

  // Одна строка -> { trade } или { problem }, где problem — что не разобралось.
  function rowTrade(record, match, dialect) {
    var columns = match.columns;
    if (record.broken) return { problem: 'кавычки' };
    var f = record.fields;
    if (f.length <= match.requiredLast) return { problem: 'мало столбцов' };
    var get = function (key) { return columns[key] == null ? '' : (f[columns[key]] || ''); };

    var openTime = parseTime(get('open_time'));
    var closeTime = parseTime(get('close_time'));
    var side = parseSide(get('side'));
    var quantity = parseNumber(get('quantity'), dialect);
    var price = parseNumber(get('price'), dialect);
    var pnl = parseNumber(get('pnl'), dialect);
    var instrument = get('instrument').trim();
    var currency = columns.currency == null ? match.fixedCurrency : parseCurrency(get('currency'));

    if (openTime == null) return { problem: 'время открытия' };
    if (closeTime == null || closeTime < openTime) return { problem: 'время закрытия' };
    if (!side) return { problem: 'направление' };
    if (!instrument) return { problem: 'инструмент' };
    if (quantity == null || quantity === 0) return { problem: 'объём' };
    if (price == null || price <= 0) return { problem: 'цена' };
    if (pnl == null) return { problem: 'результат' };
    if (currency == null) return { problem: 'валюта' };

    return { trade: {
      id: 'line-' + record.line,
      openTime: openTime,
      closeTime: closeTime,
      instrument: instrument,
      side: side,
      quantity: Math.abs(quantity),
      price: price,
      pnl: pnl,
      currency: currency
    } };
  }

  // Текст файла -> { status: 'ok', trades, skipped, mainProblem }
  //              | { status: 'unknown-format', missing: [названия полей] }.
  // skipped — номера сломанных строк файла, mainProblem — что в них чаще всего не разобралось.
  function read(text) {
    var parsed = TiltCsv.parse(text);
    if (parsed.records.length === 0) return { status: 'unknown-format', missing: [] };

    var match = matchColumns(parsed.records[0].fields);
    if (match.missing.length) return { status: 'unknown-format', missing: match.missing };

    var trades = [];
    var skipped = [];
    var problems = {};
    parsed.records.slice(1).forEach(function (record) {
      var row = rowTrade(record, match, parsed.dialect);
      if (row.trade) { trades.push(row.trade); return; }
      skipped.push(record.line);
      problems[row.problem] = (problems[row.problem] || 0) + 1;
    });
    var mainProblem = Object.keys(problems).sort(function (a, b) { return problems[b] - problems[a]; })[0] || null;
    return { status: 'ok', trades: trades, skipped: skipped, mainProblem: mainProblem };
  }

  global.TiltFormats = {
    TEMPLATE_TEXT: TEMPLATE_TEXT,
    read: read
  };
})(window);
