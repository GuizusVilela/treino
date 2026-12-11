'use strict';
/*
  LEITURA: estante de livros, progresso por páginas ou capítulos, cronômetro de leitura,
  anotações, meta diária (páginas, minutos ou capítulos) e meta de livros no ano.
  Carregado depois do app.js e do habits.js. Rotas:
  #/leitura · #/livro/<id> · #/livro-novo · #/livro-editar/<id> · #/meta-leitura

  Dados guardados no aparelho:
  - books:     [{ id, title, author, mode: 'pages' | 'chapters', total, chapterNames, progress, chaptersDone,
                  status: 'reading' | 'queue' | 'done' | 'dropped', rating, started, finished, color }]
  - readLog:   [{ id, bookId, date, pages, chapters, minutes }]  → cada leitura registrada (quanto avançou)
  - bookNotes: [{ id, bookId, page, text, date }]
  - readingGoal: { type: 'pages' | 'minutes' | 'chapters', daily, year, asHabit }
*/

/* ---------- 1. Dados ---------- */
const uid = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const BOOK_STATUS = { reading: 'Lendo', queue: 'Quero ler', done: 'Lido', dropped: 'Abandonado' };
const READ_UNITS = { pages: ['página', 'páginas'], minutes: ['minuto', 'minutos'], chapters: ['capítulo', 'capítulos'] };
const unitWord = (type, n) => READ_UNITS[type][n === 1 ? 0 : 1];
const isISO = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

function normalizeBook(b, i) {
  const mode = b.mode === 'chapters' ? 'chapters' : 'pages';
  const names = (Array.isArray(b.chapterNames) ? b.chapterNames : []).map((n) => String(n).trim()).filter(Boolean);
  const total = Math.max(1, Math.round(Number(b.total) || (mode === 'chapters' ? names.length : 0) || 1));
  return {
    id: String(b.id || uid('b')),
    title: String(b.title || '').trim() || `Livro ${i + 1}`,
    author: String(b.author || '').trim(),
    mode,
    total,
    chapterNames: mode === 'chapters' ? names.slice(0, total) : [],
    progress: mode === 'pages' ? Math.min(total, Math.max(0, Math.round(Number(b.progress) || 0))) : 0,
    chaptersDone: mode === 'chapters' ? [...new Set((b.chaptersDone || []).map(Number).filter((n) => n >= 0 && n < total))].sort((a, c) => a - c) : [],
    status: BOOK_STATUS[b.status] ? b.status : 'queue',
    rating: Math.min(5, Math.max(0, Math.round(Number(b.rating) || 0))),
    started: isISO(b.started) ? b.started : null,
    finished: isISO(b.finished) ? b.finished : null,
    color: /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : PALETTE[i % PALETTE.length],
    cover: /^https:\/\/\S+$/.test(b.cover || '') ? b.cover : '', // endereço da capa (Google Books)
  };
}

const B = {
  books: store.get('books', []).map(normalizeBook),
  log: store.get('readLog', []),
  notes: store.get('bookNotes', []),
  goal: { type: 'pages', daily: 20, year: 12, asHabit: true, ...store.get('readingGoal', {}) },
  timer: store.get('readTimer', null), // cronômetro em andamento: { bookId, start }
  dirty: store.get('booksDirty', false),
  askFinish: null, // id do livro que chegou ao fim e espera a confirmação "Terminei"
};
function saveBooksLocal() {
  store.set('books', B.books); store.set('readLog', B.log); store.set('bookNotes', B.notes);
  store.set('readingGoal', B.goal); store.set('booksDirty', B.dirty); store.set('readTimer', B.timer);
}
const bookById = (id) => B.books.find((b) => b.id === id);

/* ---------- 2. Contas ---------- */
const bookDone = (b) => (b.mode === 'pages' ? b.progress : b.chaptersDone.length);
const bookPct = (b) => Math.round((bookDone(b) / b.total) * 100);
const daysBetween = (a, b) => {
  const [y1, m1, d1] = a.split('-').map(Number); const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86_400_000);
};
const sumLog = (list, key) => Math.max(0, list.reduce((a, r) => a + (Number(r[key]) || 0), 0));

// Quanto você leu num dia, na unidade da meta (usado também pelo hábito automático)
const readingDayTotal = (date) => sumLog(B.log.filter((r) => r.date === date), B.goal.type);
const readDay = (date) => B.log.some((r) => r.date === date && ((r.pages || 0) > 0 || (r.minutes || 0) > 0 || (r.chapters || 0) > 0));
const readingFirstDate = () => (B.log.length ? B.log.reduce((m, r) => (r.date < m ? r.date : m), B.log[0].date) : null);

