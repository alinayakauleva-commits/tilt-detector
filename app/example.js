// Вымышленный трейдер для кнопки «Пример». Реальных данных здесь нет.
// Сделки строятся детерминированно (фиксированное зерно), поэтому пример
// всегда одинаковый: 214 сделок за 3 месяца в USD.
// В данные заложены все три паттерна: отыгрыш (крупный убыток и сделки
// в первые минуты после него), дни овертрейдинга (много сделок в убыточный день)
// и рост позиции (крупная сделка после трёх прибыльных подряд).

(function (global) {
  'use strict';

  var TOTAL_TRADES = 214;
  var MINUTE = 60 * 1000;

  var INSTRUMENTS = [
    { symbol: 'BTC', price: 64000, step: 0.0001 },
    { symbol: 'ETH', price: 3200, step: 0.001 },
    { symbol: 'SOL', price: 150, step: 0.01 },
    { symbol: 'AAPL', price: 190, step: 1 },
    { symbol: 'TSLA', price: 210, step: 1 },
    { symbol: 'NVDA', price: 120, step: 1 }
  ];

  // Детерминированный генератор случайных чисел (mulberry32).
  function makeRng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function build() {
    var rng = makeRng(20260301);
    var between = function (lo, hi) { return lo + rng() * (hi - lo); };
    var intBetween = function (lo, hi) { return Math.floor(between(lo, hi + 1)); };
    var pick = function (list) { return list[Math.floor(rng() * list.length)]; };
    var round2 = function (x) { return Math.round(x * 100) / 100; };

    // Рабочие дни со 2 марта по 29 мая 2026.
    var days = [];
    for (var d = Date.UTC(2026, 2, 2); d <= Date.UTC(2026, 4, 29); d += 24 * 60 * MINUTE) {
      var wd = new Date(d).getUTCDay();
      if (wd !== 0 && wd !== 6) days.push({ date: d, kind: 'plain', plain: 0 });
    }

    // Особые дни: отыгрыш, овертрейдинг, рост позиции.
    var specials = { revenge: [3, 9, 15, 22, 28, 34, 41, 47, 53, 60], over: [12, 31, 44, 57], growth: [6, 19, 38, 50] };
    Object.keys(specials).forEach(function (kind) {
      specials[kind].forEach(function (i) { days[i].kind = kind; });
    });
    days[specials.over[0]].withRevenge = true;

    // Сколько сделок в особые дни, и сколько остаётся на обычные.
    days.forEach(function (day) {
      if (day.kind === 'revenge') { day.follow = intBetween(1, 3); day.plain = intBetween(0, 1); }
      if (day.kind === 'over') { day.count = intBetween(9, 11); }
      if (day.kind === 'growth') { day.plain = 0; }
      if (day.kind === 'plain') { day.plain = intBetween(2, 3); }
    });
    var specialCount = function (day) {
      if (day.kind === 'revenge') return day.plain + 1 + day.follow;
      if (day.kind === 'over') return day.count;
      if (day.kind === 'growth') return 4;
      return day.plain;
    };
    var total = days.reduce(function (a, day) { return a + specialCount(day); }, 0);
    var plainDays = days.filter(function (day) { return day.kind === 'plain'; });
    while (total !== TOTAL_TRADES) {
      var day = pick(plainDays);
      if (total < TOTAL_TRADES && day.plain < 4) { day.plain++; total++; }
      else if (total > TOTAL_TRADES && day.plain > 1) { day.plain--; total--; }
    }

    var trades = [];
    var clock; // время следующего открытия внутри дня

    function addTrade(opts) {
      var inst = opts.instrument || pick(INSTRUMENTS);
      var price = round2(inst.price * between(0.9, 1.1));
      var notional = opts.notional || between(1000, 2000);
      var quantity = Math.max(inst.step, Math.round(notional / price / inst.step) * inst.step);
      quantity = Number(quantity.toFixed(4));
      var open = clock;
      var close = open + Math.round(opts.hold || between(5, 40)) * MINUTE;
      trades.push({
        id: 'ex-' + (trades.length + 1),
        openTime: open,
        closeTime: close,
        instrument: inst.symbol,
        side: rng() < 0.55 ? 'buy' : 'sell',
        quantity: quantity,
        price: price,
        pnl: round2(opts.pnl),
        currency: 'USD'
      });
      clock = close + Math.round(opts.gap != null ? opts.gap : between(25, 80)) * MINUTE;
    }

    // Обычная сделка: чаще в плюс, убыток не больше 45 $.
    function plainPnl() {
      return rng() < 0.52 ? between(8, 70) : -between(8, 45);
    }

    days.forEach(function (day) {
      clock = day.date + (10 * 60 + intBetween(0, 40)) * MINUTE;
      var i;
      if (day.kind === 'plain') {
        for (i = 0; i < day.plain; i++) addTrade({ pnl: plainPnl() });
      }
      if (day.kind === 'revenge') {
        for (i = 0; i < day.plain; i++) addTrade({ pnl: plainPnl() });
        addTrade({ pnl: -between(95, 170), gap: between(2, 9) });
        for (i = 0; i < day.follow; i++) {
          var last = i === day.follow - 1;
          addTrade({
            pnl: rng() < 0.7 ? -between(10, 45) : between(5, 30),
            hold: between(3, 12),
            gap: last ? between(40, 90) : between(1, 6)
          });
        }
      }
      if (day.kind === 'over') {
        for (i = 0; i < day.count; i++) {
          var opts = { pnl: rng() < 0.35 ? between(5, 35) : -between(8, 45), hold: between(4, 20), gap: between(16, 30) };
          // В одном дне овертрейдинга посреди дня случается и отыгрыш: крупный убыток
          // и сделка через 5 минут. Обе сделки попадают в оба паттерна.
          // Случайные числа уже взяты, поэтому остальные сделки примера не меняются.
          if (day.withRevenge && i === 5) { opts.pnl = -120; opts.gap = 5; }
          addTrade(opts);
        }
      }
      if (day.kind === 'growth') {
        for (i = 0; i < 3; i++) addTrade({ pnl: between(25, 70) });
        addTrade({ notional: between(3500, 5000), pnl: rng() < 0.75 ? -between(20, 45) : between(30, 60) });
      }
    });

    return trades;
  }

  global.TiltExample = { build: build };
})(window);
