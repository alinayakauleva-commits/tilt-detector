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

  var SIDES = {
    buy: 'buy', long: 'buy', b: 'buy', покупка: 'buy', купить: 'buy', лонг: 'buy',
    sell: 'sell', short: 'sell', s: 'sell', продажа: 'sell', продать: 'sell', шорт: 'sell'
  };

  var CURRENCY_ALIASES = { '$': 'USD', '€': 'EUR', '₽': 'RUB' };

  var SPACES = new RegExp('[\\s' + String.fromCharCode(0x00a0, 0x202f) + ']', 'g');
  var MINUS = String.fromCharCode(0x2212);

  function normalizeName(name) {
    return name.toLowerCase().replace(/ё/g, 'е').replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^a-zа-я0-9]/g, '');
  }

  // Какой столбец за какое поле отвечает: { columns: {key: index}, missing: [label] }.
  function matchColumns(headerFields) {
    var names = headerFields.map(normalizeName);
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
    });
    return { columns: columns, missing: missing };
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

  // Одна строка -> сделка или null, если строка сломана.
  function rowTrade(record, columns, dialect) {
    if (record.broken) return null;
    var f = record.fields;
    var get = function (key) { return columns[key] == null ? '' : (f[columns[key]] || ''); };
    var lastNeeded = Math.max.apply(null, Object.keys(columns).map(function (k) { return columns[k]; }));
    if (f.length <= lastNeeded) return null;

    var openTime = parseTime(get('open_time'));
    var closeTime = parseTime(get('close_time'));
    var side = SIDES[get('side').trim().toLowerCase()];
    var quantity = parseNumber(get('quantity'), dialect);
    var price = parseNumber(get('price'), dialect);
    var pnl = parseNumber(get('pnl'), dialect);
    var instrument = get('instrument').trim();
    var currency = parseCurrency(get('currency'));

    if (openTime == null || closeTime == null || closeTime < openTime) return null;
    if (!side || !instrument || currency == null) return null;
    if (quantity == null || quantity === 0 || price == null || price <= 0 || pnl == null) return null;

    return {
      id: 'line-' + record.line,
      openTime: openTime,
      closeTime: closeTime,
      instrument: instrument,
      side: side,
      quantity: Math.abs(quantity),
      price: price,
      pnl: pnl,
      currency: currency
    };
  }

  // Текст файла -> { status: 'ok', format, trades, skipped }
  //              | { status: 'unknown-format', missing: [названия полей] }.
  // skipped — номера сломанных строк файла.
  function read(text) {
    var parsed = TiltCsv.parse(text);
    if (parsed.records.length === 0) return { status: 'unknown-format', missing: [] };

    var match = matchColumns(parsed.records[0].fields);
    if (match.missing.length) return { status: 'unknown-format', missing: match.missing };

    var trades = [];
    var skipped = [];
    parsed.records.slice(1).forEach(function (record) {
      var trade = rowTrade(record, match.columns, parsed.dialect);
      if (trade) trades.push(trade); else skipped.push(record.line);
    });
    return { status: 'ok', format: 'trades', trades: trades, skipped: skipped };
  }

  global.TiltFormats = {
    TEMPLATE_TEXT: TEMPLATE_TEXT,
    read: read
  };
})(window);
