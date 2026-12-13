// Чтение CSV: вид файла по строке заголовка, кавычки, номера строк.
// Без экрана и без сети.

(function (global) {
  'use strict';

  // Табуляция в заголовке — таблица, скопированная или сохранённая как текст:
  // дробная часть через точку или запятую. «;» — файл из Excel или Numbers
  // с русскими настройками: запятая в дробях. Иначе — запятая и точка.
  function detectDialect(headerLine) {
    if (headerLine.indexOf('\t') >= 0) return { delimiter: '\t', decimal: 'any' };
    return headerLine.indexOf(';') >= 0
      ? { delimiter: ';', decimal: ',' }
      : { delimiter: ',', decimal: '.' };
  }

  // Возвращает { dialect, records: [{ line, fields, broken }] }.
  // line — номер строки файла, с которой начинается запись (заголовок — строка 1).
  // broken — запись с незакрытой кавычкой.
  function parse(text) {
    text = text.replace(/^﻿/, '').replace(/\s+$/, '');
    var firstBreak = text.search(/\r?\n/);
    var dialect = detectDialect(firstBreak < 0 ? text : text.slice(0, firstBreak));
    var delimiter = dialect.delimiter;

    var records = [];
    var fields = [];
    var field = '';
    var inQuotes = false;
    var line = 1;
    var recordLine = 1;

    function endRecord(broken) {
      fields.push(field);
      records.push({ line: recordLine, fields: fields, broken: !!broken });
      fields = [];
      field = '';
    }

    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
        } else {
          if (c === '\n') line++;
          field += c;
        }
      } else if (c === '"' && field.trim() === '') {
        field = ''; // пробелы перед открывающей кавычкой не входят в поле
        inQuotes = true;
      } else if (c === delimiter) {
        fields.push(field);
        field = '';
      } else if (c === '\n') {
        endRecord(false);
        line++;
        recordLine = line;
      } else if (c !== '\r') {
        field += c;
      }
    }
    if (text.length > 0) endRecord(inQuotes);

    return { dialect: dialect, records: records };
  }

  global.TiltCsv = { parse: parse };
})(window);
