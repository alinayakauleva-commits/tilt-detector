#!/usr/bin/env bash
export LC_ALL=en_US.UTF-8
cd "$(dirname "$0")/.." || exit 1
FAILED=0
ok() { echo "OK   $1"; }
bad() { echo "FAIL $1"; FAILED=1; }
check() { if grep -Eiq -- "$2" index.html 2>/dev/null; then ok "$1"; else bad "$1"; fi; }
check_absent() { if grep -Eiq -- "$2" index.html 2>/dev/null; then bad "$1"; else ok "$1"; fi; }
check_count() { local n; n=$(grep -Eio -- "$2" index.html 2>/dev/null | wc -l); if [ "$n" -ge "$3" ]; then ok "$1"; else bad "$1"; fi; }

check "файл существует и это html"     '<!doctype html>'
check "русский язык"                   '<html lang="ru"'
check "viewport"                       'name="viewport"'
check "og:title"                       'property="og:title"'
check "og:description"                 'property="og:description"'
check "фон #f3f6f8"                    '--bg: *#f3f6f8'
check "акцент #5fd4c4"                 '--accent: *#5fd4c4'
check "контейнер 1120px"               'max-width: *1120px'
check "три колонки на компьютере"      'grid-template-columns: *repeat\(3'
check "брейкпоинт 900px"               'min-width: *900px'
check "брейкпоинт 600px"               'min-width: *600px'
for id in hero patterns how about trust faq cta; do check "секция $id" "<section id=\"$id\""; done
check_absent "нет скриптов"            '<script'
check_absent "нет внешних стилей"      '<link[^>]+stylesheet|@import'
check_absent "нет внешних ресурсов"    '(src|href)="https?:|url\(https?:'

check "заголовок про правила и деньги"  '<h1[^>]*>[^<]*по правилам'
check "кнопка ведёт к призыву"          'href="#cta"[^>]*class="[^"]*btn|class="[^"]*btn[^"]*"[^>]*href="#cta"'
check "для кого: крипта и акции"        'крипт[^<]*акци|акци[^<]*крипт'
check_count "подписи «данные вымышлены»" 'Данные вымышлены' 1

check "паттерн: отыгрыш"                'Отыгрыш'
check "паттерн: овертрейдинг"           '[Оо]вертрейдинг'
check "паттерн: рост позиции"           '[Рр]ост позиции|[Уу]величение позиции'
check "паттерны в сетке из трёх"        'class="[^"]*grid-3'
check "три шага (ol)"                   '<ol'
check "шаг про CSV"                     'CSV'
check_count "подписи «данные вымышлены»" 'Данные вымышлены' 2
check_absent "нет обещания срока в часах" 'за [0-9]+ час'

check "mailto с темой"                  'href="mailto:[^"@]+@[^"?]+\?subject=%D0'
check "в письме есть тело"              'mailto:[^"]*&(amp;)?body='
check "переносы строк в теле"           'mailto:[^"]*%0A'
MAIL_HREF=$(grep -o 'href="mailto:[^"?]*' index.html | head -1 | sed 's/^href="mailto://')
MAIL_TEXT=$(grep -o 'class="mono cta-mail">[^<]*' index.html | head -1 | sed 's/^[^>]*>//')
if [ -n "$MAIL_HREF" ] && [ "$MAIL_HREF" = "$MAIL_TEXT" ]; then ok "адрес в mailto и текстом совпадает"; else bad "адрес в mailto ($MAIL_HREF) и текстом ($MAIL_TEXT) не совпадает"; fi
check_absent "нет заглушки адреса"        'example\.com'
check "тема видна текстом"              'Разбор сделок — Тильт-детектор'
check "первые 10 бесплатно (в призыве)" '<h2>Первые 10 разборов'
check "удаление за 30 дней"             '30 дней'
check "кому не подойдёт"                'не про вас|не подойд'
check "дневник: скоро"                  '[Сс]коро'
check "не инвестрекомендация"           'не инвестиционн'
check "адрес переносится"               'overflow-wrap: *anywhere'
count=$(grep -o "mailto:" index.html | wc -l | tr -d " "); if [ "$count" -eq 1 ]; then ok "ровно один mailto"; else bad "ровно один mailto ($count)"; fi

check "меню разделов"                  '<nav class="nav"'
for id in patterns how about trust faq; do check "пункт меню #$id" "<nav[^>]*>|href=\"#$id\""; done
check "ссылка на демо"                 'href="app/#example"'
check_absent "нет черновых пометок"    '\[ФАКТЫ'
check_absent "нет рабочей почты"       'dzengi'


[ "$FAILED" -eq 0 ] || exit 1
