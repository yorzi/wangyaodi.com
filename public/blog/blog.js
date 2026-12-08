/* Shared script for /blog/ pages. The theme, reveal, lead-event and year
   blocks mirror the other pages: change them everywhere together. */

/* theme persistence + toggle */
(function(){
  const KEY = 'wyd_theme_v1';
  const order = ['paper','ink','terminal'];
  const names = { paper: 'Paper', ink: 'Ink', terminal: 'Terminal' };

  function defaultTheme(){
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'ink' : 'paper';
  }

  let stored = null;
  try { stored = localStorage.getItem(KEY); } catch(e){}
  const current = document.documentElement.getAttribute('data-theme');
  let theme = order.includes(stored) ? stored : (order.includes(current) ? current : defaultTheme());

  const btn = document.getElementById('themeToggle');
  function apply(t){
    document.documentElement.setAttribute('data-theme', t);
    if (btn) {
      const next = order[(order.indexOf(t) + 1) % order.length];
      const msg = `Theme: ${names[t]}. Switch to ${names[next]}`;
      btn.setAttribute('aria-label', msg);
      btn.setAttribute('title', msg);
    }
  }
  apply(theme);

  if (btn) btn.addEventListener('click', () => {
    theme = order[(order.indexOf(theme) + 1) % order.length];
    apply(theme);
    try { localStorage.setItem(KEY, theme); } catch(e){}
  });
})();

/* reveal-on-scroll */
(function(){
  const els = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window) || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    els.forEach(el => el.classList.add('in'));
    return;
  }
  const revIO = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if(e.isIntersecting){ e.target.classList.add('in'); revIO.unobserve(e.target); }
    });
  }, { rootMargin: '-5% 0px -5% 0px' });
  els.forEach(el => revIO.observe(el));
})();

/* status messages (WCAG 4.1.3): one polite live region per page, so a
   screen reader hears "Copied" or a mode change without moving focus */
const announce = (() => {
  // created at load: a region that appears together with its message is often not read
  const region = document.createElement('p');
  region.className = 'sr-only';
  region.setAttribute('role', 'status');
  document.body.appendChild(region);
  let t = null;
  return (msg) => {
    clearTimeout(t);
    region.textContent = '';
    t = setTimeout(() => { region.textContent = msg; }, 50);
  };
})();

/* reading modes: "full" or "brief" (see READING MODES in blog.css).
   Buttons with data-read-mode switch it; data-read-time="full|brief" show
   each mode's reading time, and <span data-reading-time> the current one.
   The choice is kept per browser; ?read=brief opens the brief. The <head>
   sets data-read before the page draws, so the brief never flashes the full post. */