/*
  Ritmo: quanto do livro você leu nos últimos 14 dias, por dia.
  Se não leu nada nesse período, usa a média desde que começou.
  Previsão = o que falta ÷ ritmo.
*/
function bookPace(b) {
  const key = b.mode === 'pages' ? 'pages' : 'chapters';
  const since = addDaysISO(today(), -13);
  let amount = sumLog(B.log.filter((r) => r.bookId === b.id && r.date >= since), key);
  // Livro começado há menos de 14 dias: divide só pelos dias desde o início
  let days = b.started && b.started > since ? daysBetween(b.started, today()) + 1 : 14;
  if (amount <= 0 && b.started) { amount = bookDone(b); days = Math.max(1, daysBetween(b.started, today()) + 1); }
  return amount > 0 ? amount / days : 0;
}
function paceText(b) {
  const pace = bookPace(b);
  if (!pace || b.status !== 'reading') return '';
  const left = b.total - bookDone(b);
  const unit = unitWord(b.mode, Math.round(pace * 10) / 10);
  const daysLeft = Math.ceil(left / pace);
  const end = addDaysISO(today(), daysLeft);
  return `~${fmtNum(pace)} ${unit}/dia${left > 0 ? ` · termina em ~${daysLeft} ${daysLeft === 1 ? 'dia' : 'dias'} (${fmtDate(end)})` : ''}`;
}
const progressText = (b) => (b.mode === 'pages'
  ? `página ${b.progress} de ${b.total}`
  : `${b.chaptersDone.length} de ${b.total} capítulos`);
const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);

/* ---------- 3. Mudanças ---------- */
let booksSyncTimer;
function booksChanged() {
  B.dirty = true;
  saveBooksLocal();
  if (typeof checkNewMedals === 'function') checkNewMedals(); // a leitura pode contar como hábito
  clearTimeout(booksSyncTimer);
  booksSyncTimer = setTimeout(() => syncNow(false), 4000);
}
function logReading(b, { pages = 0, chapters = 0, minutes = 0 }) {
  if (!pages && !chapters && !minutes) return;
  B.log.push({ id: uid('r'), bookId: b.id, date: today(), pages, chapters, minutes });
  if (b.status === 'queue' || b.status === 'dropped') b.status = 'reading';
  if (!b.started) b.started = today();
  if (bookDone(b) >= b.total && b.status === 'reading') B.askFinish = b.id;
}

// Cronômetro de leitura: guarda a hora de início, então continua contando mesmo se você sair da tela
const timerSeconds = () => (B.timer ? Math.floor((Date.now() - B.timer.start) / 1000) : 0);
setInterval(() => {
  const el = $('#readTimerBtn');
  if (el && B.timer) el.textContent = `■ ${fmtDuration(timerSeconds())} · parar`;
}, 1000);

/* ---------- 4. Sincronização (chamada pelo syncNow do app.js) ---------- */
const TAB_BOOKS = { title: 'Livros', head: ['ID', 'Título', 'Autor', 'Status', 'Acompanhar por', 'Total', 'Página atual', 'Capítulos lidos', 'Nomes dos capítulos', 'Nota', 'Início', 'Fim', 'Cor', 'Capa'] };
const TAB_READS = { title: 'Leituras', head: ['ID', 'Data', 'Livro ID', 'Livro', 'Páginas', 'Capítulos', 'Minutos'] };
const TAB_NOTES = { title: 'Anotações', head: ['ID', 'Data', 'Livro ID', 'Livro', 'Página', 'Texto'] };

async function syncBooks(interactive) {
  const titleOf = (id) => (bookById(id) || {}).title || '';
  const push = () => Sheets.saveTables([
    { ...TAB_BOOKS, rows: B.books.map((b) => [b.id, b.title, b.author, BOOK_STATUS[b.status], b.mode === 'pages' ? 'Páginas' : 'Capítulos', b.total,
      b.mode === 'pages' ? b.progress : '', b.chaptersDone.map((n) => n + 1).join(' '), b.chapterNames.join(' | '), b.rating || '', b.started, b.finished, b.color, b.cover]) },
    { ...TAB_READS, rows: B.log.map((r) => [r.id, r.date, r.bookId, titleOf(r.bookId), r.pages || '', r.chapters || '', r.minutes || '']) },
    { ...TAB_NOTES, rows: B.notes.map((n) => [n.id, n.date, n.bookId, titleOf(n.bookId), n.page ?? '', n.text]) },
  ], interactive);
  if (B.dirty) {
    await push();
    B.dirty = false;
  } else {
    const [books, reads, notes] = await Sheets.loadTables([TAB_BOOKS, TAB_READS, TAB_NOTES], interactive);
    const date = (v) => (v === '' || v === undefined ? null : Sheets.toISODate(v));
    const statusKey = (v) => Object.keys(BOOK_STATUS).find((k) => BOOK_STATUS[k] === v) || 'queue';
    if (books.length) {
      B.books = books.filter((r) => r[0] && r[1]).map((r, i) => normalizeBook({
        id: String(r[0]), title: String(r[1]), author: String(r[2] || ''), status: statusKey(r[3]),
        mode: String(r[4]).startsWith('Cap') ? 'chapters' : 'pages', total: r[5], progress: r[6],
        chaptersDone: String(r[7] || '').split(/\s+/).filter(Boolean).map((n) => Number(n) - 1),
        chapterNames: String(r[8] || '').split(' | '), rating: r[9], started: date(r[10]), finished: date(r[11]), color: r[12], cover: String(r[13] || ''),
      }, i));
      B.log = reads.filter((r) => r[0] && r[1]).map((r) => ({ id: String(r[0]), date: date(r[1]), bookId: String(r[2]), pages: Number(r[4]) || 0, chapters: Number(r[5]) || 0, minutes: Number(r[6]) || 0 }));
      B.notes = notes.filter((r) => r[0] && r[5]).map((r) => ({ id: String(r[0]), date: date(r[1]), bookId: String(r[2]), page: r[4] === '' ? null : Number(r[4]), text: String(r[5]) }));
    } else if (B.books.length) {
      await push(); // planilha ainda sem livros: envia os daqui
    }
  }
  saveBooksLocal();
}

