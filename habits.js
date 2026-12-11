'use strict';
/*
  HÁBITOS: marcar o dia, metas por quantidade (ex.: água de 500 em 500 ml) e medalhas.
  Este arquivo é carregado depois do app.js e usa as funções dele ($, esc, store, toast, today,
  setHeader, go, render, syncNow...). As telas ficam nas rotas #/habitos e #/habito/<id>.

  Dados guardados no aparelho:
  - habits:   [{ id, name, kind: 'check' | 'count', target, step, unit, color, created }]
  - habitLog: { '2026-12-10': { agua: 1500, 'sem-alcool': 1 } }  → o valor de cada hábito em cada dia
*/

/* ---------- 1. Dados ---------- */
const HABIT_DEFAULTS = [
  { id: 'agua', name: 'Água', kind: 'count', target: 2000, step: 500, unit: 'ml', color: PALETTE[0] },
  { id: 'sem-instagram', name: 'Dia sem Instagram', kind: 'check', color: PALETTE[4] },
  { id: 'sem-alcool', name: 'Dia sem álcool', kind: 'check', color: PALETTE[6] },
];

function normalizeHabit(h, i) {
  const kind = h.kind === 'count' ? 'count' : 'check';
  const target = kind === 'count' ? Math.max(1, Number(h.target) || 1) : null;
  return {
    id: String(h.id || `h${Date.now().toString(36)}${i}`),
    name: String(h.name || '').trim() || `Hábito ${i + 1}`,
    kind,
    target,
    step: kind === 'count' ? Math.min(target, Math.max(1, Number(h.step) || target)) : null,
    unit: kind === 'count' ? String(h.unit || '').trim() : '',
    color: /^#[0-9a-f]{6}$/i.test(h.color || '') ? h.color : PALETTE[i % PALETTE.length],
    created: /^\d{4}-\d{2}-\d{2}$/.test(h.created || '') ? h.created : today(),
  };
}

const H = {
  habits: (store.get('habits', null) || HABIT_DEFAULTS).map(normalizeHabit),
  log: store.get('habitLog', {}),
  // true = mudou aqui e ainda não foi para a planilha
  dirty: store.get('habitsDirty', false),
  // medalhas que você já viu (para comemorar só as novas)
  seen: store.get('medalsSeen', null),
  day: null, // dia selecionado na tela (null = hoje)
};
const saveHabitsLocal = () => { store.set('habits', H.habits); store.set('habitLog', H.log); store.set('habitsDirty', H.dirty); };

/* ---------- 2. Contas: valor do dia, sequência (streak) e medalhas ---------- */
const addDaysISO = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return isoDate(new Date(y, m - 1, d + n)); };
// Seus hábitos + o hábito automático de leitura (vem do books.js, quando há meta diária)
const allHabits = () => {
  const r = typeof readingHabit === 'function' ? readingHabit() : null;
  return r ? [...H.habits, r] : H.habits;
};
const habitValue = (date, id) => (id === 'leitura' && typeof readingDayTotal === 'function'
  ? readingDayTotal(date) // a leitura não é marcada aqui: vem do que você registrou na aba Leitura
  : (H.log[date] || {})[id] || 0);
const habitDone = (h, date) => (h.kind === 'check' ? habitValue(date, h.id) >= 1 : habitValue(date, h.id) >= h.target);

// Dias seguidos cumpridos, contando para trás a partir de "end"
function streakEnding(test, end) {
  let n = 0;
  for (let d = end; test(d) && n < 5000; d = addDaysISO(d, -1)) n++;
  return n;
}
// Sequência atual: se hoje ainda não foi cumprido, ela continua valendo a partir de ontem
const currentStreak = (test) => (test(today()) ? streakEnding(test, today()) : streakEnding(test, addDaysISO(today(), -1)));

