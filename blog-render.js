/* ═══════════════════════════════════════════════════════
   420 BEANS — blog-render.js
   Shared, dependency-free Markdown subset renderer for the journal.

   Used by:
     • blog.html  — short text preview for the article cards
     • post.html  — full article body

   Safety rules:
     • The whole input is HTML-escaped first; no raw markup survives.
     • Link/image URLs are validated before they become attributes,
       so javascript:/data: targets degrade to plain text.
   Supported Markdown: fenced code, headings, lists, blockquotes,
   pipe tables, horizontal rules, inline code, bold, italic,
   links and images. Anything else stays as escaped text.
═══════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BlogRender = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var BR = '<br>';

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Only absolute http(s), relative (root-, path-, bare, anchor) and
  // fragments are allowed; any explicitly named scheme (mailto:, javascript:,
  // data:, vbscript:, …) and protocol-relative //host are rejected.
  function safeUrl(value) {
    var v = String(value == null ? '' : value).trim();
    if (!v) return '';
    if (/^https?:\/\//i.test(v)) return v;
    if (v.slice(0, 2) === '//') return '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return '';
    return v;
  }

  function inline(text) {
    var codes = [];
    var out = escapeHtml(text);

    // Inline code is pulled out first so its content is never treated as markup.
    out = out.replace(/`([^`]+)`/g, function (_m, code) {
      codes.push(code);
      return '\u0000' + (codes.length - 1) + '\u0000';
    });

    // Images before links: the image syntax contains the link syntax.
    out = out.replace(/!\[([^\]]*)\]\(\s*([^)\s]+)\s*\)/g, function (_m, alt, url) {
      var src = safeUrl(url);
      if (!src) return alt;
      return '<img src="' + escapeHtml(src) + '" alt="' + alt + '" loading="lazy">';
    });

    out = out.replace(/\[([^\]]+)\]\(\s*([^)\s]+)\s*\)/g, function (_m, label, url) {
      var href = safeUrl(url);
      if (!href) return label;
      var external = /^https?:\/\//i.test(href);
      return '<a href="' + escapeHtml(href) + '"' +
        (external ? ' target="_blank" rel="noopener noreferrer"' : '') +
        '>' + label + '</a>';
    });

    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    out = out.replace(/(^|[\s(])_([^_\n]+)_/g, '$1<em>$2</em>');

    out = out.replace(/\u0000(\d+)\u0000/g, function (_m, index) {
      return '<code>' + codes[Number(index)] + '</code>';
    });

    return out;
  }

  var RE_FENCE = /^\s*(```+|~~~+)\s*([\w-]*)\s*$/;
  var RE_HEADING = /^(#{1,6})\s+(.*)$/;
  var RE_UL = /^\s*[-*+]\s+(.*)$/;
  var RE_OL = /^\s*\d+[.)]\s+(.*)$/;
  var RE_HR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
  var RE_QUOTE = /^\s*>\s?(.*)$/;
  var RE_TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

  function splitRow(line) {
    var s = String(line).trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
    return s.split('|').map(function (cell) { return cell.trim(); });
  }

  // The article already renders its own <h1>, so content headings start at h2.
  function headingLevel(hashes) {
    if (hashes <= 2) return 2;
    if (hashes === 3) return 3;
    return 4;
  }

  // Comparison key for duplicate heading detection:
  // lowercase + no whitespace + no punctuation.
  function normalizeHeading(value) {
    var s = String(value == null ? '' : value);
    try { s = s.normalize('NFKC'); } catch (_) {}
    // Strip inline Markdown markers as well as ordinary punctuation.
    s = s.replace(/[`*_~[\]]/g, '');
    s = s.toLowerCase();
    try { s = s.replace(/[\s\p{P}]+/gu, ''); } catch (_) { s = s.replace(/[\s.,;:!?'"“”‘’()\[\]{}—–\-_]+/g, ''); }
    return s;
  }

  function render(raw, opts) {
    var text = String(raw == null ? '' : raw).replace(/\r\n/g, '\n').replace(/\t/g, '    ');
    var lines = text.split('\n');
    var out = [];
    var para = [];
    var listType = null;

    // If the article already begins with a heading equal to its title, don't
    // repeat it inside the body. Only the FIRST block is considered; matching
    // headings anywhere else (and different first headings) are preserved.
    var articleTitle = opts && opts.articleTitle ? String(opts.articleTitle) : '';
    var titleKey = normalizeHeading(articleTitle);
    if (titleKey) {
      for (var leading = 0; leading < lines.length; leading++) {
        if (!lines[leading].trim()) continue;
        var firstHeading = RE_HEADING.exec(lines[leading]);
        if (firstHeading && normalizeHeading(firstHeading[2]) === titleKey) lines.splice(leading, 1);
        break;   // stop after the first meaningful block either way
      }
    }

    function flushPara() {
      if (para.length) {
        out.push('<p>' + inline(para.join(BR)) + '</p>');
        para = [];
      }
    }
    function closeList() {
      if (listType) {
        out.push('</' + listType + '>');
        listType = null;
      }
    }
    function openList(type) {
      if (listType !== type) {
        closeList();
        listType = type;
        out.push('<' + type + '>');
      }
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var trimmed = line.trim();

      if (!trimmed) { flushPara(); closeList(); continue; }

      var fence = RE_FENCE.exec(line);
      if (fence) {
        flushPara(); closeList();
        var marker = fence[1].charAt(0);
        var lang = fence[2] || '';
        var closing = new RegExp('^\\s*' + marker + '{3,}\\s*$');
        var code = [];
        i++;
        while (i < lines.length && !closing.test(lines[i])) { code.push(lines[i]); i++; }
        var cls = lang ? ' class="language-' + escapeHtml(lang) + '"' : '';
        out.push('<pre><code' + cls + '>' + escapeHtml(code.join('\n')) + '</code></pre>');
        continue;
      }

      if (RE_HR.test(line)) { flushPara(); closeList(); out.push('<hr>'); continue; }

      var heading = RE_HEADING.exec(line);
      if (heading) {
        flushPara(); closeList();
        var level = headingLevel(heading[1].length);
        out.push('<h' + level + '>' + inline(heading[2].trim()) + '</h' + level + '>');
        continue;
      }

      // Pipe table: a header row followed by a |---|---| separator row.
      if (trimmed.indexOf('|') !== -1 && i + 1 < lines.length &&
          RE_TABLE_SEP.test(lines[i + 1]) && lines[i + 1].indexOf('-') !== -1) {
        flushPara(); closeList();
        var head = splitRow(trimmed);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') !== -1) {
          rows.push(splitRow(lines[i]));
          i++;
        }
        i--;
        var table = '<div class="table-wrap"><table><thead><tr>';
        head.forEach(function (cell) { table += '<th>' + inline(cell) + '</th>'; });
        table += '</tr></thead><tbody>';
        rows.forEach(function (row) {
          table += '<tr>';
          for (var c = 0; c < head.length; c++) table += '<td>' + inline(row[c] || '') + '</td>';
          table += '</tr>';
        });
        table += '</tbody></table></div>';
        out.push(table);
        continue;
      }

      var quote = RE_QUOTE.exec(line);
      if (quote) {
        flushPara(); closeList();
        var quoted = [quote[1]];
        while (i + 1 < lines.length && RE_QUOTE.test(lines[i + 1])) {
          i++;
          quoted.push(RE_QUOTE.exec(lines[i])[1]);
        }
        out.push('<blockquote><p>' + inline(quoted.join(BR)) + '</p></blockquote>');
        continue;
      }

      var bullet = RE_UL.exec(line);
      if (bullet) {
        flushPara(); openList('ul');
        out.push('<li>' + inline(bullet[1].trim()) + '</li>');
        continue;
      }

      var numbered = RE_OL.exec(line);
      if (numbered) {
        flushPara(); openList('ol');
        out.push('<li>' + inline(numbered[1].trim()) + '</li>');
        continue;
      }

      closeList();
      para.push(trimmed);
    }

    flushPara(); closeList();
    return out.join('\n') || '<p></p>';
  }

  // Plain text for list previews: works for both Markdown and stored HTML bodies.
  function plainText(raw) {
    var s = String(raw == null ? '' : raw);
    s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ');
    s = s.replace(/<style[\s\S]*?<\/style>/gi, ' ');
    s = s.replace(/<[^>]+>/g, ' ');
    s = s.replace(/```[\s\S]*?```/g, ' ');
    s = s.replace(/~~~[\s\S]*?~~~/g, ' ');
    s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
    s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    s = s.replace(/^#{1,6}\s+/gm, '');
    s = s.replace(/^\s*>\s?/gm, '');
    s = s.replace(/[*_`]/g, '');
    s = s.replace(/&nbsp;/g, ' ');
    s = s.replace(/&amp;/g, '&');
    s = s.replace(/&lt;/g, '<');
    s = s.replace(/&gt;/g, '>');
    s = s.replace(/&quot;/g, '"');
    s = s.replace(/&#39;/g, "'");
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  }

  function preview(raw, max) {
    var limit = Number(max) || 280;
    var text = plainText(raw);
    if (text.length <= limit) return text;
    var cut = text.slice(0, limit);
    var lastSpace = cut.lastIndexOf(' ');
    if (lastSpace > limit * 0.6) cut = cut.slice(0, lastSpace);
    return cut.replace(/[\s,;:.!?–—-]+$/, '') + '…';
  }

  function looksLikeHtml(raw) {
    return /<\w+[^>]*>/.test(String(raw == null ? '' : raw));
  }

  return {
    render: render,
    preview: preview,
    plainText: plainText,
    normalizeHeading: normalizeHeading,
    looksLikeHtml: looksLikeHtml,
    escapeHtml: escapeHtml,
    safeUrl: safeUrl
  };
});