/* ---------- 5. Tela: estante ---------- */
function goalBar(label, value, target, color = 'var(--accent)') {
  const pct = target ? Math.min(100, (value / target) * 100) : 0;
  return `<div class="goal-line"><div class="goal-text"><span>${label}</span><b>${fmtNum(value)} de ${fmtNum(target)}</b></div>
    <div class="habit-bar" style="--wc:${color};margin:6px 0 0"><div style="width:${pct}%"></div></div></div>`;
}
// Capa do livro, ou a lombada colorida quando não há capa (ou a imagem não carrega, ex.: sem internet)
const spine = (b) => (b.cover
  ? `<img class="book-cover" src="${esc(b.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer"
      onerror="this.outerHTML='<span class=&quot;book-spine&quot; style=&quot;background:${esc(b.color)}&quot;></span>'">`
  : `<span class="book-spine" style="background:${esc(b.color)}"></span>`);

function renderReading() {
  setHeader('Leitura', false, { kicker: new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }) });
  const g = B.goal;
  const todayTotal = readingDayTotal(today());
  const streak = currentStreak(readDay);
  const year = String(new Date().getFullYear());
  const doneYear = B.books.filter((b) => b.status === 'done' && (b.finished || '').startsWith(year)).length;
  const by = (s) => B.books.filter((b) => b.status === s);

  const reading = by('reading').map((b) => `
    <button class="book-card" data-action="b-open" data-id="${esc(b.id)}" style="--wc:${esc(b.color)}">
      ${spine(b)}
      <span class="book-info"><b>${esc(b.title)}</b>${b.author ? `<small>${esc(b.author)}</small>` : ''}
        <span class="habit-bar" style="margin:8px 0 4px"><span style="display:block;height:100%;width:${bookPct(b)}%;background:var(--wc);border-radius:99px"></span></span>
        <small>${progressText(b)} · ${bookPct(b)}%</small>
        ${paceText(b) ? `<small class="pace">${esc(paceText(b))}</small>` : ''}</span>
    </button>`).join('') || '<p class="muted">Nenhum livro em leitura agora.</p>';
  const row = (b, extra) => `<button class="list-row book-row" data-action="b-open" data-id="${esc(b.id)}">${spine(b)}
    <span class="grow"><strong>${esc(b.title)}</strong><span class="muted">${esc(extra)}</span></span><span class="chev">›</span></button>`;
  const queue = by('queue').map((b) => row(b, [b.author, `${b.total} ${b.mode === 'pages' ? 'páginas' : 'capítulos'}`].filter(Boolean).join(' · '))).join('');
  const done = by('done').sort((a, b) => (b.finished || '').localeCompare(a.finished || ''))
    .map((b) => row(b, `${b.rating ? `${stars(b.rating)} · ` : ''}${b.finished ? `lido em ${fmtDate(b.finished)}/${b.finished.slice(2, 4)}` : 'lido'}`)).join('');
  const dropped = by('dropped').map((b) => row(b, `parou em ${bookPct(b)}%`)).join('');

  view.innerHTML = `
    <section class="week reading-today">
      <div class="week-head"><span>Meta de leitura</span>
        <button class="chip" data-action="b-goal">Ajustar</button></div>
      ${g.daily ? goalBar(`Hoje (${READ_UNITS[g.type][1]})`, todayTotal, g.daily) : ''}
      ${g.year ? goalBar(`Livros em ${year}`, doneYear, g.year, '#e6b450') : ''}
      <p class="muted" style="margin:10px 0 0">${streak ? (streak === 1 ? '1 dia de leitura na sequência' : `${streak} dias seguidos de leitura`) : 'Registre uma leitura para começar a sequência.'}</p>
    </section>
    <div class="section-title">Lendo agora</div>${reading}
    <button class="list-row add-row" data-action="b-new">+ Adicionar livro</button>
    ${queue ? `<div class="section-title">Quero ler</div>${queue}` : ''}
    ${done ? `<div class="section-title">Lidos</div>${done}` : ''}
    ${dropped ? `<details class="data-table"><summary>Abandonados (${by('dropped').length})</summary>${dropped}</details>` : ''}
    ${B.log.length ? `<section class="panel" style="margin-top:16px"><h2 style="margin-bottom:4px">Últimos 14 dias</h2>
      <p class="muted chart-sub">${READ_UNITS[g.type][1][0].toUpperCase() + READ_UNITS[g.type][1].slice(1)} por dia</p>
      <div class="chart-wrap" id="readChart"></div></section>` : ''}`;

  const el = $('#readChart');
  if (el) {
    const bars = Array.from({ length: 14 }, (_, k) => {
      const d = addDaysISO(today(), k - 13);
      const v = readingDayTotal(d);
      return { label: d.slice(8), y: v, tip: `${fmtNum(v)} ${unitWord(g.type, v)}`, tipSub: fmtDate(d) };
    });
    drawBarChart(el, bars, '#9887ef');
  }
}