(function(){
  const KEY = 'wyd_read_mode';
  const prose = document.querySelector('.prose');
  if (!prose) return;
  const root = document.documentElement;

  const BRIEF = 'h2, h3, figure, .facts, .lesson, .brief-only, [data-brief]';
  const words = (els) => els.reduce((n, el) => n + (el.textContent || '').trim().split(/\s+/).filter(Boolean).length, 0);
  const kids = [...prose.children].filter(el => !el.matches('.figure-defs, .mode-note'));
  const fullEls = kids.filter(el => !el.matches('.brief-only'));
  const briefEls = kids.filter(el => el.matches(BRIEF));
  const figures = (els) => els.filter(el => el.matches('figure')).length;
  // 230 words a minute, plus a little time for each figure
  const minutes = (els, perFigure) => Math.max(1, Math.round(words(els.filter(el => !el.matches('figure'))) / 230 + figures(els) * perFigure));
  const times = { full: minutes(fullEls, 0.2), brief: minutes(briefEls, 0.2) };
  document.querySelectorAll('[data-read-time]').forEach(el => { el.textContent = times[el.dataset.readTime] + ' min'; });

  const heads = [...prose.querySelectorAll('h2[id], h3[id]')];
  const reading = () => {
    const passed = heads.filter(h => h.getBoundingClientRect().top < window.innerHeight * 0.35);
    return passed[passed.length - 1] || null;
  };

  function apply(mode, keepPlace){
    const anchor = keepPlace ? reading() : null;
    if (mode === 'brief') root.setAttribute('data-read', 'brief'); else root.removeAttribute('data-read');
    document.querySelectorAll('[data-read-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.readMode === mode)));
    const label = document.querySelector('[data-reading-time]');
    if (label) label.textContent = times[mode] + ' min ' + (mode === 'brief' ? 'brief' : 'read');
    if (anchor) window.scrollTo(0, anchor.getBoundingClientRect().top + window.scrollY - 110);
    window.dispatchEvent(new Event('scroll'));
  }

  let mode = root.getAttribute('data-read') === 'brief' ? 'brief' : 'full';
  apply(mode, false);

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-read-mode]');
    if (!btn || btn.dataset.readMode === mode) return;
    mode = btn.dataset.readMode;
    apply(mode, true);
    announce(mode === 'brief' ? 'Brief mode: showing the headings, figures and key points' : 'Full post: showing everything');
    try { localStorage.setItem(KEY, mode); } catch (err) {}
    try {
      const url = new URL(location.href);
      if (mode === 'brief') url.searchParams.set('read', 'brief'); else url.searchParams.delete('read');
      history.replaceState(null, '', url);
    } catch (err) {}
    if (typeof gtag === 'function') gtag('event', 'read_mode', { method: mode, item_id: location.pathname.replace(/^\/blog\//, '') });
  });
})();

/* contents: fills <ol data-toc> from the .prose h2/h3 that have an id,
   marks the section being read, and stays open in the wide layout */
(function(){
  const list = document.querySelector('[data-toc]');
  const prose = document.querySelector('.prose');
  if (!list || !prose) return;
  const heads = [...prose.querySelectorAll('h2[id], h3[id]')];
  const links = new Map();
  heads.forEach(h => {
    const label = h.cloneNode(true);
    label.querySelectorAll('.mono').forEach(n => n.remove());
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = '#' + h.id;
    a.textContent = label.textContent.trim();
    if (h.tagName === 'H3') a.className = 'sub';
    li.appendChild(a);
    list.appendChild(li);
    links.set(h, a);
  });

  const details = list.closest('details');
  const wide = window.matchMedia('(min-width: 1120px)');
  const sync = () => { if (details && wide.matches) details.open = true; };
  sync();
  wide.addEventListener('change', sync);
  list.addEventListener('click', (e) => {
    if (e.target.closest('a') && details && !wide.matches) details.open = false;
  });

  // the section being read is the last heading above the top third of the screen
  let current = null, queued = false;
  const update = () => {
    queued = false;
    const passed = heads.filter(h => h.getBoundingClientRect().top < window.innerHeight * 0.35);
    const h = passed[passed.length - 1] || null;
    if (h === current) return;
    if (current) { links.get(current).classList.remove('active'); links.get(current).removeAttribute('aria-current'); }
    current = h;
    if (!h) { list.scrollTop = 0; return; }
    const a = links.get(h);
    a.classList.add('active');
    a.setAttribute('aria-current', 'location');
    // keep the active entry in view when the contents list scrolls on its own
    if (list.scrollHeight > list.clientHeight) {
      const top = a.offsetTop;
      if (top < list.scrollTop || top + a.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top - list.clientHeight / 3;
      }
    }
  };
  window.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(update); } }, { passive: true });
  update();
})();

/* copy buttons: <button data-copy="#id"> copies that element's text,
   <button data-copy-url="/path"> copies the file at that path */
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-copy], [data-copy-url]');
  if (!btn) return;
  const label = btn.querySelector('[data-label]') || btn;
  const original = label.textContent;
  try {
    let text;
    if (btn.dataset.copyUrl) {
      const res = await fetch(btn.dataset.copyUrl);
      if (!res.ok) throw new Error(res.status);
      text = await res.text();
    } else {
      const source = document.querySelector(btn.dataset.copy);
      text = source ? source.innerText.trim() : '';
    }
    await navigator.clipboard.writeText(text);
    label.textContent = 'Copied';
    btn.setAttribute('data-copied', '');
    announce(btn.dataset.copyUrl ? 'Copied this post as Markdown' : 'Copied the prompt');
  } catch (err) {
    if (btn.dataset.copyUrl) { announce('Copy failed. The Markdown file opens in a new tab.'); window.open(btn.dataset.copyUrl, '_blank', 'noopener'); return; }
    label.textContent = 'Copy failed';
    announce('Copy failed');
  }
  setTimeout(() => { label.textContent = original; btn.removeAttribute('data-copied'); }, 1800);
});