// Maior sequência de todos os tempos, percorrendo do dia mais antigo registrado até hoje
function bestStreak(test) {
  const firstRead = typeof readingFirstDate === 'function' ? readingFirstDate() : null;
  const dates = [...Object.keys(H.log), ...(firstRead ? [firstRead] : [])].sort();
  if (!dates.length) return 0;
  let best = 0; let run = 0;
  for (let d = dates[0]; d <= today(); d = addDaysISO(d, 1)) {
    run = test(d) ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

// Dia perfeito = todos os hábitos cumpridos
const perfectDay = (date) => { const list = allHabits(); return list.length > 0 && list.every((h) => habitDone(h, date)); };

const MEDALS = [
  { days: 3, name: 'Primeiros passos', tier: 'start' },
  { days: 7, name: 'Uma semana', tier: 'bronze' },
  { days: 30, name: 'Um mês', tier: 'silver' },
  { days: 100, name: 'Cem dias', tier: 'gold' },
  { days: 365, name: 'Um ano', tier: 'diamond' },
];

// Para cada hábito (e para os dias perfeitos): melhor sequência, sequência atual, medalhas e a próxima meta
function medalBoard() {
  const list = allHabits();
  const tracks = [
    ...list.map((h) => ({ key: h.id, label: h.name, color: h.color, test: (d) => habitDone(h, d) })),
    ...(list.length > 1 ? [{ key: 'perfeito', label: 'Dias perfeitos', color: '#e6b450', test: perfectDay }] : []),
  ];
  return tracks.map((t) => {
    const best = bestStreak(t.test);
    return {
      ...t, best, current: currentStreak(t.test),
      earned: MEDALS.filter((m) => best >= m.days),
      next: MEDALS.find((m) => best < m.days) || null,
    };
  });
}
const earnedKeys = (board) => board.flatMap((t) => t.earned.map((m) => `${t.key}:${m.days}`));

// Depois de cada marcação: comemora as medalhas novas (só uma vez cada)
function checkNewMedals() {
  const board = medalBoard();
  const keys = earnedKeys(board);
  if (!H.seen) { H.seen = keys; store.set('medalsSeen', H.seen); return; } // primeira vez: não comemora o passado
  const fresh = keys.filter((k) => !H.seen.includes(k));
  if (!fresh.length) return;
  const [key, days] = fresh[fresh.length - 1].split(':');
  const t = board.find((x) => x.key === key);
  const m = MEDALS.find((x) => x.days === Number(days));
  toast(`🏅 Nova medalha: ${m.name} · ${t.label}`);
  navigator.vibrate?.([80, 60, 80, 60, 200]);
  H.seen.push(...fresh);
  store.set('medalsSeen', H.seen);
}

/* ---------- 3. Marcar ---------- */
let habitSyncTimer;
function setHabitValue(date, id, value) {
  const day = { ...(H.log[date] || {}) };
  if (value > 0) day[id] = value; else delete day[id];
  if (Object.keys(day).length) H.log[date] = day; else delete H.log[date];
  H.dirty = true;
  saveHabitsLocal();
  checkNewMedals();
  // Espera você parar de tocar por alguns segundos e então envia para a planilha, em silêncio
  clearTimeout(habitSyncTimer);
  habitSyncTimer = setTimeout(() => syncNow(false), 4000);
}

/* ---------- 4. Sincronização (chamada pelo syncNow do app.js) ---------- */
async function syncHabits(interactive) {
  const flat = () => Object.entries(H.log).flatMap(([date, vals]) => Object.entries(vals).map(([id, value]) => ({ date, id, value })))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (H.dirty) {
    await Sheets.saveHabits(H.habits, flat(), interactive);
    H.dirty = false;
  } else {
    const remote = await Sheets.loadHabits(interactive);
    if (remote.habits.length) {
      H.habits = remote.habits.map(normalizeHabit);
      H.log = {};
      remote.log.forEach(({ date, id, value }) => { if (value > 0) (H.log[date] = H.log[date] || {})[id] = value; });
    } else if (H.habits.length) {
      await Sheets.saveHabits(H.habits, flat(), interactive); // planilha ainda sem hábitos: envia os daqui
    }
  }
  saveHabitsLocal();
}

/* ---------- 5. Tela: hábitos do dia ---------- */
const fmtQty = (v, h) => `${fmtNum(v)}${h.unit ? ` ${h.unit}` : ''}`;

function dayLabel(iso) {
  if (iso === today()) return 'Hoje';
  if (iso === addDaysISO(today(), -1)) return 'Ontem';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
}

function medalIcon(m, size = 52) {
  return `<span class="medal ${m.tier}" style="width:${size}px;height:${size}px"><b>${m.days}</b></span>`;
}

function renderHabits() {
  if (!H.day || H.day > today()) H.day = today();
  const day = H.day;
  // Acima do título: a data de hoje, ou "Ontem" / a data do dia que você escolheu marcar
  const kicker = day === today()
    ? new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
    : `Marcando: ${dayLabel(day).toLowerCase()}`;
  setHeader('Hábitos', false, { kicker });

  /*
    Semanas (segunda a domingo), lado a lado numa faixa que rola para o lado.
    O CSS "scroll-snap" faz cada arrasto parar certinho numa semana, sem código de gesto.
    Tocar num dia passado permite marcar o que você esqueceu. O anel mostra quanto do dia foi cumprido.
  */
  const list = allHabits();
  const ring = (d) => {
    const doneN = list.filter((h) => habitDone(h, d)).length;
    const pct = list.length ? Math.round((doneN / list.length) * 100) : 0;
    const [y, m, dd] = d.split('-').map(Number);
    const wd = DAY_SHORT[new Date(y, m - 1, dd).getDay()].charAt(0);
    if (d > today()) return `<span class="hd future"><span class="wd-name">${wd}</span><span class="hd-ring"><span>${dd}</span></span></span>`;
    return `<button class="hd ${d === day ? 'selected' : ''} ${pct === 100 ? 'perfect' : ''}" data-action="h-day" data-date="${d}" aria-label="${esc(dayLabel(d))}: ${doneN} de ${list.length}">
      <span class="wd-name">${wd}</span>
      <span class="hd-ring" style="--p:${pct}%"><span>${dd}</span></span></button>`;
  };
  // Segunda-feira da semana de uma data (getDay: domingo = 0, segunda = 1...)
  const mondayOf = (d) => { const [y, m, dd] = d.split('-').map(Number); return addDaysISO(d, -((new Date(y, m - 1, dd).getDay() + 6) % 7)); };
  const WEEKS = 26; // cerca de 6 meses para trás
  const mondays = Array.from({ length: WEEKS }, (_, k) => addDaysISO(mondayOf(today()), (k - WEEKS + 1) * 7));
  const strip = mondays.map((mon) => `<div class="week-page">${Array.from({ length: 7 }, (_, k) => ring(addDaysISO(mon, k))).join('')}</div>`).join('');
  // Semana que aparece primeiro: a do dia escolhido (para não pular de volta ao marcar um dia antigo)
  const startPage = Math.max(0, mondays.indexOf(mondayOf(day)));

  const doneToday = list.filter((h) => habitDone(h, day)).length;
  const board = medalBoard();
  const perfectTrack = board.find((t) => t.key === 'perfeito');

  const cards = list.map((h) => {
    const t = board.find((x) => x.key === h.id);
    const done = habitDone(h, day);
    const streak = t.current ? `Sequência: ${t.current} ${t.current === 1 ? 'dia' : 'dias'}` : 'Sem sequência ainda';
    const record = t.best > t.current ? ` · recorde ${t.best}` : '';
    const edit = `<button class="icon-btn h-edit" data-action="h-edit" data-id="${esc(h.id)}" aria-label="Editar ${esc(h.name)}">✎</button>`;
    if (h.kind === 'reading') {
      // Leitura: marcada sozinha a partir da aba Leitura; o botão leva até lá
      const v = habitValue(day, h.id);
      return `<div class="habit count ${done ? 'done' : ''}" style="--wc:${esc(h.color)}">
        <div class="habit-main"><span class="habit-text"><b>${esc(h.name)}</b><small>${fmtQty(v, h)} de ${fmtQty(h.target, h)} · ${streak}${record}</small></span></div>${edit}
        <div class="habit-bar"><div style="width:${Math.min(100, (v / h.target) * 100)}%"></div></div>
        <div class="habit-steps one"><button class="btn" data-action="h-reading">Registrar leitura ›</button></div></div>`;
    }
    if (h.kind === 'check') {
      return `<div class="habit ${done ? 'done' : ''}" style="--wc:${esc(h.color)}">
        <button class="habit-main" data-action="h-toggle" data-id="${esc(h.id)}" aria-pressed="${done}">
          <span class="habit-text"><b>${esc(h.name)}</b><small>${streak}${record}</small></span>
          <span class="habit-check" aria-hidden="true">${done ? '✓' : ''}</span>
        </button>${edit}</div>`;
    }
    const v = habitValue(day, h.id);
    return `<div class="habit count ${done ? 'done' : ''}" style="--wc:${esc(h.color)}">
      <div class="habit-main">
        <span class="habit-text"><b>${esc(h.name)}</b><small>${fmtQty(v, h)} de ${fmtQty(h.target, h)} · ${streak}${record}</small></span>
      </div>${edit}
      <div class="habit-bar"><div style="width:${Math.min(100, (v / h.target) * 100)}%"></div></div>
      <div class="habit-steps">
        <button class="btn" data-action="h-step" data-id="${esc(h.id)}" data-d="-1" ${v ? '' : 'disabled'}>− ${fmtQty(h.step, h)}</button>
        <button class="btn btn-primary" data-action="h-step" data-id="${esc(h.id)}" data-d="1">+ ${fmtQty(h.step, h)}</button>
      </div></div>`;
  }).join('');

  // Medalhas conquistadas e a próxima de cada hábito
  const earned = board.flatMap((t) => t.earned.map((m) => ({ m, t }))).sort((a, b) => b.m.days - a.m.days);
  const medals = earned.length
    ? `<div class="medal-grid">${earned.map(({ m, t }) => `<div class="medal-item">${medalIcon(m)}
        <b>${esc(m.name)}</b><small>${esc(t.label)}</small></div>`).join('')}</div>`
    : '<p class="muted">Cumpra um hábito 3 dias seguidos para ganhar a primeira medalha.</p>';
  const nexts = board.filter((t) => t.next).map((t) => `<div class="next-medal">
      ${medalIcon(t.next, 34)}
      <div><b>${esc(t.label)}</b><small>${Math.min(t.current, t.next.days)} de ${t.next.days} dias seguidos para "${esc(t.next.name)}"</small>
        <div class="habit-bar small" style="--wc:${esc(t.color)}"><div style="width:${(Math.min(t.current, t.next.days) / t.next.days) * 100}%"></div></div></div></div>`).join('');

  view.innerHTML = `
    <section class="week habit-week" aria-label="Últimos 7 dias">
      <div class="week-head"><span>${doneToday} de ${list.length} ${day === today() ? 'hoje' : 'neste dia'}</span>
        <b>${perfectTrack && perfectTrack.current ? `${perfectTrack.current} ${perfectTrack.current === 1 ? 'dia perfeito' : 'dias perfeitos'} seguidos` : ''}</b></div>
      <div class="week-pager" id="hPager">${strip}</div>
      <div class="week-nav">
        <button class="icon-btn" data-action="h-week" data-d="-1" aria-label="Semana anterior">‹</button>
        <span id="hWeekLabel"></span>
        <button class="icon-btn" data-action="h-week" data-d="1" aria-label="Próxima semana">›</button>
      </div></section>
    ${list.length ? cards : '<p class="muted">Nenhum hábito ainda. Toque no + para criar.</p>'}
    <button class="list-row add-row" data-action="h-new">+ Novo hábito</button>
    <section class="panel medals"><h2>Medalhas</h2>${medals}
      ${nexts ? `<div class="section-title" style="margin-top:18px">Próximas</div>${nexts}` : ''}</section>`;

  // Abre já na semana do dia escolhido e atualiza o rótulo ("Esta semana", "24 nov – 30 nov") ao arrastar
  const pager = $('#hPager');
  const fmtShort = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', ''); };
  const pageNow = () => Math.round(pager.scrollLeft / pager.clientWidth);
  const label = () => {
    const k = Math.min(WEEKS - 1, Math.max(0, pageNow()));
    const ago = WEEKS - 1 - k;
    $('#hWeekLabel').textContent = ago === 0 ? 'Esta semana' : ago === 1 ? 'Semana passada' : `${fmtShort(mondays[k])} – ${fmtShort(addDaysISO(mondays[k], 6))}`;
    document.querySelector('[data-action="h-week"][data-d="1"]').disabled = ago === 0;
    document.querySelector('[data-action="h-week"][data-d="-1"]').disabled = k === 0;
  };
  pager.scrollLeft = startPage * pager.clientWidth;
  label();
  pager.addEventListener('scroll', label, { passive: true });
}

// Setas ‹ ›: andam uma semana (útil no computador, onde não dá para arrastar com o dedo)
function moveHabitWeek(d) {
  const pager = $('#hPager');
  pager.scrollBy({ left: d * pager.clientWidth, behavior: 'smooth' });
}

/* ---------- 6. Tela: criar ou editar hábito ---------- */
function renderHabitForm(id) {
  const isNew = !id;
  const h = isNew ? normalizeHabit({ name: '', kind: 'check', color: PALETTE[H.habits.length % PALETTE.length] }, H.habits.length)
    : H.habits.find((x) => x.id === id);
  if (!h) { go('#/habitos'); return; }
  if (isNew) h.name = '';
  setHeader(isNew ? 'Novo hábito' : `Editar ${h.name}`, true);
  view.innerHTML = `
    <form id="hForm" autocomplete="off" novalidate>
      <label class="form-label" for="hName">Nome</label>
      <input id="hName" name="name" class="text-input" maxlength="40" value="${esc(h.name)}" placeholder="Ex.: Ler 10 páginas, Dia sem doce">
      <span class="form-label">Tipo</span>
      <div class="segmented">
        <label><input type="radio" name="kind" value="check" ${h.kind === 'check' ? 'checked' : ''}><span>Sim ou não</span></label>
        <label><input type="radio" name="kind" value="count" ${h.kind === 'count' ? 'checked' : ''}><span>Quantidade</span></label>
      </div>
      <p class="muted hint" id="hHint"></p>
      <div data-field="count" class="row3">
        <label><span class="form-label">Meta</span>
          <input name="target" class="text-input" type="number" inputmode="numeric" min="1" value="${h.target || ''}" placeholder="2000"></label>
        <label><span class="form-label">Passo</span>
          <input name="step" class="text-input" type="number" inputmode="numeric" min="1" value="${h.step || ''}" placeholder="500"></label>
        <label><span class="form-label">Unidade</span>
          <input name="unit" class="text-input" maxlength="12" value="${esc(h.unit)}" placeholder="ml"></label>
      </div>
      <span class="form-label">Cor</span>
      <div class="swatches">${PALETTE.map((c, k) => `
        <label style="background:${c}" aria-label="Cor ${k + 1}"><input type="radio" name="color" value="${c}" ${h.color === c ? 'checked' : ''}></label>`).join('')}</div>
      <p id="hErr" style="color:var(--danger)"></p>
      <div class="form-actions">
        ${isNew ? '' : `<button type="button" class="btn btn-ghost btn-danger" data-action="h-delete" data-id="${esc(h.id)}">Excluir</button>`}
        <button type="submit" class="btn btn-primary">${isNew ? 'Criar hábito' : 'Salvar'}</button>
      </div>
    </form>`;
  const form = $('#hForm');
  const apply = () => {
    const kind = form.querySelector('input[name="kind"]:checked').value;
    form.querySelector('[data-field="count"]').hidden = kind !== 'count';
    $('#hHint').textContent = kind === 'count'
      ? 'Você soma aos poucos ao longo do dia. Ex.: água com meta 2000, passo 500 (cada toque soma 500) e unidade ml.'
      : 'Um toque marca o dia como cumprido. Ex.: Dia sem álcool, Terço, Ler o ponto de Caminho.';
  };
  form.addEventListener('change', (e) => { if (e.target.name === 'kind') apply(); });
  form.addEventListener('submit', (e) => { e.preventDefault(); saveHabitForm(form, isNew ? null : h.id); });
  apply();
}

function saveHabitForm(form, id) {
  const fd = new FormData(form);
  const fail = (msg) => { $('#hErr').textContent = msg; };
  const name = String(fd.get('name') || '').trim();
  const kind = fd.get('kind') === 'count' ? 'count' : 'check';
  if (!name) return fail('Dê um nome ao hábito.');
  if (H.habits.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) return fail('Já existe um hábito com esse nome.');
  const target = parseInt(fd.get('target'), 10);
  const step = parseInt(fd.get('step'), 10);
  if (kind === 'count') {
    if (!(target > 0)) return fail('Informe a meta do dia (ex.: 2000).');
    if (!(step > 0) || step > target) return fail('O passo precisa ser maior que zero e no máximo a meta (ex.: 500).');
  }
  const old = id ? H.habits.find((x) => x.id === id) : null;
  const h = normalizeHabit({
    ...(old || {}), id: id || undefined, name, kind, target, step, unit: fd.get('unit'),
    color: fd.get('color') || (old && old.color),
  }, H.habits.length);
  if (old) H.habits[H.habits.indexOf(old)] = h; else H.habits.push(h);
  H.dirty = true;
  saveHabitsLocal();
  syncNow(true);
  toast(old ? 'Hábito salvo' : 'Hábito criado');
  go('#/habitos');
  return undefined;
}

/* ---------- 7. Toques na tela de hábitos ---------- */
view.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action^="h-"]');
  if (!b) return;
  const h = H.habits.find((x) => x.id === b.dataset.id);
  const day = H.day || today();
  switch (b.dataset.action) {
    case 'h-toggle':
      setHabitValue(day, h.id, habitDone(h, day) ? 0 : 1);
      navigator.vibrate?.(30);
      renderHabits();
      break;
    case 'h-step': {
      const before = habitDone(h, day);
      const v = Math.max(0, habitValue(day, h.id) + Number(b.dataset.d) * h.step);
      setHabitValue(day, h.id, v);
      navigator.vibrate?.(30);
      if (!before && habitDone(h, day)) toast(`Meta de ${h.name.toLowerCase()} batida!`);
      renderHabits();
      break;
    }
    case 'h-day': H.day = b.dataset.date; renderHabits(); break;
    case 'h-week': moveHabitWeek(Number(b.dataset.d)); break;
    case 'h-edit': go(b.dataset.id === 'leitura' ? '#/meta-leitura' : `#/habito/${encodeURIComponent(h.id)}`); break;
    case 'h-reading': go('#/leitura'); break;
    case 'h-new': go('#/habito'); break;
    case 'h-delete':
      if (!confirm(`Excluir o hábito ${h.name}? Os registros dele também serão apagados.`)) return;
      H.habits = H.habits.filter((x) => x.id !== h.id);
      Object.keys(H.log).forEach((d) => { delete H.log[d][h.id]; if (!Object.keys(H.log[d]).length) delete H.log[d]; });
      H.dirty = true;
      saveHabitsLocal();
      syncNow(true);
      toast('Hábito excluído');
      go('#/habitos');
      break;
    default: break;
  }
});

// Depois que todos os scripts carregarem (inclusive o books.js): na primeira vez, só anota as medalhas que já existem
document.addEventListener('DOMContentLoaded', checkNewMedals);