/* ---------- 6. Tela: um livro ---------- */
function renderBook(id) {
  const b = bookById(id);
  if (!b) { go('#/leitura'); return; }
  setHeader(b.title, true, { kicker: [b.author, BOOK_STATUS[b.status]].filter(Boolean).join(' · ') });
  view.style.setProperty('--wc', b.color);
  const timing = B.timer && B.timer.bookId === b.id;
  const otherTimer = B.timer && !timing ? bookById(B.timer.bookId) : null;
  const atEnd = bookDone(b) >= b.total;

  const head = `<section class="panel book-head">
    ${b.cover ? `<img class="book-cover big" src="${esc(b.cover)}" alt="Capa de ${esc(b.title)}" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
    <div class="book-big"><b>${bookDone(b)}</b><span>/ ${b.total} ${b.mode === 'pages' ? 'páginas' : 'capítulos'}</span><em>${bookPct(b)}%</em></div>
    <div class="habit-bar" style="--wc:${esc(b.color)};margin:10px 0 0"><div style="width:${bookPct(b)}%"></div></div>
    ${paceText(b) ? `<p class="muted" style="margin:10px 0 0">${esc(paceText(b))}</p>` : ''}
    ${b.status === 'done' ? `<p style="margin:10px 0 0">Lido${b.finished ? ` em ${fmtDate(b.finished)}` : ''} ${b.rating ? `<span class="stars">${stars(b.rating)}</span>` : ''}</p>` : ''}
    ${b.status === 'queue' ? '<button class="btn btn-primary btn-block" data-action="b-start" style="margin-top:12px">Começar a ler</button>' : ''}
  </section>`;

  // Comemoração ao chegar ao fim: dá uma nota e marca como lido
  const finish = (B.askFinish === b.id || (atEnd && b.status === 'reading')) ? `<section class="panel finish-panel">
    <h2>Terminou o livro? 🎉</h2><p class="muted">Dê uma nota (opcional):</p>
    <div class="star-pick">${[1, 2, 3, 4, 5].map((n) => `<button data-action="b-rate" data-n="${n}" class="${n <= (b.rating || 0) ? 'on' : ''}" aria-label="${n} estrelas">★</button>`).join('')}</div>
    <button class="btn btn-primary btn-block" data-action="b-finish">Marcar como lido</button></section>` : '';

  const timerBtn = otherTimer
    ? `<p class="muted">O cronômetro está contando para <b>${esc(otherTimer.title)}</b>.</p>`
    : `<button type="button" id="readTimerBtn" class="work-btn ${timing ? 'running' : ''}" data-action="b-timer">${timing ? `■ ${fmtDuration(timerSeconds())} · parar` : '▶ Cronometrar leitura'}</button>`;
  const minutesField = `<label class="form-label" for="bMin">Minutos lidos (opcional)</label>
    <input id="bMin" class="text-input short" type="number" inputmode="numeric" min="0" max="1440" placeholder="0">`;
  let register = '';
  if (b.status !== 'done') {
    register = b.mode === 'pages'
      ? `<section class="panel"><h2>Registrar leitura</h2>${timerBtn}
          <label class="form-label" for="bPage">Parei na página</label>
          <div class="page-row">
            <input id="bPage" class="text-input" type="number" inputmode="numeric" min="0" max="${b.total}" value="${b.progress}">
            ${[1, 5, 10].map((n) => `<button class="btn" data-action="b-page" data-d="${n}">+${n}</button>`).join('')}
          </div>
          ${minutesField}
          <button class="btn btn-primary btn-block" data-action="b-save" style="margin-top:14px">Salvar leitura</button></section>`
      : `<section class="panel"><h2>Capítulos</h2><p class="muted">Toque para marcar como lido.</p>
          <div class="chapter-list">${Array.from({ length: b.total }, (_, k) => {
            const on = b.chaptersDone.includes(k);
            return `<button class="chapter ${on ? 'on' : ''}" data-action="b-chapter" data-k="${k}" aria-pressed="${on}">
              <span class="chapter-check">${on ? '✓' : ''}</span><span>${esc(b.chapterNames[k] || `Capítulo ${k + 1}`)}</span></button>`;
          }).join('')}</div></section>
        <section class="panel"><h2>Tempo de leitura</h2>${timerBtn}${minutesField}
          <button class="btn btn-block" data-action="b-save" style="margin-top:14px">Salvar tempo</button></section>`;
  }

  const notes = B.notes.filter((n) => n.bookId === b.id).sort((x, y) => (y.date + y.id).localeCompare(x.date + x.id));
  const notesHtml = `<section class="panel"><h2>Anotações</h2>
    ${notes.map((n) => `<div class="note"><div><small>${n.page ? `p. ${n.page} · ` : ''}${fmtDate(n.date)}</small><p>${esc(n.text)}</p></div>
      <button class="icon-btn" data-action="b-note-del" data-id="${esc(n.id)}" aria-label="Apagar anotação">×</button></div>`).join('') || '<p class="muted">Guarde trechos e ideias do livro.</p>'}
    <div class="note-form">
      <input id="nPage" class="text-input" type="number" inputmode="numeric" min="1" placeholder="Pág.">
      <textarea id="nText" placeholder="Escreva um trecho ou ideia" maxlength="2000"></textarea>
    </div>
    <button class="btn btn-block" data-action="b-note">Guardar anotação</button></section>`;

  const sessions = B.log.filter((r) => r.bookId === b.id).sort((x, y) => (y.date + y.id).localeCompare(x.date + x.id)).slice(0, 15);
  const sessionsHtml = sessions.length ? `<details class="data-table"><summary>Leituras registradas (${B.log.filter((r) => r.bookId === b.id).length})</summary>
    ${sessions.map((r) => `<div class="session-row"><span>${fmtDate(r.date)}</span><span>${[
      r.pages ? `${r.pages > 0 ? '+' : ''}${r.pages} p.` : '', r.chapters ? `${r.chapters > 0 ? '+' : ''}${r.chapters} cap.` : '', r.minutes ? `${r.minutes} min` : '',
    ].filter(Boolean).join(' · ')}</span><button class="icon-btn" data-action="b-log-del" data-id="${esc(r.id)}" aria-label="Apagar registro">×</button></div>`).join('')}</details>` : '';

  const actions = `<div class="form-actions" style="margin-top:14px">
    <button class="btn btn-ghost" data-action="b-edit">Editar livro</button>
    ${b.status === 'reading' ? '<button class="btn btn-ghost" data-action="b-drop">Abandonar</button>' : ''}
    ${b.status === 'dropped' || b.status === 'done' ? '<button class="btn btn-ghost" data-action="b-start">Ler de novo</button>' : ''}</div>`;

  view.innerHTML = head + finish + register + notesHtml + sessionsHtml + actions;
}

/* ---------- 7. Tela: cadastrar ou editar livro ---------- */
function renderBookForm(id) {
  const isNew = !id;
  const b = isNew ? normalizeBook({ title: '', color: PALETTE[B.books.length % PALETTE.length], status: 'reading' }, B.books.length) : bookById(id);
  if (!b) { go('#/leitura'); return; }
  setHeader(isNew ? 'Novo livro' : 'Editar livro', true);
  view.innerHTML = `
    <form id="bForm" autocomplete="off" novalidate>
      <label class="form-label" for="bSearch">Buscar no Google Books</label>
      <div class="search-row">
        <input id="bSearch" class="text-input" type="search" enterkeyhint="search" placeholder="Título, autor ou ISBN" value="${isNew ? '' : esc(b.title)}">
        <button type="button" class="btn" data-search>Buscar</button>
      </div>
      <div id="bResults" class="results"></div>
      <input type="hidden" name="cover" value="${esc(b.cover)}">
      <div id="bCover" class="cover-pick"></div>
      <label class="form-label" for="bTitle">Título</label>
      <input id="bTitle" name="title" class="text-input" maxlength="120" value="${isNew ? '' : esc(b.title)}" placeholder="Ex.: Caminho">
      <label class="form-label" for="bAuthor">Autor (opcional)</label>
      <input id="bAuthor" name="author" class="text-input" maxlength="80" value="${esc(b.author)}" placeholder="Ex.: São Josemaria Escrivá">
      <span class="form-label">Acompanhar por</span>
      <div class="segmented">
        <label><input type="radio" name="mode" value="pages" ${b.mode === 'pages' ? 'checked' : ''}><span>Páginas</span></label>
        <label><input type="radio" name="mode" value="chapters" ${b.mode === 'chapters' ? 'checked' : ''}><span>Capítulos</span></label>
      </div>
      <label class="form-label" for="bTotal" id="bTotalLabel"></label>
      <input id="bTotal" name="total" class="text-input short" type="number" inputmode="numeric" min="1" max="20000" value="${isNew ? '' : b.total}">
      <div data-field="names">
        <label class="form-label" for="bNames">Nomes dos capítulos (opcional, um por linha)</label>
        <textarea id="bNames" name="names" spellcheck="false" style="min-height:120px">${esc(b.chapterNames.join('\n'))}</textarea>
      </div>
      <span class="form-label">Situação</span>
      <div class="segmented ${isNew ? 'three' : 'four'}">
        ${[['reading', 'Lendo'], ['queue', 'Quero ler'], ['done', 'Já li'], ...(isNew ? [] : [['dropped', 'Parei']])].map(([v, t]) => `
        <label><input type="radio" name="status" value="${v}" ${b.status === v ? 'checked' : ''}><span>${t}</span></label>`).join('')}
      </div>
      <!--
        Progresso e datas anteriores: entram direto no livro, SEM criar registro de leitura.
        Assim não contam na meta de hoje, na sequência nem no gráfico dos últimos dias.
      -->
      <div data-field="progress">
        <label class="form-label" for="bProg" id="bProgLabel"></label>
        <input id="bProg" name="progress" class="text-input short" type="number" inputmode="numeric" min="0" max="20000" value="${bookDone(b) || ''}" placeholder="0">
        <p class="muted hint">Para o que você leu antes. Não conta como leitura de hoje.</p>
      </div>
      <div data-field="done">
        <div class="date-pair">
          <label class="form-label">Comecei em (opcional)<input name="started" class="text-input" type="date" max="${today()}" value="${b.started || ''}"></label>
          <label class="form-label">Terminei em<input name="finished" class="text-input" type="date" max="${today()}" value="${b.finished || today()}"></label>
        </div>
        <span class="form-label">Nota (opcional)</span>
        <div class="star-pick">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" class="${n <= b.rating ? 'on' : ''}" aria-label="${n} estrelas">★</button>`).join('')}</div>
        <input type="hidden" name="rating" value="${b.rating || 0}">
        <p class="muted hint">Livro lido entra na meta de livros do ano de término, sem mexer na leitura de hoje.</p>
      </div>
      <span class="form-label">Cor da lombada</span>
      <div class="swatches">${PALETTE.map((c, k) => `
        <label style="background:${c}" aria-label="Cor ${k + 1}"><input type="radio" name="color" value="${c}" ${b.color === c ? 'checked' : ''}></label>`).join('')}</div>
      <p id="bErr" style="color:var(--danger)"></p>
      <div class="form-actions">
        ${isNew ? '' : '<button type="button" class="btn btn-ghost btn-danger" data-action="b-delete">Excluir</button>'}
        <button type="submit" class="btn btn-primary">${isNew ? 'Adicionar' : 'Salvar'}</button>
      </div>
    </form>`;
  const form = $('#bForm');
  const apply = () => {
    const chapters = form.querySelector('input[name="mode"]:checked').value === 'chapters';
    $('#bTotalLabel').textContent = chapters ? 'Número de capítulos' : 'Número de páginas';
    form.querySelector('[data-field="names"]').hidden = !chapters;
    const status = form.querySelector('input[name="status"]:checked').value;
    $('#bProgLabel').textContent = chapters ? 'Capítulos que já li' : 'Já li até a página';
    form.querySelector('[data-field="progress"]').hidden = !(status === 'reading' || status === 'dropped');
    form.querySelector('[data-field="done"]').hidden = status !== 'done';
  };
  form.addEventListener('change', (e) => { if (e.target.name === 'mode' || e.target.name === 'status') apply(); });
  // Estrelas: tocar de novo na mesma estrela tira a nota
  form.addEventListener('click', (e) => {
    const star = e.target.closest('[data-star]');
    if (!star) return;
    const n = Number(star.dataset.star) === Number(form.elements.rating.value) ? 0 : Number(star.dataset.star);
    form.elements.rating.value = n;
    form.querySelectorAll('[data-star]').forEach((s) => s.classList.toggle('on', Number(s.dataset.star) <= n));
  });
  form.addEventListener('submit', (e) => { e.preventDefault(); saveBookForm(form, isNew ? null : b.id); });
  apply();

  // Capa escolhida: miniatura com opção de remover
  const showCover = () => {
    const url = form.elements.cover.value;
    $('#bCover').innerHTML = url ? `<img src="${esc(url)}" alt="Capa" referrerpolicy="no-referrer">
      <span class="muted">Capa do Google Books</span><button type="button" class="btn btn-ghost" data-uncover>Remover capa</button>` : '';
  };
  showCover();

  // Busca: o Enter no campo de busca busca em vez de enviar o formulário
  let results = [];
  const doSearch = async () => {
    const q = $('#bSearch').value.trim();
    const box = $('#bResults');
    if (!q) { toast('Digite o título, autor ou ISBN'); return; }
    box.innerHTML = '<p class="muted">Buscando…</p>';
    try {
      results = await searchBooks(q);
      box.innerHTML = results.length ? results.map((r, k) => `
        <button type="button" class="result" data-pick="${k}">
          ${r.cover ? `<img src="${esc(r.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="no-cover">sem capa</span>'}
          <span><b>${esc(r.title)}</b><small>${esc([r.author, r.year, r.pages ? `${r.pages} páginas` : ''].filter(Boolean).join(' · '))}</small></span>
        </button>`).join('') : '<p class="muted">Nada encontrado. Tente outras palavras ou preencha à mão.</p>';
    } catch (err) {
      box.innerHTML = err.message === 'limite'
        ? '<p class="muted">O Google limitou as buscas agora. Tente de novo em alguns minutos ou preencha à mão.</p>'
        : '<p class="muted">Não consegui buscar agora (sem internet?). Preencha à mão.</p>';
    }
  };
  $('#bSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
  form.addEventListener('click', (e) => {
    if (e.target.closest('[data-search]')) doSearch();
    if (e.target.closest('[data-uncover]')) { form.elements.cover.value = ''; showCover(); }
    const pick = e.target.closest('[data-pick]');
    if (!pick) return;
    const r = results[Number(pick.dataset.pick)];
    form.elements.title.value = r.title;
    form.elements.author.value = r.author;
    form.elements.cover.value = r.cover;
    if (r.pages && form.querySelector('input[name="mode"]:checked').value === 'pages') form.elements.total.value = r.pages;
    $('#bResults').innerHTML = '';
    showCover();
    toast('Dados preenchidos. Confira e salve.');
  });
}

