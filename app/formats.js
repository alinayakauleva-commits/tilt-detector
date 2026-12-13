// Распознавание формата файла и приведение строк к сделкам.
// Сейчас понимает шаблон; журнал исполнений добавится отдельно.

(function (global) {
  'use strict';

  var TEMPLATE_COLUMNS = ['open_time', 'close_time', 'instrument', 'side', 'quantity', 'price', 'pnl', 'currency'];

  var TEMPLATE_TEXT = TEMPLATE_COLUMNS.join(',') + '\n' +
    '2026-03-02 10:15,2026-03-02 10:42,BTC,buy,0.02,64000,-35.5,USD\n' +
    '2026-03-02 11:05:30,2026-03-02 11:20:00,AAPL,sell,10,190.25,12.4,USD\n';

  // Время YYYY-MM-DD HH:MM[:SS] как есть, без часовых поясов (храним как UTC).
  function parseTime(value) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], s = m[6] ? +m[6] : 0;
    var ms = Date.UTC(y, mo - 1, d, h, mi, s);
    var check = new Date(ms);
    if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
    return ms;
  }

  // Число: пробелы-разделители разрядов убираются, «−» считается минусом.
  // В файле с «;» дробная часть пишется через запятую.
  function parseNumber(value, dialect) {
    var s = value.trim().replace(/[\s  ]/g, '').replace(/^−/, '-');
    if (dialect.decimal === ',') s = s.replace(',', '.');
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s)) return null;
    return parseFloat(s);
  }

  function normalizeHeader(fields) {
    return fields.map(function (f) { return f.trim().toLowerCase(); });
  }

  function isTemplate(header) {
    return TEMPLATE_COLUMNS.every(function (c) { return header.indexOf(c) >= 0; });
  }

  // Одна строка шаблона -> сделка или null, если строка сломана.
  function templateTrade(record, columns, dialect) {
    if (record.broken) return null;
    var f = record.fields;
    var extra = f.slice(columns.length);
    if (f.length < columns.length || extra.some(function (x) { return x.trim() !== ''; })) return null;

    var get = function (name) { return f[columns.indexOf(name)]; };
    var openTime = parseTime(get('open_time'));
    var closeTime = parseTime(get('close_time'));
    var side = get('side').trim().toLowerCase();
    var quantity = parseNumber(get('quantity'), dialect);
    var price = parseNumber(get('price'), dialect);
    var pnl = parseNumber(get('pnl'), dialect);
    var instrument = get('instrument').trim();
    var currency = get('currency').trim().toUpperCase();

    if (openTime == null || closeTime == null || closeTime < openTime) return null;
    if (side !== 'buy' && side !== 'sell') return null;
    if (quantity == null || quantity === 0 || price == null || price <= 0 || pnl == null) return null;
    if (!instrument || !/^[A-Z]{2,6}$/.test(currency)) return null;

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

  // Текст файла -> { status: 'ok', format, trades, skipped } | { status: 'unknown-format' }.
  // skipped — номера сломанных строк файла.
  function read(text) {
    var parsed = TiltCsv.parse(text);
    if (parsed.records.length === 0) return { status: 'unknown-format' };

    var header = normalizeHeader(parsed.records[0].fields);
    if (!isTemplate(header)) return { status: 'unknown-format' };

    var trades = [];
    var skipped = [];
    parsed.records.slice(1).forEach(function (record) {
      var trade = templateTrade(record, header, parsed.dialect);
      if (trade) trades.push(trade); else skipped.push(record.line);
    });
    return { status: 'ok', format: 'template', trades: trades, skipped: skipped };
  }

  global.TiltFormats = {
    TEMPLATE_TEXT: TEMPLATE_TEXT,
    read: read
  };
})(window);
