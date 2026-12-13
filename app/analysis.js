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
    revengeMinutes: 15,     // M: окно после закрытия крупного убытка
    overtradeDayMultiple: 2, // D: сделок в дне больше обычного в D раз
    growthStreak: 3,         // S: прибыльных сделок подряд до открытия
    growthSizeMultiple: 1.5  // P: позиция больше типичной в P раз
  };

  var DAY = 24 * 60 * MINUTE;

  function median(values) {
    if (values.length === 0) return null;
    var s = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  // Порядок по времени закрытия, не зависящий от порядка строк в файле:
  // при равном времени худший результат идёт позже (убыток обрывает серию прибыльных).
  function byClose(a, b) {
    return a.closeTime - b.closeTime || b.pnl - a.pnl;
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
      .sort(byClose);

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

  // Сделки по дням открытия. Сделки без открытия не входят.
  function tradingDays(trades) {
    var days = new Map();
    trades.forEach(function (t) {
      if (t.openTime == null) return;
      var day = Math.floor(t.openTime / DAY) * DAY;
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(t);
    });
    return days;
  }

  // Обычный торговый день: медиана числа сделок в день, дробная — вверх.
  function usualDay(days) {
    if (days.size < MIN_SAMPLE) return { enough: false, value: null };
    var counts = Array.from(days.values()).map(function (d) { return d.length; });
    return { enough: true, value: Math.ceil(median(counts)) };
  }

  // Овертрейдинг: день с отрицательной суммой, где сделок больше обычного в D раз.
  // «Лишние» сделки — все после первых N по времени открытия, N — обычный день.
  function findOvertrading(trades, base, th) {
    if (!base.usualDay.enough) return { status: 'few-days', occurrences: [] };

    var n = base.usualDay.value;
    var occurrences = [];
    base.days.forEach(function (dayTrades, day) {
      if (dayTrades.length <= n * th.overtradeDayMultiple) return;
      if (sumPnl(dayTrades) >= 0) return;
      var extra = dayTrades.slice().sort(function (a, b) { return a.openTime - b.openTime; }).slice(n);
      occurrences.push({ day: day, dayCount: dayTrades.length, trades: extra, result: sumPnl(extra) });
    });
    occurrences.sort(function (a, b) { return a.day - b.day; });

    return { status: 'ok', occurrences: occurrences };
  }

  function positionSize(t) {
    return Math.abs(t.quantity * t.price);
  }

  // Типичный размер позиции: медиана модуля «объём × цена». Сделки без открытия не входят.
  function typicalSize(trades) {
    var sizes = trades.filter(function (t) { return t.openTime != null; }).map(positionSize);
    if (sizes.length < MIN_SAMPLE) return { enough: false, value: null };
    return { enough: true, value: median(sizes) };
  }

  // Рост позиции: сделка, к открытию которой закрыто S или больше прибыльных подряд
  // (серия по времени закрытия, её обрывает результат ≤ 0), и которая больше
  // типичного размера в P раз.
  function findGrowth(trades, base, th) {
    if (!base.typicalSize.enough) return { status: 'few-trades', occurrences: [] };

    var closed = trades.slice().sort(byClose);
    // winsInRow[i] — сколько прибыльных подряд в конце первых i закрытых сделок.
    var winsInRow = [0];
    closed.forEach(function (t, i) { winsInRow.push(t.pnl > 0 ? winsInRow[i] + 1 : 0); });

    // Сколько сделок закрыто к моменту time (двоичный поиск).
    function closedBy(time) {
      var lo = 0, hi = closed.length;
      while (lo < hi) {
        var mid = (lo + hi) >> 1;
        if (closed[mid].closeTime <= time) lo = mid + 1; else hi = mid;
      }
      return lo;
    }

    var limit = base.typicalSize.value * th.growthSizeMultiple;
    var occurrences = [];
    trades.forEach(function (t) {
      if (t.openTime == null || positionSize(t) <= limit) return;
      var streak = winsInRow[closedBy(t.openTime)];
      if (streak >= th.growthStreak) occurrences.push({ trade: t, streak: streak, trades: [t], result: t.pnl });
    });
    occurrences.sort(function (a, b) { return a.trade.openTime - b.trade.openTime; });

    return { status: 'ok', occurrences: occurrences };
  }

  var PATTERNS = [
    { key: 'revenge', find: findRevenge },
    { key: 'overtrading', find: findOvertrading },
    { key: 'growth', find: findGrowth }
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

  // Разрез «покупки / продажи»: число сделок и результат по валютам.
  // Сделки без направления (в журнале без открытия) — отдельной группой, чтобы
  // числа сделок в сумме сходились с общим.
  function sides(trades) {
    var groups = { buy: { count: 0, sums: {} }, sell: { count: 0, sums: {} }, unknown: { count: 0, sums: {} } };
    trades.forEach(function (t) {
      var g = groups[t.side === 'buy' || t.side === 'sell' ? t.side : 'unknown'];
      g.count++;
      g.sums[t.currency] = (g.sums[t.currency] || 0) + t.pnl;
    });
    return groups;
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
      var days = tradingDays(g.trades);
      var base = {
        typicalLoss: typicalLoss(g.trades),
        typicalSize: typicalSize(g.trades),
        days: days,
        usualDay: usualDay(days)
      };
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
      sides: sides(trades),
      currencies: currencies
    };
  }

  global.TiltAnalysis = {
    DEFAULT_THRESHOLDS: DEFAULT_THRESHOLDS,
    PATTERN_KEYS: PATTERNS.map(function (p) { return p.key; }),
    analyze: analyze
  };
})(window);