/*
  Google Books: busca pública, não precisa de login.
  Pedimos só os campos que usamos (fields=...) para a resposta vir pequena.
  Um número de 10 ou 13 dígitos é tratado como ISBN.
*/
async function searchBooks(q) {
  const digits = q.replace(/[-\s]/g, '');
  const query = /^(\d{9}[\dX]|\d{13})$/i.test(digits) ? `isbn:${digits}` : q;
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=10&printType=books`
    + '&fields=items(volumeInfo(title,subtitle,authors,pageCount,publishedDate,imageLinks))';
  // Com a chave do projeto (config.js) o limite de buscas é bem maior; sem ela, o Google limita muito.
  // Se a chave não tiver a Books API ativada, tenta sem chave.
  const key = (window.APP_CONFIG || {}).GOOGLE_API_KEY;
  let res = key ? await fetch(`${url}&key=${encodeURIComponent(key)}`) : null;
  if (!res || !res.ok) res = await fetch(url);
  if (!res.ok) throw new Error(res.status === 429 ? 'limite' : `Google Books ${res.status}`);
  const data = await res.json();
  return (data.items || []).map(({ volumeInfo: v }) => {
    const img = (v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail)) || '';
    return {
      title: [v.title, v.subtitle].filter(Boolean).join(': ').slice(0, 120),
      author: (v.authors || []).join(', ').slice(0, 80),
      pages: v.pageCount || 0,
      year: (v.publishedDate || '').slice(0, 4),
      // A capa vem com http e um efeito de "página dobrada"; trocamos por https e tiramos o efeito
      cover: img.replace(/^http:/, 'https:').replace('&edge=curl', ''),
    };
  }).filter((r) => r.title);
}

function saveBookForm(form, id) {
  const fd = new FormData(form);
  const fail = (msg) => { $('#bErr').textContent = msg; };
  const title = String(fd.get('title') || '').trim();
  const mode = fd.get('mode') === 'chapters' ? 'chapters' : 'pages';
  const names = String(fd.get('names') || '').split('\n').map((s) => s.trim()).filter(Boolean);
  let total = parseInt(fd.get('total'), 10);
  if (!title) return fail('Informe o título.');
  if (mode === 'chapters' && !(total > 0) && names.length) total = names.length; // só os nomes já bastam
  if (!(total > 0)) return fail(mode === 'chapters' ? 'Informe o número de capítulos.' : 'Informe o número de páginas.');
  const old = id ? bookById(id) : null;
  const status = BOOK_STATUS[fd.get('status')] ? fd.get('status') : 'reading';
  const extra = {}; // progresso, datas e nota que mudam conforme a situação

  if (status === 'done') {
    // Já li: livro completo, com as datas informadas. Nenhum registro de leitura é criado.
    const started = String(fd.get('started') || '') || null;
    const finished = String(fd.get('finished') || '') || today();
    if (finished > today()) return fail('A data de término não pode ser no futuro.');
    if (started && started > finished) return fail('A data de início precisa ser antes do término.');
    Object.assign(extra, {
      progress: total, chaptersDone: Array.from({ length: total }, (_, k) => k),
      started, finished, rating: Number(fd.get('rating')) || 0,
    });
  } else {
    // Progresso anterior: só aplica se você mudou o número (ou o modo), para não bagunçar capítulos marcados fora de ordem
    const n = Math.max(0, parseInt(fd.get('progress'), 10) || 0);
    if (n > total) return fail(`O progresso não pode passar de ${total}.`);
    if (!old || n !== bookDone(old) || mode !== old.mode) {
      Object.assign(extra, { progress: n, chaptersDone: Array.from({ length: Math.min(n, total) }, (_, k) => k) });
    }
    if (old && old.status === 'done') Object.assign(extra, { finished: null }); // saiu de "lido"
    if (!old) extra.started = status === 'reading' ? today() : null;
    else if (status === 'reading' && !old.started) extra.started = today();
  }

  const b = normalizeBook({
    ...(old || {}), id: id || undefined, title, author: fd.get('author'), mode, total, chapterNames: names, cover: fd.get('cover'),
    status, color: fd.get('color') || (old && old.color), ...extra,
  }, B.books.length);
  if (B.askFinish === b.id) B.askFinish = null;
  if (old) B.books[B.books.indexOf(old)] = b; else B.books.push(b);
  booksChanged();
  syncNow(true);
  toast(old ? 'Livro salvo' : 'Livro adicionado');
  go(old ? `#/livro/${encodeURIComponent(b.id)}` : '#/leitura');
  return undefined;
}