/* syntax highlighting + code header/copy bar for .prose pre > code.
   Runs after reading-time calculation (so labels never change word counts)
   and before the horizontal-scroll watcher (so tabindex syncs to final width). */
(function(){
  const blocks = [...document.querySelectorAll('.prose pre > code')];
  if (!blocks.length) return;

  const ALIAS = { rb: 'ruby', yml: 'yaml', bash: 'sh', zsh: 'sh', shell: 'sh', js: 'javascript', ts: 'javascript', typescript: 'javascript', py: 'python', plain: 'text', txt: 'text' };
  const LABEL = { ruby: 'Ruby', yaml: 'YAML', sh: 'Shell', css: 'CSS', javascript: 'JavaScript', python: 'Python', json: 'JSON', sql: 'SQL', text: 'Text' };
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const span = (cls, s) => cls ? `<span class="tok-${cls}">${esc(s)}</span>` : esc(s);

  function renderTemplate(src, openSeq, innerLang) {
    let out = '', buf = '', i = 0;
    const flush = () => { if (buf) { out += span('str', buf); buf = ''; } };
    while (i < src.length) {
      if (src[i] === '\\' && i + 1 < src.length) { buf += src.slice(i, i + 2); i += 2; continue; }
      if (src.startsWith(openSeq, i)) {
        flush();
        let j = i + openSeq.length, depth = 1, q = null;
        while (j < src.length && depth > 0) {
          const ch = src[j];
          if (q) {
            if (ch === '\\') { j += 2; continue; }
            if (ch === q) q = null;
          } else {
            if (ch === '"' || ch === "'") q = ch;
            else if (ch === '{') depth++;
            else if (ch === '}') depth--;
          }
          j++;
        }
        out += span('op', openSeq) + highlight(src.slice(i + openSeq.length, j - 1), innerLang) + span('op', '}');
        i = j;
        continue;
      }
      buf += src[i++];
    }
    flush();
    return out;
  }

  function renderShDouble(src) {
    let out = '', buf = '', i = 0;
    const flush = () => { if (buf) { out += span('str', buf); buf = ''; } };
    const varRe = /\$(?:\{[^}]+\}|[A-Za-z_]\w*|[@*#?$!0-9-])/y;
    while (i < src.length) {
      if (src[i] === '\\' && i + 1 < src.length) { buf += src.slice(i, i + 2); i += 2; continue; }
      if (src.startsWith('$(', i)) {
        flush();
        let j = i + 2, depth = 1;
        while (j < src.length && depth > 0) {
          if (src[j] === '(') depth++;
          else if (src[j] === ')') depth--;
          j++;
        }
        out += span('op', '$(') + highlight(src.slice(i + 2, j - 1), 'sh') + span('op', ')');
        i = j;
        continue;
      }
      varRe.lastIndex = i;
      const m = varRe.exec(src);
      if (m) { flush(); out += span('var', m[0]); i = varRe.lastIndex; continue; }
      buf += src[i++];
    }
    flush();
    return out;
  }

  function lex(src, rules) {
    let out = '', i = 0, prevKind = 'start', prevChar = '';
    while (i < src.length) {
      let matched = false;
      for (const rule of rules) {
        if (rule.when && !rule.when(prevKind, prevChar, src, i)) continue;
        rule.re.lastIndex = i;
        const m = rule.re.exec(src);
        if (!m) continue;
        const next = rule.re.lastIndex;
        if (next <= i) continue;
        out += rule.render ? rule.render(m) : span(rule.cls, m[0]);
        const txt = m[0];
        if (!/^\s+$/.test(txt)) {
          prevKind = rule.cls || 'plain';
          prevChar = txt[txt.length - 1];
        }
        i = next;
        matched = true;
        break;
      }
      if (!matched) {
        const ch = src[i++];
        out += esc(ch);
        if (!/\s/.test(ch)) { prevKind = 'plain'; prevChar = ch; }
      }
    }
    return out;
  }

  const regexOk = (kind, ch) => kind === 'start' || kind === 'kw' || kind === 'op' || /[(\[,{;\n]/.test(ch);

  const RUBY = [
    { cls: 'cm',  re: /#[^\n]*/y },
    { cls: 'str', re: /"(?:\\[\s\S]|#\{[^}]*\}|[^"\\])*"/y, render: (m) => renderTemplate(m[0], '#{', 'ruby') },
    { cls: 'str', re: /'(?:\\[\s\S]|[^'\\])*'/y },
    { cls: 'str', re: /\/(?:\\.|[^/\\\n])+\/[imxo]*/y, when: regexOk },
    { cls: 'fn',  re: /\b(def)(\s+)(?:(self)(\.))?([a-zA-Z_]\w*[!?=]?)/y,
      render: (m) => span('kw', m[1]) + esc(m[2]) + (m[3] ? span('kw', m[3]) + span('op', m[4]) : '') + span('fn', m[5]) },
    { cls: 'op',  re: /::|=>|->|==|!=|<=|>=|&&|\|\|/y },
    { cls: 'var', re: /([a-zA-Z_]\w*)(:)(?!:)/y, render: (m) => span('var', m[1]) + span('op', m[2]) },
    { cls: 'num', re: /:[a-zA-Z_]\w*[!?]?/y },
    { cls: 'var', re: /(?:@@?|[$])[a-zA-Z_]\w*/y },
    { cls: 'kw',  re: /\b(?:defined\?|(?:alias|and|attr_accessor|attr_reader|attr_writer|begin|break|case|class|def|do|else|elsif|end|ensure|extend|fail|for|if|in|include|lambda|module|next|not|or|prepend|private|proc|protected|public|raise|redo|require|require_relative|rescue|retry|return|self|super|then|undef|unless|until|when|while|yield)\b(?![?!]))/y, when: (_, ch) => ch !== '.' },
    { cls: 'num', re: /\b(?:true|false|nil|__FILE__|__LINE__|__dir__)\b/y },
    { cls: 'ty',  re: /\b[A-Z][A-Za-z0-9_]*\b/y },
    { cls: 'num', re: /\b\d+(?:_\d+)*(?:\.\d+(?:_\d+)*)?\b/y },
    { cls: 'op',  re: /[<>|&!?:+\-*=%]/y },
    { cls: null,  re: /\s+|[a-z_]\w*[!?]?/y },
  ];

  const YAML = [
    { cls: 'cm',  re: /#[^\n]*/y },
    { cls: 'ty',  re: /^([ \t]*(?:-\s+)?)([A-Za-z0-9_.-]+)(:)/my, render: (m) => esc(m[1]) + span('ty', m[2]) + span('op', m[3]) },
    { cls: 'str', re: /ENC\[[^\]]*\]/y },
    { cls: 'str', re: /"(?:\\.|[^"\\])*"|'(?:''|[^'])*'/y },
    { cls: 'num', re: /\b(?:true|false|null|~|\d+(?:\.\d+)?)\b/y },
    { cls: null,  re: /\s+|[^\s#"'`]+/y },
  ];

  const SH = [
    { cls: 'cm',  re: /#[^\n]*/y },
    { cls: 'str', re: /"(?:\\.|[^"\\$]|\$\([^)]*\)|\$(?!\())*"/y, render: (m) => renderShDouble(m[0]) },
    { cls: 'str', re: /'[^']*'/y },
    { cls: 'var', re: /\$(?:\{[^}]+\}|[A-Za-z_]\w*|[@*#?$!0-9-])/y },
    { cls: 'op',  re: /&&|\|\||[|;&<>]/y },
    { cls: 'kw',  re: /\b(?:case|do|done|elif|else|esac|exec|exit|export|fi|for|function|if|in|local|return|set|then|unset|until|while)\b/y },
    { cls: 'num', re: /--?[A-Za-z0-9_-]*/y, when: (_, __, s, i) => i === 0 || /[\s[(]/.test(s[i - 1]) },
    { cls: 'num', re: /\b\d+\b/y },
    { cls: null,  re: /\s+|[A-Za-z_][\w./-]*/y },
  ];

  const CSS = [
    { cls: 'cm',  re: /\/\*[\s\S]*?\*\//y },
    { cls: 'kw',  re: /@[a-zA-Z-]+/y },
    { cls: 'str', re: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/y },
    { cls: 'var', re: /--[a-zA-Z0-9-]+/y },
    { cls: 'kw',  re: /::?[a-zA-Z-]+/y },
    { cls: 'ty',  re: /([a-zA-Z-]+)(\s*)(:)(?=\s)/y, render: (m) => span('ty', m[1]) + esc(m[2]) + span('op', m[3]) },
    { cls: 'num', re: /#[0-9a-fA-F]{3,8}\b|-?(?:\d+\.?\d*|\.\d+)(?:px|em|rem|%|vh|vw|s|ms|ch|deg|fr)?\b/y },
    { cls: 'fn',  re: /\.[a-zA-Z_-][a-zA-Z0-9_-]*/y },
    { cls: 'fn',  re: /[a-zA-Z-]+(?=\()/y },
    { cls: null,  re: /\s+|[a-zA-Z_][\w-]*/y },
  ];

  const JS = [
    { cls: 'cm',  re: /\/\/[^\n]*|\/\*[\s\S]*?\*\//y },
    { cls: 'str', re: /`(?:\\[\s\S]|[^`\\])*`/y, render: (m) => renderTemplate(m[0], '${', 'javascript') },
    { cls: 'str', re: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/y },
    { cls: 'str', re: /\/(?:\\.|[^/\\\n])+\/[gimsuy]*/y, when: regexOk },
    { cls: 'fn',  re: /\b(function)(\s+)([a-zA-Z_$][\w$]*)/y, render: (m) => span('kw', m[1]) + esc(m[2]) + span('fn', m[3]) },
    { cls: 'kw',  re: /\b(?:async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|finally|for|from|function|if|import|in|instanceof|let|new|of|return|static|super|switch|this|throw|try|typeof|var|void|while|yield)\b/y },
    { cls: 'num', re: /\b(?:true|false|null|undefined|NaN|Infinity)\b/y },
    { cls: 'ty',  re: /\b[A-Z][A-Za-z0-9_]*\b/y },
    { cls: 'num', re: /\b\d+(?:_\d+)*(?:\.\d+(?:_\d+)*)?\b/y },
    { cls: 'op',  re: /===|!==|=>|==|!=|<=|>=|&&|\|\||[<>|&!?:+\-*=%]/y },
    { cls: null,  re: /\s+|[a-zA-Z_$][\w$]*/y },
  ];

  const PYTHON = [
    { cls: 'cm',  re: /#[^\n]*/y },
    { cls: 'str', re: /[rRbBfFuU]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/y },
    { cls: 'fn',  re: /\b(def|class)(\s+)([a-zA-Z_]\w*)/y, render: (m) => span('kw', m[1]) + esc(m[2]) + span(m[1] === 'class' ? 'ty' : 'fn', m[3]) },
    { cls: 'kw',  re: /\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield)\b/y },
    { cls: 'num', re: /\b(?:True|False|None)\b/y },
    { cls: 'fn',  re: /\b(?:len|range|dict|list|set|str|int|float|bool|open|print|sorted|enumerate|zip|any|all)\b(?=\()/y },
    { cls: 'num', re: /\b\d+(?:_\d+)*(?:\.\d+(?:_\d+)*)?\b/y },
    { cls: 'op',  re: /==|!=|<=|>=|[<>+\-*=%]/y },
    { cls: null,  re: /\s+|[a-zA-Z_]\w*/y },
  ];

  const JSON_L = [
    { cls: 'ty',  re: /("(?:\\.|[^"\\])*")(\s*)(:)/y, render: (m) => span('ty', m[1]) + esc(m[2]) + span('op', m[3]) },
    { cls: 'str', re: /"(?:\\.|[^"\\])*"/y },
    { cls: 'num', re: /\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y },
    { cls: null,  re: /\s+/y },
  ];

  const SQL = [
    { cls: 'cm',  re: /--[^\n]*|\/\*[\s\S]*?\*\//y },
    { cls: 'str', re: /'(?:''|[^'])*'/y },
    { cls: 'kw',  re: /\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|ALTER|DROP|TABLE|INDEX|JOIN|LEFT|RIGHT|INNER|OUTER|ON|AND|OR|NOT|NULL|IS|IN|EXISTS|AS|ORDER|BY|GROUP|HAVING|LIMIT|OFFSET|BEGIN|COMMIT|ROLLBACK|RETURNING|CONFLICT|DO|NOTHING|FOR|KEY|PRIMARY|UNIQUE|REFERENCES|DEFAULT|CASE|WHEN|THEN|ELSE|END)\b/iy },
    { cls: 'num', re: /\b\d+(?:\.\d+)?\b/y },
    { cls: null,  re: /\s+|[a-zA-Z_]\w*/y },
  ];

  const GRAMMARS = { ruby: RUBY, yaml: YAML, sh: SH, css: CSS, javascript: JS, python: PYTHON, json: JSON_L, sql: SQL };

  function highlight(src, lang) {
    const rules = GRAMMARS[lang];
    return rules ? lex(src, rules) : esc(src);
  }

  blocks.forEach((code) => {
    const pre = code.parentElement;
    if (!pre || pre.parentElement.classList.contains('code-block')) return;
    const rawLang = (pre.dataset.lang || 'ruby').toLowerCase().trim();
    const lang = ALIAS[rawLang] || rawLang;
    const label = LABEL[lang] || rawLang.toUpperCase();
    const raw = code.textContent;

    if (lang !== 'text') code.innerHTML = highlight(raw, lang);

    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    const head = document.createElement('div');
    head.className = 'code-head';
    const tag = document.createElement('span');
    tag.className = 'code-lang';
    tag.textContent = label;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'code-copy';
    btn.textContent = 'Copy';
    btn.setAttribute('aria-label', `Copy ${label} code`);
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(raw.replace(/\n$/, ''));
        btn.textContent = 'Copied';
        btn.setAttribute('data-copied', '');
        announce(`Copied ${label} code`);
      } catch (err) {
        btn.textContent = 'Copy failed';
        announce('Copy failed');
      }
      setTimeout(() => { btn.textContent = 'Copy'; btn.removeAttribute('data-copied'); }, 1800);
    });
    head.append(tag, btn);
    pre.parentNode.insertBefore(wrap, pre);
    wrap.append(head, pre);
  });
})();

/* keyboard access to boxes that scroll sideways (WCAG 2.1.1): a figure,
   code sample or table wider than its column takes focus, so arrow keys
   scroll it; it gives focus back up once it fits again */
(function(){
  const boxes = [...document.querySelectorAll('.diagram .canvas, .prose pre, .prose table')];
  if (!boxes.length) return;
  const sync = () => boxes.forEach(el => {
    if (el.scrollWidth > el.clientWidth + 1) {
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    } else if (el.getAttribute('tabindex') === '0') {
      el.removeAttribute('tabindex');
    }
  });
  sync();
  let t = null;
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(sync, 150); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(sync);
})();

/* copy-prompt buttons all read "Copy": name them after their prompt
   (the name starts with the visible label, WCAG 2.5.3) */
document.querySelectorAll('.prompts .prompt-head').forEach(head => {
  const name = head.querySelector('.prompt-name');
  const btn = head.querySelector('button[data-copy]');
  if (name && btn) btn.setAttribute('aria-label', 'Copy prompt: ' + name.textContent.trim());
});

/* analytics: shares (X, LinkedIn), the X discussion link and the AI tools */
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-share], [data-ai], [data-x]');
  if (!el || typeof gtag !== 'function') return;
  const item = location.pathname.replace(/^\/blog\//, '').replace(/\.html$/, '') || 'blog';
  if (el.dataset.share) gtag('event', 'share', { method: el.dataset.share, content_type: 'blog_post', item_id: item });
  if (el.dataset.ai) gtag('event', 'ai_read', { method: el.dataset.ai, item_id: item });
  if (el.dataset.x) gtag('event', 'x_discuss', { method: el.dataset.x, item_id: item });
});

/* analytics: email clicks count as leads (outbound links are GA4 enhanced measurement) */
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="mailto:"]');
  if (!a || typeof gtag !== 'function') return;
  // lead_topic is the mailto subject, so leads can be split by page
  let topic = 'general';
  try { topic = new URL(a.href).searchParams.get('subject') || 'general'; } catch (err) {}
  gtag('event', 'generate_lead', { lead_source: 'email', lead_topic: topic.slice(0, 100) });
});

/* year */
(function(){
  const yr = document.getElementById('yr');
  if (yr) yr.textContent = '2005–' + new Date().getFullYear();
})();
