// Распознавание формата файла и приведение строк к сделкам.
// Понимает два вида файлов:
// - сделки: одна строка — одна закрытая сделка (шаблон и похожие выгрузки,
//   столбцы узнаются по знакомым названиям, лишние пропускаются);
// - журнал исполнений: одна строка — событие (открытие, закрытие, правка),
//   открытие и закрытия склеиваются в сделку по id позиции.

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
    if (dialect.decimal === ',' || (dialect.decimal === 'any' && s.indexOf('.') < 0)) s = s.replace(',', '.');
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


  // ---------- Журнал исполнений ----------

  // Столбцы журнала. Встречаются два вида заголовка: «Trade Id … Execution Type …
  // rpl … Timestamp» и «POSITIONID … DIRECTION … RPL … STATUS … EXECTIMESTAMP».
  var JOURNAL_FIELDS = [
    { key: 'id', names: ['tradeid', 'positionid'], required: true },
    { key: 'pnl', names: ['rpl'], required: true },
    { key: 'time', names: ['timestamp', 'exectimestamp', 'executiontimestamp'], required: true },
    { key: 'quantity', names: ['quantity'], required: true },
    { key: 'price', names: ['price'], required: true },
    { key: 'instrument', names: ['instrumentsymbol', 'instrumentname', 'symbol'], required: true },
    { key: 'currency', names: ['currency'], required: true },
    // Событие (OPENED, CLOSED, MODIFIED…) бывает в любом из двух столбцов.
    { key: 'status', names: ['status'] },
    { key: 'executionType', names: ['executiontype'] },
    { key: 'account', names: ['accountid'] },
    // Результат в валюте счёта: если оба столбца есть, весь счёт идёт в одной валюте.
    { key: 'pnlAccount', names: ['rplacc'] },
    { key: 'accountCurrency', names: ['accountcurrency'] },
    { key: 'direction', names: ['direction'] },
    { key: 'takeProfit', names: ['takeprofit'] },
    { key: 'stopLoss', names: ['stoploss'] },
    { key: 'source', names: ['source'] },
    { key: 'closeBy', names: ['closeby'] }
  ];


  function matchJournal(headerFields) {
    var names = headerFields.map(normalizeName);
    var columns = {};
    JOURNAL_FIELDS.forEach(function (field) {
      for (var n = 0; n < field.names.length && columns[field.key] == null; n++) {
        var i = names.indexOf(field.names[n]);
        if (i >= 0) columns[field.key] = i;
      }
    });
    var ok = JOURNAL_FIELDS.every(function (f) { return !f.required || columns[f.key] != null; }) &&
      (columns.status != null || columns.executionType != null);
    return ok ? columns : null;
  }

  // dUSD -> USD, dEUR -> EUR, dBTC -> BTC.
  function journalCurrency(value) {
    return parseCurrency(value.trim().replace(/^d(?=[A-Z]{3,5}$)/, ''));
  }

  // Одна строка журнала -> { event } | { skip: true } | { problem }.
  // Нужны только открытия и закрытия; правки, свопы, дивиденды и прочие события пропускаются молча.
  function journalRow(record, columns, dialect) {
    if (record.broken) return { problem: 'кавычки' };
    var f = record.fields;
    var get = function (key) { return columns[key] == null ? '' : (f[columns[key]] || ''); };
    var type = [get('status'), get('executionType')].map(function (v) { return v.trim().toUpperCase(); })
      .filter(function (v) { return v === 'OPENED' || v === 'CLOSED'; })[0];
    if (!type) return { skip: true };

    // Инструменты одного счёта бывают в разных валютах (USD, EUR). Если в журнале
    // есть результат в валюте счёта, берём его, и весь счёт идёт в одной валюте.
    var inAccountCurrency = columns.pnlAccount != null && columns.accountCurrency != null;
    var id = get('id').trim();
    var time = parseTime(get('time'));
    var quantity = parseNumber(get('quantity'), dialect);
    var price = parseNumber(get('price'), dialect);
    var pnl = type !== 'CLOSED' ? 0 // rpl в открытии — комиссия
      : parseNumber(get(inAccountCurrency ? 'pnlAccount' : 'pnl'), dialect);
    var currency = journalCurrency(get(inAccountCurrency ? 'accountCurrency' : 'currency'));
    var instrument = get('instrument').trim();

    if (!id) return { problem: 'id сделки' };
    if (time == null) return { problem: 'время' };
    if (quantity == null || quantity === 0) return { problem: 'объём' };
    if (price == null || price <= 0) return { problem: 'цена' };
    if (pnl == null) return { problem: 'результат' };
    if (!currency) return { problem: 'валюта' };
    if (!instrument) return { problem: 'инструмент' };

    return { event: {
      type: type, id: id, account: get('account').trim(), time: time,
      quantity: quantity, price: price, pnl: pnl, currency: currency, instrument: instrument,
      direction: parseSide(get('direction')),
      takeProfit: parseNumber(get('takeProfit'), dialect),
      stopLoss: parseNumber(get('stopLoss'), dialect),
      source: get('source').trim().toUpperCase(),
      closeBy: get('closeBy').trim().toUpperCase()
    } };
  }

  // События одной позиции -> сделка или null (без закрытия сделка не учитывается).
  // Из открытия — время, цена, объём, направление; из закрытий — сумма результатов
  // и последнее время. Без открытия (открыта до начала выгрузки) openTime = null.
  function journalTrade(id, events) {
    var opened = events.filter(function (e) { return e.type === 'OPENED'; })
      .sort(function (a, b) { return a.time - b.time; })[0];
    var closes = events.filter(function (e) { return e.type === 'CLOSED'; })
      .sort(function (a, b) { return a.time - b.time; });
    if (closes.length === 0) return null;
    var last = closes[closes.length - 1];
    var side = (opened && opened.direction) || last.direction ||
      (opened ? (opened.quantity > 0 ? 'buy' : 'sell') : null);

    return {
      id: 'position-' + id,
      openTime: opened ? opened.time : null,
      closeTime: last.time,
      instrument: (opened || last).instrument,
      side: side,
      quantity: opened ? Math.abs(opened.quantity) : null,
      price: opened ? opened.price : null,
      pnl: closes.reduce(function (a, e) { return a + e.pnl; }, 0),
      currency: (opened || last).currency,
      // Для будущего паттерна «перестановка тейка или стопа»: в разборе пока не используются.
      takeProfit: last.takeProfit,
      stopLoss: last.stopLoss,
      closedBy: last.source || null
    };
  }

  // Журнал -> счета по порядку появления: «Счёт 1», «Счёт 2». Номера наружу не выходят.
  function readJournal(records, columns, dialect) {
    var accounts = [];
    var byAccount = new Map();
    var skipped = [];
    var problems = {};
    records.forEach(function (record) {
      var row = journalRow(record, columns, dialect);
      if (row.skip) return;
      if (row.problem) {
        skipped.push(record.line);
        problems[row.problem] = (problems[row.problem] || 0) + 1;
        return;
      }
      var e = row.event;
      if (!byAccount.has(e.account)) {
        byAccount.set(e.account, new Map());
        accounts.push(e.account);
      }
      var positions = byAccount.get(e.account);
      if (!positions.has(e.id)) positions.set(e.id, []);
      positions.get(e.id).push(e);
    });

    return {
      status: 'ok',
      format: 'journal',
      accounts: accounts.map(function (account, i) {
        var trades = [];
        byAccount.get(account).forEach(function (events, id) {
          var trade = journalTrade(id, events);
          if (trade) trades.push(trade);
        });
        return { name: 'Счёт ' + (i + 1), trades: trades };
      }),
      skipped: skipped,
      mainProblem: mostCommon(problems)
    };
  }

  function mostCommon(counts) {
    return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0] || null;
  }

  // ---------- Чтение файла ----------

  // Текст файла -> { status: 'ok', format, accounts: [{ name, trades }], skipped, mainProblem }
  //              | { status: 'unknown-format', missing: [названия полей] }.
  // name — «Счёт N» или null, если счёт один и без номера; skipped — номера сломанных
  // строк файла, mainProblem — что в них чаще всего не разобралось.
  function read(text) {
    var parsed = TiltCsv.parse(text);
    if (parsed.records.length === 0) return { status: 'unknown-format', missing: [] };

    var journalColumns = matchJournal(parsed.records[0].fields);
    if (journalColumns) return readJournal(parsed.records.slice(1), journalColumns, parsed.dialect);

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
    return {
      status: 'ok', format: 'trades', accounts: [{ name: null, trades: trades }],
      skipped: skipped, mainProblem: mostCommon(problems)
    };
  }

  global.TiltFormats = {
    TEMPLATE_TEXT: TEMPLATE_TEXT,
    read: read
  };
})(window);