/* ---------- 8. Tela: meta de leitura ---------- */
function renderReadingGoal() {
  setHeader('Meta de leitura', true);
  const g = B.goal;
  view.innerHTML = `
    <form id="gForm" autocomplete="off" novalidate>
      <span class="form-label">Medir a meta diária por</span>
      <div class="segmented three">
        ${Object.keys(READ_UNITS).map((k) => `<label><input type="radio" name="type" value="${k}" ${g.type === k ? 'checked' : ''}><span>${READ_UNITS[k][1][0].toUpperCase() + READ_UNITS[k][1].slice(1)}</span></label>`).join('')}
      </div>
      <label class="form-label" for="gDaily" id="gDailyLabel"></label>
      <input id="gDaily" name="daily" class="text-input short" type="number" inputmode="numeric" min="0" max="2000" value="${g.daily || ''}">
      <p class="muted hint">Deixe em branco para não ter meta diária.</p>
      <label class="form-label" for="gYear">Livros no ano</label>
      <input id="gYear" name="year" class="text-input short" type="number" inputmode="numeric" min="0" max="500" value="${g.year || ''}">
      <label class="check-row"><input type="checkbox" name="asHabit" ${g.asHabit ? 'checked' : ''}>
        <span>Contar a meta diária como hábito<small>Aparece na aba Hábitos e é marcada sozinha quando você bate a meta, com sequência e medalhas.</small></span></label>
      <div class="form-actions"><button type="submit" class="btn btn-primary">Salvar</button></div>
    </form>`;
  const form = $('#gForm');
  const apply = () => { $('#gDailyLabel').textContent = `Quantos ${READ_UNITS[form.querySelector('input[name="type"]:checked').value][1]} por dia`; };
  form.addEventListener('change', apply);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    B.goal = {
      type: READ_UNITS[fd.get('type')] ? fd.get('type') : 'pages',
      daily: Math.max(0, parseInt(fd.get('daily'), 10) || 0),
      year: Math.max(0, parseInt(fd.get('year'), 10) || 0),
      asHabit: fd.get('asHabit') === 'on',
    };
    saveBooksLocal();
    if (typeof checkNewMedals === 'function') checkNewMedals();
    toast('Meta salva');
    go('#/leitura');
  });
  apply();
}

