// Разбор сделок: чистая арифметика, без экрана и без сети.
//
// Сделка: {
//   id, openTime, closeTime,   // мс от эпохи; время из файла читается как UTC, без часовых поясов
//   instrument, side,          // side: 'buy' | 'sell'
//   quantity, price, pnl, currency
// }
// openTime = null у сделки, открытой до начала выгрузки: она входит только в типичный
// убыток, число сделок, период и может начать отыгрыш.

(function (global) {
  'use strict';

  var MINUTE = 60 * 1000;
  var MIN_SAMPLE = 5;

  var DEFAULT_THRESHOLDS = {
    revengeLossMultiple: 2, // K: убыток больше типичного в K раз
    revengeMinutes: 15      // M: окно после закрытия крупного убытка
  };

  function median(values) {
    if (values.length === 0) return null;
    var s = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function sumPnl(trades) {
    return trades.reduce(function (acc, t) { return acc + t.pnl; }, 0);
  }

  // Типичный убыток: медиана модулей результата убыточных сделок.
  function typicalLoss(trades) {
    var losses = trades.filter(function (t) { return t.pnl < 0; })
      .map(function (t) { return -t.pnl; });
    if (losses.length < MIN_SAMPLE) return { enough: false, value: null };
    return { enough: true, value: median(losses) };
  }

  // Отыгрыш: эпизод — крупный убыток и все сделки, открытые после его закрытия
  // не позже чем через M минут. Сделка относится к последнему крупному убытку
  // перед ней и попадает максимум в один эпизод. Если крупный убыток сам открыт
  // в окне предыдущего, он не начинает новый эпизод, а продолжает текущий:
  // сделки после него входят в тот же эпизод.
  function findRevenge(trades, base, th) {
    if (!base.typicalLoss.enough) return { status: 'few-trades', occurrences: [] };

    var limit = base.typicalLoss.value * th.revengeLossMultiple;
    var windowMs = th.revengeMinutes * MINUTE;
    var bigLosses = trades
      .filter(function (t) { return t.pnl < 0 && -t.pnl > limit; })
      .sort(function (a, b) { return a.closeTime - b.closeTime; });

    // Для каждой сделки: крупный убыток, в окно которого она открыта.
    var triggerOf = new Map();
    trades.forEach(function (t) {
      if (t.openTime == null) return;
      var trigger = null;
      for (var i = 0; i < bigLosses.length; i++) {
        var loss = bigLosses[i];
        if (loss.closeTime > t.openTime) break;
        if (loss !== t) trigger = loss;
      }
      if (trigger && t.openTime - trigger.closeTime <= windowMs) triggerOf.set(t, trigger);
    });

    // Начало эпизода: идём по цепочке крупных убытков назад.
    function episodeStart(loss) {
      while (triggerOf.has(loss)) loss = triggerOf.get(loss);
      return loss;
    }

    var episodes = new Map(); // первый крупный убыток эпизода -> сделки после него
    triggerOf.forEach(function (trigger, t) {
      var start = episodeStart(trigger);
      if (!episodes.has(start)) episodes.set(start, []);
      episodes.get(start).push(t);
    });

    var occurrences = bigLosses
      .filter(function (loss) { return episodes.has(loss); })
      .map(function (loss) {
        var after = episodes.get(loss).sort(function (a, b) { return a.openTime - b.openTime; });
        var episode = [loss].concat(after);
        return { trigger: loss, trades: episode, result: sumPnl(episode) };
      });

    return { status: 'ok', occurrences: occurrences };
  }

  var PATTERNS = [
    { key: 'revenge', find: findRevenge }
  ];

  function groupByCurrency(trades) {
    var groups = {};
    var order = [];
    trades.forEach(function (t) {
      if (!groups[t.currency]) { groups[t.currency] = []; order.push(t.currency); }
      groups[t.currency].push(t);
    });
    return order.map(function (c) { return { currency: c, trades: groups[c] }; });
  }

  // Разбор сделок одного счёта.
  function analyze(trades, thresholds) {
    var th = Object.assign({}, DEFAULT_THRESHOLDS, thresholds || {});
    var times = [];
    trades.forEach(function (t) {
      if (t.openTime != null) times.push(t.openTime);
      times.push(t.closeTime);
    });

    var currencies = groupByCurrency(trades).map(function (g) {
      var base = { typicalLoss: typicalLoss(g.trades) };
      var patterns = {};
      PATTERNS.forEach(function (p) {
        var found = p.find(g.trades, base, th);
        found.result = found.occurrences.reduce(function (a, o) { return a + o.result; }, 0);
        patterns[p.key] = found;
      });

      // Итого: каждая сделка под паттернами считается один раз.
      var unique = new Set();
      Object.keys(patterns).forEach(function (k) {
        patterns[k].occurrences.forEach(function (o) {
          o.trades.forEach(function (t) { unique.add(t); });
        });
      });

      return {
        currency: g.currency,
        tradeCount: g.trades.length,
        base: base,
        patterns: patterns,
        total: sumPnl(Array.from(unique))
      };
    });

    return {
      tradeCount: trades.length,
      period: times.length
        ? { from: Math.min.apply(null, times), to: Math.max.apply(null, times) }
        : null,
      thresholds: th,
      currencies: currencies
    };
  }

  global.TiltAnalysis = {
    DEFAULT_THRESHOLDS: DEFAULT_THRESHOLDS,
    PATTERN_KEYS: PATTERNS.map(function (p) { return p.key; }),
    analyze: analyze
  };
})(window);