// Hábito automático "Leitura" (o habits.js mostra junto com os outros)
function readingHabit() {
  if (!B.goal.asHabit || !B.goal.daily || !tabVisible('leitura')) return null;
  return { id: 'leitura', name: 'Leitura', kind: 'reading', target: B.goal.daily, step: null, unit: READ_UNITS[B.goal.type][1], color: '#9887ef', created: readingFirstDate() || today() };
}

/* ---------- 9. Toques ---------- */
view.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action^="b-"]');
  if (!el) return;
  const r = route();
  const b = r.name === 'livro' || r.name === 'livro-editar' ? bookById(decodeURIComponent(r.arg || '')) : bookById(el.dataset.id);
  switch (el.dataset.action) {
    case 'b-open': go(`#/livro/${encodeURIComponent(el.dataset.id)}`); break;
    case 'b-new': go('#/livro-novo'); break;
    case 'b-goal': go('#/meta-leitura'); break;
    case 'b-edit': go(`#/livro-editar/${encodeURIComponent(b.id)}`); break;
    case 'b-start':
      if (b.status === 'done') { // ler de novo um livro já lido: zera o progresso
        b.progress = 0; b.chaptersDone = []; b.finished = null; b.rating = 0;
      }
      if (b.status !== 'dropped' || !b.started) b.started = today(); // retomar um abandonado mantém o início
      b.status = 'reading';
      booksChanged(); renderBook(b.id);
      break;
    case 'b-drop':
      if (!confirm(`Marcar ${b.title} como abandonado?`)) return;
      b.status = 'dropped'; booksChanged(); go('#/leitura');
      break;
    case 'b-page': {
      const input = $('#bPage');
      input.value = Math.min(b.total, (parseInt(input.value, 10) || 0) + Number(el.dataset.d));
      break;
    }
    case 'b-timer':
      ensureAudio();
      if (B.timer) { // parar: passa os minutos para o campo
        const min = Math.max(1, Math.round(timerSeconds() / 60));
        B.timer = null;
        saveBooksLocal();
        renderBook(b.id);
        $('#bMin').value = min;
        toast(`${min} min de leitura. Confira e salve.`);
      } else {
        B.timer = { bookId: b.id, start: Date.now() };
        saveBooksLocal();
        renderBook(b.id);
      }
      break;
    case 'b-save': {
      const minutes = Math.max(0, parseInt($('#bMin').value, 10) || 0);
      let pages = 0;
      if (b.mode === 'pages') {
        const page = Math.min(b.total, Math.max(0, parseInt($('#bPage').value, 10) || 0));
        pages = page - b.progress;
        b.progress = page;
      }
      if (!pages && !minutes) { toast(b.mode === 'pages' ? 'Informe a página em que parou ou os minutos' : 'Informe os minutos'); return; }
      logReading(b, { pages, minutes });
      booksChanged();
      toast([pages ? `${pages > 0 ? '+' : ''}${pages} páginas` : '', minutes ? `${minutes} min` : ''].filter(Boolean).join(' · ') + ' registrados');
      renderBook(b.id);
      break;
    }
    case 'b-chapter': {
      const k = Number(el.dataset.k);
      const on = b.chaptersDone.includes(k);
      b.chaptersDone = on ? b.chaptersDone.filter((x) => x !== k) : [...b.chaptersDone, k].sort((x, y) => x - y);
      logReading(b, { chapters: on ? -1 : 1 });
      booksChanged();
      navigator.vibrate?.(30);
      renderBook(b.id);
      break;
    }
    case 'b-rate': b.rating = Number(el.dataset.n); saveBooksLocal(); renderBook(b.id); break;
    case 'b-finish':
      b.status = 'done';
      b.finished = today();
      B.askFinish = null;
      booksChanged();
      toast(`Livro concluído: ${b.title} 📚`);
      navigator.vibrate?.([80, 60, 200]);
      renderBook(b.id);
      break;
    case 'b-note': {
      const text = $('#nText').value.trim();
      if (!text) { toast('Escreva a anotação'); return; }
      const page = parseInt($('#nPage').value, 10);
      B.notes.push({ id: uid('n'), bookId: b.id, page: page > 0 ? page : null, text, date: today() });
      booksChanged();
      renderBook(b.id);
      break;
    }
    case 'b-note-del':
      if (!confirm('Apagar esta anotação?')) return;
      B.notes = B.notes.filter((n) => n.id !== el.dataset.id);
      booksChanged(); renderBook(b.id);
      break;
    case 'b-log-del': {
      const entry = B.log.find((x) => x.id === el.dataset.id);
      if (!entry || !confirm('Apagar este registro de leitura?')) return;
      if (b.mode === 'pages' && entry.pages) b.progress = Math.min(b.total, Math.max(0, b.progress - entry.pages));
      B.log = B.log.filter((x) => x.id !== entry.id);
      booksChanged(); renderBook(b.id);
      break;
    }
    case 'b-delete':
      if (!confirm(`Excluir ${b.title}? As leituras e anotações dele também serão apagadas.`)) return;
      B.books = B.books.filter((x) => x.id !== b.id);
      B.log = B.log.filter((x) => x.bookId !== b.id);
      B.notes = B.notes.filter((x) => x.bookId !== b.id);
      if (B.timer && B.timer.bookId === b.id) B.timer = null;
      booksChanged(); syncNow(true);
      toast('Livro excluído');
      go('#/leitura');
      break;
    default: break;
  }
});
