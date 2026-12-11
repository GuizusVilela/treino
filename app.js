'use strict';

/* =====================================================================
   1. UTILITÁRIOS
   ===================================================================== */
const CFG = window.APP_CONFIG || {};
const $ = (sel) => document.querySelector(sel);
const view = $('#view');

// Escapa texto antes de colocar no HTML (evita que um nome com "<script>" vire código)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDate(new Date());
const fmtDate = (iso) => { const [, m, d] = String(iso).split('-'); return d ? `${d}/${m}` : iso; };
const fmtNum = (n) => (Math.round(n * 10) / 10).toLocaleString('pt-BR');
const fmtKg = (w) => (w === null || w === undefined || w === '' ? '' : `${fmtNum(w)} kg`);
const fmtClock = (s) => `${Math.floor(s / 60)}:${pad(s % 60)}`;
const hasWeight = (w) => w !== null && w !== undefined && w !== '';
// Tempo de corrida: 1:05:30 ou 25:30
function fmtDuration(totalSec) {
  const t = Math.max(0, Math.round(totalSec));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(t % 60)}` : `${m}:${pad(t % 60)}`;
}
// Ritmo: segundos por km → "5:32"
const fmtPace = (secPerKm) => { const t = Math.round(secPerKm); return `${Math.floor(t / 60)}:${pad(t % 60)}`; };
const fmtKm = (km) => (Math.round(km * 100) / 100).toLocaleString('pt-BR');
// Aceita "25:30", "1:05:00" ou só "30" (minutos)
function parseDuration(text) {
  const parts = String(text).trim().split(':').map((p) => Number(p));
  if (!parts.length || parts.some((p) => !Number.isFinite(p) || p < 0)) return null;
  // Minutos e segundos depois do primeiro ":" precisam ser menores que 60 (ex.: "25:90" é inválido)
  if (parts.slice(1).some((p) => p >= 60)) return null;
  if (parts.length === 1) return parts[0] * 60;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}
const parseNum = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
// Número para mostrar num campo de texto: 22.5 → "22,5"
const toField = (n) => (n === null || n === undefined || n === '' ? '' : String(Math.round(n * 100) / 100).replace('.', ','));
// Mantém só dígitos e uma vírgula (o teclado pode mandar "." ou ",")
const cleanDecimal = (v) => String(v).replace('.', ',').replace(/[^\d,]/g, '').replace(/,(?=.*,)/g, '');

/*
  Máscara de tempo: você digita só números e os ":" entram sozinhos, da direita para a esquerda.
  "5" → "0:05" · "255" → "2:55" · "2550" → "25:50" · "12550" → "1:25:50"
*/
function maskDuration(v) {
  const d = String(v).replace(/\D/g, '').replace(/^0+/, '').slice(0, 6);
  if (!d) return '';
  if (d.length <= 2) return `0:${d.padStart(2, '0')}`;
  if (d.length <= 4) return `${d.slice(0, -2)}:${d.slice(-2)}`;
  return `${d.slice(0, -4)}:${d.slice(-4, -2)}:${d.slice(-2)}`;
}

// localStorage pode falhar (aba anônima, armazenamento cheio), então sempre com try/catch
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sem espaço: ignora */ }
  },
};

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

/* =====================================================================
   2. ESTADO (os dados do app)
   ===================================================================== */
// Paleta validada para daltonismo no fundo escuro. A ordem importa: cores vizinhas são bem diferentes.
const PALETTE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
const UNKNOWN_COLOR = '#6b7280';
const TYPES = { musculacao: 'Musculação', presenca: 'Presença', amrap: 'Contra o tempo', corrida: 'Corrida' };
// Ícones desenhados em SVG (traços simples, herdam a cor do texto)
const ICONS = {
  musculacao: '<path d="M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12"/>',
  presenca: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 9.5"/>',
  amrap: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/>',
  corrida: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16"/>',
};
const icon = (type) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[type] || ICONS.musculacao}</svg>`;
const DAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/*
  Cada exercício tem um "mode" (modo):
  - reps: séries × repetições fixas (ex.: 4×12), com carga opcional
  - max:  o máximo de repetições que conseguir em cada série (reps = null)
  - time: séries por tempo (reps = segundos, ex.: 30), com cronômetro
*/
const MAX = (name, sets = 3) => ({ name, sets, reps: null, mode: 'max' });
const TIME = (name, sets, sec) => ({ name, sets, reps: sec, mode: 'time' });
const REPS = (name, sets, reps) => ({ name, sets, reps, mode: 'reps' });
const PLAN_V4 = {
  Pull: [MAX('Barra fixa'), REPS('Puxada frontal', 4, 12), REPS('Pull down', 4, 12), REPS('Bíceps barra W', 3, 12),
    REPS('Bíceps martelo', 3, 12), REPS('Elevação lateral', 3, 12), MAX('Abdominal supra')],
  Legs: [MAX('Barra fixa'), REPS('Smith', 4, 12), REPS('Leg press 45°', 4, 12), REPS('Cadeira extensora', 3, 12),
    REPS('Cadeira flexora', 3, 12), REPS('Gêmeos em pé', 3, 15), REPS('Elevação frontal', 3, 12), MAX('Abdominal infra')],
};

const DEFAULT_WORKOUTS = [
  { name: 'Push', type: 'musculacao', color: PALETTE[0], exercises: [
    MAX('Barra fixa'),
    REPS('Supino inclinado', 4, 12),
    REPS('Voador máquina', 4, 12),
    REPS('Tríceps corda', 3, 12),
    REPS('Tríceps testa na polia', 3, 12),
    REPS('Desenvolvimento', 3, 12),
    TIME('Twist russo', 3, 30),
  ] },
  { name: 'Pull', type: 'musculacao', color: PALETTE[1], exercises: PLAN_V4.Pull },
  { name: 'Legs', type: 'musculacao', color: PALETTE[2], exercises: PLAN_V4.Legs },
  { name: 'Jiu-Jitsu', type: 'presenca', color: PALETTE[3], days: [2, 4], minutes: 60, exercises: [] },
  { name: 'Cindy', type: 'amrap', color: PALETTE[4], minutes: 20, exercises: [
    { name: 'Flexões', sets: 1, reps: 15 },
    { name: 'Agachamentos', sets: 1, reps: 10 },
    { name: 'Barras', sets: 1, reps: 5 },
  ] },
  { name: 'Corrida', type: 'corrida', color: PALETTE[5], exercises: [] },
];

// Garante que todo treino tenha todos os campos, mesmo vindo de uma versão antiga ou da planilha
function normalizeWorkout(w, i) {
  const type = TYPES[w.type] ? w.type : 'musculacao';
  return {
    name: String(w.name || '').trim() || `Treino ${i + 1}`,
    type,
    color: /^#[0-9a-f]{6}$/i.test(w.color || '') ? w.color : PALETTE[i % PALETTE.length],
    days: Array.isArray(w.days) ? w.days.map(Number).filter((d) => d >= 0 && d <= 6) : [],
    minutes: Number(w.minutes) > 0 ? Number(w.minutes) : (type === 'amrap' ? 20 : type === 'presenca' ? 60 : null),
    exercises: (w.exercises || []).filter((e) => e && e.name).map((e) => {
      const mode = type === 'musculacao' && (e.mode === 'max' || e.mode === 'time') ? e.mode : 'reps';
      return {
        name: String(e.name), sets: type === 'amrap' ? 1 : (Number(e.sets) || 3), mode,
        reps: mode === 'max' ? null : (Number(e.reps) || (mode === 'time' ? 30 : 10)),
      };
    }),
  };
}
// Como a meta aparece: "12", "máx" ou "30s"
const exTarget = (e) => (e.mode === 'max' ? 'máx' : e.mode === 'time' ? `${e.reps}s` : String(e.reps));

const state = {
  workouts: (store.get('workouts', null) || DEFAULT_WORKOUTS).map(normalizeWorkout),
  // Treino em andamento (musculação ou contra o tempo)
  session: store.get('session', null),
  // Uma linha por série (ou por registro): { id, sessionId, date, workout, exercise, set, reps, weight, minutes, note, synced }
  history: store.get('history', []),
  // true = os treinos foram alterados aqui e ainda não foram enviados à planilha
  workoutsDirty: store.get('workoutsDirty', false),
};
const save = (key) => store.set(key, state[key]);

/*
  Migrações: cada versão nova adiciona o que faltar, uma vez só.
  v2 trouxe Jiu-Jitsu e Cindy; v3 trouxe a Corrida;
  v4 atualizou Push, Pull e Legs (barra fixa, supino inclinado, twist russo e as listas novas).
*/
const SCHEMA = 4;
const schema = store.get('schema', 1);
if (schema < SCHEMA) {
  const addMissing = (names) => names.forEach((n) => {
    const def = DEFAULT_WORKOUTS.find((d) => d.name === n);
    if (!state.workouts.some((w) => w.name.toLowerCase() === n.toLowerCase())) state.workouts.push(normalizeWorkout(def, state.workouts.length));
  });
  if (schema < 2) addMissing(['Jiu-Jitsu', 'Cindy']);
  if (schema < 3) addMissing(['Corrida']);
  if (schema < 4) {
    addMissing(['Push', 'Pull', 'Legs']);
    const find = (n) => state.workouts.find((w) => w.name.toLowerCase() === n.toLowerCase());
    const push = find('Push');
    if (push) {
      const has = (n) => push.exercises.some((e) => e.name.toLowerCase() === n.toLowerCase());
      // "Bíceps inclinado" era um engano: o certo é supino inclinado (histórico local também)
      push.exercises.forEach((e) => { if (/^b[ií]ceps inclinado$/i.test(e.name)) e.name = 'Supino inclinado'; });
      state.history.forEach((h) => { if (h.workout === push.name && /^b[ií]ceps inclinado$/i.test(h.exercise)) h.exercise = 'Supino inclinado'; });
      if (!has('Barra fixa')) push.exercises.unshift(MAX('Barra fixa'));
      if (!has('Twist russo')) push.exercises.push(TIME('Twist russo', 3, 30));
    }
    Object.entries(PLAN_V4).forEach(([n, list]) => { const w = find(n); if (w) w.exercises = list.map((e) => ({ ...e })); });
    state.workouts = state.workouts.map(normalizeWorkout);
    save('history');
  }
  if (state.session && !state.session.type) state.session.type = 'musculacao';
  state.workoutsDirty = true;
  save('workouts'); save('workoutsDirty'); save('session');
  store.set('schema', SCHEMA);
}

const restSeconds = () => store.get('restSeconds', CFG.REST_SECONDS || 60);
const workoutByName = (name) => state.workouts.find((w) => w.name === name);
const colorOf = (name) => (workoutByName(name) || {}).color || UNKNOWN_COLOR;

function fmtDays(days) {
  const names = [...days].sort().map((d) => DAY_SHORT[d]);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}` : (names[0] || '');
}
function workoutSummary(w) {
  if (w.type === 'corrida') return 'Cronômetro, distância e ritmo';
  if (w.type === 'presenca') return `${w.minutes} min`;
  if (w.type === 'amrap') return `${w.minutes} min · ${w.exercises.map((e) => `${e.reps} ${e.name}`).join(' · ')}`;
  return w.exercises.length ? w.exercises.map((e) => e.name).join(' · ') : 'Nenhum exercício ainda';
}
const fmtAmrap = (r, e) => `${r} rodada${r === 1 ? '' : 's'}${e ? ` + ${e} reps` : ''}`;

// Agrupa o histórico por sessão (um treino feito num dia)
function getSessions() {
  const map = new Map();
  for (const h of state.history) {
    let s = map.get(h.sessionId);
    if (!s) { s = { id: h.sessionId, date: h.date, workout: h.workout, rows: [] }; map.set(h.sessionId, s); }
    s.rows.push(h);
  }
  return [...map.values()].sort((a, b) => (a.date + a.id).localeCompare(b.date + b.id));
}
function sessionKind(s) {
  if (s.rows[0].exercise === 'Corrida') return 'corrida';
  if (s.rows.some((r) => r.exercise === 'Rodadas')) return 'amrap';
  if (s.rows.length === 1 && s.rows[0].exercise === 'Treino' && (s.rows[0].reps === null || s.rows[0].reps === undefined)) return 'presenca';
  return 'musculacao';
}
function amrapResult(s) {
  const r = s.rows.find((x) => x.exercise === 'Rodadas');
  const e = s.rows.find((x) => x.exercise === 'Reps extras');
  return { rounds: r ? r.reps : 0, extra: e ? e.reps : 0 };
}
// Volume = repetições × carga. Exercícios sem carga (barra fixa, abdominal) e por tempo somam zero aqui:
// eles têm um gráfico próprio por exercício.
const sessionVolume = (s) => s.rows.reduce((a, r) => a + (r.reps || 0) * (Number(r.weight) || 0), 0);
// Texto curto de uma série feita: "12×20" (reps × kg), "12" ou "30s" (com carga: "30s×5")
const fmtSetShort = (p) => {
  const base = p.seconds !== null && p.seconds !== undefined ? `${p.seconds}s` : String(p.reps ?? '');
  return hasWeight(p.weight) ? `${base}×${fmtNum(p.weight)}` : base;
};
// Dados de uma corrida salva: distância, tempo e ritmo
function runResult(s) {
  const r = s.rows[0];
  const sec = Math.round((Number(r.minutes) || 0) * 60);
  const km = Number(r.distance) || 0;
  return { km, sec, pace: km > 0 && sec > 0 ? sec / km : null, note: r.note };
}
function fmtRun({ km, sec, pace }) {
  return [km ? `${fmtKm(km)} km` : null, sec ? fmtDuration(sec) : null, pace ? `${fmtPace(pace)} /km` : null].filter(Boolean).join(' · ');
}
function sessionSummary(s) {
  const kind = sessionKind(s);
  if (kind === 'corrida') { const r = runResult(s); return `${fmtRun(r)}${r.note ? ` · ${r.note}` : ''}`; }
  if (kind === 'amrap') { const { rounds, extra } = amrapResult(s); return fmtAmrap(rounds, extra); }
  if (kind === 'presenca') { const r = s.rows[0]; return `${r.minutes || '?'} min${r.note ? ` · ${r.note}` : ''}`; }
  const vol = sessionVolume(s);
  return `${s.rows.length} séries${vol ? ` · ${fmtNum(vol)} kg de volume` : ''}`;
}

// Para cada exercício, as séries da última vez que ele foi feito
function lastByExercise() {
  const map = {};
  for (const h of state.history) {
    const cur = map[h.exercise];
    const key = h.date + h.sessionId;
    if (!cur || key > cur.key) map[h.exercise] = { key, date: h.date, sets: [h] };
    else if (key === cur.key) cur.sets.push(h);
  }
  Object.values(map).forEach((m) => m.sets.sort((a, b) => a.set - b.set));
  return map;
}

/*
  Sugestão do dia:
  1) um treino com dia fixo hoje (ex.: Jiu-Jitsu na terça) que ainda não foi feito;
  2) senão, o próximo do rodízio de musculação sem dia fixo (Push → Pull → Legs).
*/
function suggestedWorkout() {
  const dow = new Date().getDay();
  const doneToday = new Set(state.history.filter((h) => h.date === today()).map((h) => h.workout));
  const fixed = state.workouts.find((w) => w.days.includes(dow) && !doneToday.has(w.name));
  if (fixed) return fixed.name;
  const rotation = state.workouts.filter((w) => w.type === 'musculacao' && !w.days.length);
  if (!rotation.length) return null;
  const last = [...state.history].reverse().find((h) => rotation.some((w) => w.name === h.workout));
  if (!last) return rotation[0].name;
  if (last.date === today()) return null; // já treinou o rodízio hoje
  const i = rotation.findIndex((w) => w.name === last.workout);
  return rotation[(i + 1) % rotation.length].name;
}

const doneCount = (s) => (s.sets || []).flat().filter(Boolean).length;
const totalCount = (s) => (s.sets || []).flat().length;

function nextSet(s) {
  for (let e = 0; e < s.sets.length; e++) {
    const i = s.sets[e].findIndex((v) => !v);
    if (i >= 0) return [e, i];
  }
  return null;
}

function startSession(w) {
  const base = { id: Date.now().toString(36), date: today(), workout: w.name, type: w.type, exercises: w.exercises.map((e) => ({ ...e })) };
  if (w.type === 'amrap') state.session = { ...base, capMin: w.minutes || 20, startedAt: null, rounds: 0, extra: 0 };
  // Corrida: accMs = tempo acumulado; runStart = quando o trecho atual começou (null = pausado)
  else if (w.type === 'corrida') state.session = { ...base, accMs: 0, runStart: null, form: false };
  else state.session = { ...base, sets: w.exercises.map((e) => Array(e.sets).fill(null)) };
  save('session');
}

// Se você editar o treino no meio da sessão, mantém o que já foi anotado
function rebuildSession(w) {
  const s = state.session;
  if (!s || s.workout !== w.name) return;
  if (s.type !== w.type) { state.session = null; save('session'); return; }
  if (s.type === 'amrap' || s.type === 'corrida') { s.exercises = w.exercises.map((e) => ({ ...e })); save('session'); return; }
  const old = {};
  s.exercises.forEach((e, i) => { old[e.name] = s.sets[i]; });
  s.exercises = w.exercises.map((e) => ({ ...e }));
  s.sets = w.exercises.map((e) => {
    const prev = old[e.name] || [];
    return Array.from({ length: e.sets }, (_, i) => prev[i] || null);
  });
  save('session');
}

function addHistory(entries) {
  state.history.push(...entries.map((e) => ({ minutes: null, note: '', weight: null, distance: null, seconds: null, synced: false, ...e })));
  state.history.sort((a, b) => (a.date + a.id).localeCompare(b.date + b.id));
  save('history');
}

// Encerra o treino: salva, tenta sincronizar e volta para o início
function endSession(msg) {
  state.session = null;
  save('session');
  stopTimer();
  cancelBeeps();
  syncNow(true); // chamado ainda "dentro" do toque, para o navegador permitir a janela de login se precisar
  toast(msg);
  go('#/');
}

function finishWorkout() {
  const s = state.session;
  const entries = [];
  s.exercises.forEach((ex, ei) => s.sets[ei].forEach((v, si) => {
    if (v) entries.push({ id: `${s.id}-${ei}-${si}`, sessionId: s.id, date: s.date, workout: s.workout, exercise: ex.name, set: si + 1, reps: v.reps ?? null, weight: v.weight, seconds: v.seconds ?? null });
  }));
  addHistory(entries);
  endSession('Treino salvo! 💪');
}

function finishAmrap() {
  const s = state.session;
  const base = { sessionId: s.id, date: s.date, workout: s.workout, set: 1, minutes: s.capMin };
  const entries = [{ ...base, id: `${s.id}-0-0`, exercise: 'Rodadas', reps: s.rounds }];
  if (s.extra > 0) entries.push({ ...base, id: `${s.id}-0-1`, exercise: 'Reps extras', reps: s.extra });
  addHistory(entries);
  endSession(`${s.workout}: ${fmtAmrap(s.rounds, s.extra)} 🔥`);
}

function finishRun() {
  const s = state.session;
  const km = parseNum($('#rDist').value);
  const sec = parseDuration($('#rTime').value);
  if (!km || km <= 0) { toast('Informe a distância em km'); return; }
  if (!sec) { toast('Confira o tempo (ex.: 25:30; segundos até 59)'); return; }
  const d = $('#rDate').value;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today() ? d : today();
  addHistory([{
    id: `${s.id}-0-0`, sessionId: s.id, date, workout: s.workout, exercise: 'Corrida', set: 1,
    reps: null, minutes: Math.round((sec / 60) * 100) / 100, distance: Math.round(km * 100) / 100, note: $('#rNote').value.trim(),
  }]);
  endSession(`Corrida: ${fmtKm(km)} km em ${fmtDuration(sec)} 🏃`);
}

function markWorkoutsChanged() {
  save('workouts');
  state.workoutsDirty = true;
  save('workoutsDirty');
  syncNow(true);
}

/* =====================================================================
   3. SINCRONIZAÇÃO COM A PLANILHA (a parte do Google está em sheets.js)
   mode: false = em silêncio (sem abrir login) | true = pode abrir login | 'manual' = botão
   ===================================================================== */
let syncing = false;
async function syncNow(mode) {
  if (!Sheets.status().spreadsheet || syncing) return;
  const interactive = !!mode;
  syncing = true;
  let sent = 0;
  try {
    // 1) envia os registros pendentes
    const pending = state.history.filter((h) => !h.synced);
    if (pending.length) {
      await Sheets.appendHistory(pending, interactive);
      pending.forEach((h) => { h.synced = true; });
      save('history');
      sent = pending.length;
    }
    // 2) treinos: se mudaram aqui, envia; senão, baixa o que estiver na planilha
    if (state.workoutsDirty) {
      await Sheets.saveWorkouts(state.workouts, interactive);
      state.workoutsDirty = false;
      save('workoutsDirty');
    } else {
      const remote = await Sheets.loadWorkouts(interactive);
      if (remote.length) {
        state.workouts = remote.map(normalizeWorkout);
        save('workouts');
        const w = state.session && workoutByName(state.session.workout);
        if (w) rebuildSession(w);
      } else {
        await Sheets.saveWorkouts(state.workouts, interactive);
      }
    }
    // 3) traz registros feitos em outro aparelho
    mergeHistory(await Sheets.loadHistory(interactive));
    // 4) hábitos (habits.js) e leitura (books.js)
    await syncHabits(interactive);
    await syncBooks(interactive);
    if (mode === 'manual') toast(sent ? `Sincronizado (${sent} registros enviados)` : 'Tudo sincronizado');
    else if (sent) toast(`${sent} registros enviados para a planilha`);
  } catch (err) {
    console.warn(err);
    if (interactive) toast(err.message === 'needs-login' ? 'Entre com o Google para sincronizar' : 'Não consegui sincronizar agora. Tento de novo depois.');
  } finally {
    syncing = false;
    // Atualiza a tela, exceto em formulários (para não apagar o que você está digitando)
    if (!['editar', 'novo', 'registrar', 'habito', 'livro', 'livro-novo', 'livro-editar', 'meta-leitura'].includes(route().name) && $('#sheet').hidden) render();
  }
}

function mergeHistory(rows) {
  const ids = new Set(state.history.map((h) => h.id));
  const fresh = rows.filter((r) => r.id && !ids.has(r.id)).map((r) => ({ ...r, synced: true }));
  if (fresh.length) addHistory(fresh);
}

/* =====================================================================
   4. TIMERS E SOM
   ===================================================================== */
const T = { end: 0, total: 0, interval: null, oscillators: [], lastBuzz: null };
let audioCtx = null;

// O navegador só libera o som depois de um toque do usuário: chamamos isto nos botões
function ensureAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!audioCtx && AC) audioCtx = new AC();
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}

// Um bipe = um oscilador (gera a onda sonora) + um controle de volume com "fade" para não estalar
function scheduleBeep(when, freq, duration) {
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'square';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(0.35, when + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(when);
  osc.stop(when + duration + 0.05);
  T.oscillators.push({ osc, when });
}

// Agenda no relógio de áudio: bipes curtos a 3, 2 e 1 segundo do fim e um longo no zero
function scheduleCountdown(remainingSec, longBeep = 0.6) {
  cancelBeeps();
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  [3, 2, 1].forEach((s) => { if (remainingSec > s) scheduleBeep(now + remainingSec - s, 880, 0.15); });
  if (remainingSec > 0) scheduleBeep(now + remainingSec, 1320, longBeep);
}

// Cancela os bipes que ainda não tocaram; um bipe que já começou termina normalmente (dura < 1,5 s)
function cancelBeeps() {
  const now = audioCtx ? audioCtx.currentTime : Infinity;
  T.oscillators.forEach(({ osc, when }) => { if (when > now) { try { osc.stop(); } catch { /* já parou */ } } });
  T.oscillators = [];
}

/* ---------- Timer de descanso (musculação) ---------- */
function startTimer(seconds = restSeconds()) {
  ensureAudio();
  T.total = seconds * 1000;
  T.end = Date.now() + T.total;
  T.lastBuzz = null;
  $('#timer').hidden = false;
  scheduleCountdown(seconds);
  clearInterval(T.interval);
  T.interval = setInterval(tickTimer, 200);
  tickTimer();
}

function adjustTimer(deltaSeconds) {
  if (!T.interval) return;
  T.end = Math.max(Date.now() + 1000, T.end + deltaSeconds * 1000);
  T.total = Math.max(T.total, T.end - Date.now());
  T.lastBuzz = null;
  scheduleCountdown((T.end - Date.now()) / 1000);
  tickTimer();
}

function stopTimer() {
  if (T.interval) cancelBeeps();
  clearInterval(T.interval);
  T.interval = null;
  $('#timer').hidden = true;
}

// Só atualiza a tela; quem toca o som é o agendamento acima
function tickTimer() {
  const el = $('#timer');
  const ms = T.end - Date.now();
  if (ms > 0) {
    const sec = Math.ceil(ms / 1000);
    $('#timerText').textContent = fmtClock(sec);
    $('#timerFill').style.width = `${(ms / T.total) * 100}%`;
    el.classList.toggle('ending', sec <= 3);
    el.classList.remove('over');
    if (sec <= 3 && T.lastBuzz !== sec) { T.lastBuzz = sec; navigator.vibrate?.(120); }
  } else {
    // Passou do tempo: mostra quanto já excedeu (+0:12) e some depois de 2 min
    const over = Math.floor(-ms / 1000);
    $('#timerText').textContent = `+${fmtClock(over)}`;
    $('#timerFill').style.width = '0%';
    el.classList.remove('ending');
    el.classList.add('over');
    if (T.lastBuzz !== 0) { T.lastBuzz = 0; navigator.vibrate?.([300, 100, 300]); }
    if (over >= 120) stopTimer();
  }
}

$('#timerPlus').addEventListener('click', () => adjustTimer(15));
$('#timerMinus').addEventListener('click', () => adjustTimer(-15));
$('#timerSkip').addEventListener('click', stopTimer);

/* ---------- Cronômetro regressivo (contra o tempo) ---------- */
let amrapBuzz = null;
const amrapRemaining = (s) => (s.startedAt ? s.startedAt + s.capMin * 60000 - Date.now() : s.capMin * 60000);

function startAmrap() {
  ensureAudio();
  const s = state.session;
  s.startedAt = Date.now();
  amrapBuzz = null;
  save('session');
  scheduleCountdown(s.capMin * 60, 1.2); // bipes no fim (isto limpa agendamentos anteriores)
  if (audioCtx) scheduleBeep(audioCtx.currentTime + 0.05, 660, 0.25); // bipe de largada
  render();
}

function updateAmrapClock() {
  const el = $('#amrapClock');
  const s = state.session;
  if (!el || !s || s.type !== 'amrap') return;
  if (!s.startedAt) { el.textContent = fmtClock(s.capMin * 60); return; }
  const ms = amrapRemaining(s);
  if (ms > 0) {
    const sec = Math.ceil(ms / 1000);
    el.textContent = fmtClock(sec);
    el.classList.toggle('ending', sec <= 10);
    if (sec <= 3 && amrapBuzz !== sec) { amrapBuzz = sec; navigator.vibrate?.(150); }
  } else {
    if (!el.classList.contains('over')) render(); // troca o texto da tela para "tempo esgotado"
    el.textContent = 'Tempo!';
    el.classList.add('over');
    if (amrapBuzz !== 0) { amrapBuzz = 0; navigator.vibrate?.([400, 100, 400]); }
  }
}
/* ---------- Cronômetro da corrida (conta para cima, com pausa) ---------- */
const runElapsed = (s) => s.accMs + (s.runStart ? Date.now() - s.runStart : 0);

function runToggle() {
  const s = state.session;
  if (s.runStart) { s.accMs += Date.now() - s.runStart; s.runStart = null; } // pausa
  else s.runStart = Date.now();                                              // começa ou continua
  save('session');
  navigator.vibrate?.(60);
  render();
}

function runStop() {
  const s = state.session;
  if (s.runStart) { s.accMs += Date.now() - s.runStart; s.runStart = null; }
  s.form = true;
  save('session');
  render();
}

function updateRunClock() {
  const el = $('#runClock');
  const s = state.session;
  if (!el || !s || s.type !== 'corrida') return;
  el.textContent = fmtDuration(runElapsed(s) / 1000);
}

// Um único "relógio" atualiza a tela dos cronômetros 4 vezes por segundo
setInterval(() => { updateAmrapClock(); updateRunClock(); }, 250);

/* ---------- Manter a tela acesa durante o treino (Wake Lock) ---------- */
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { /* navegador sem suporte ou bateria fraca: segue sem */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && route().name === 'treino') keepAwake(true);
});

/* =====================================================================
   5. PAINEL DE ANOTAR SÉRIE (musculação)
   ===================================================================== */
let editing = null;

function openSheet(ei, si) {
  const s = state.session;
  const ex = s.exercises[ei];
  const cur = s.sets[ei][si];
  const prevInSession = s.sets[ei].slice(0, si).reverse().find(Boolean);
  const last = lastByExercise()[ex.name];
  const lastSet = last && (last.sets.find((p) => p.set === si + 1) || last.sets[last.sets.length - 1]);

  const mode = ex.mode || 'reps';
  editing = { ei, si, isNew: !cur, mode };
  stopWork();
  $('#sheetEx').textContent = ex.name;
  const goal = mode === 'max' ? 'máximo de repetições' : mode === 'time' ? `meta ${ex.reps} segundos` : `meta ${ex.reps} reps`;
  $('#sheetSet').textContent = `Série ${si + 1} de ${ex.sets} · ${goal}`
    + (lastSet ? ` · última vez ${fmtSetShort(lastSet)}${hasWeight(lastSet.weight) ? ' kg' : ''}` : '');
  // O mesmo campo serve para repetições ou segundos; muda só o rótulo e o passo do −/+
  $('#repsLabel').textContent = mode === 'time' ? 'Segundos' : mode === 'max' ? 'Repetições (máximo)' : 'Repetições';
  document.querySelectorAll('[data-step="reps"]').forEach((b) => { b.dataset.delta = (b.dataset.delta < 0 ? -1 : 1) * (mode === 'time' ? 5 : 1); });
  const lastVal = lastSet && (mode === 'time' ? lastSet.seconds : lastSet.reps);
  if (mode === 'time') $('#inReps').value = cur ? cur.seconds ?? '' : ex.reps;
  // Máximo: começa no que você fez na última vez (fica mais rápido ajustar no −/+)
  else if (mode === 'max') $('#inReps').value = cur ? cur.reps : (lastVal ?? '');
  else $('#inReps').value = cur ? cur.reps : ex.reps;
  $('#workBtn').hidden = mode !== 'time';
  if (mode === 'time') $('#workBtn').textContent = `▶ Cronometrar ${ex.reps}s`;
  // Carga: o que já está anotado > a série anterior de hoje > a última vez
  const weight = cur ? cur.weight : (prevInSession ? prevInSession.weight : (lastSet ? lastSet.weight : ''));
  $('#inWeight').value = toField(weight);
  $('#sheetClear').hidden = !cur;
  $('#sheetSave').textContent = cur ? 'Salvar' : 'Salvar e descansar';
  $('#sheet').hidden = false;
}

function closeSheet() { stopWork(); $('#sheet').hidden = true; editing = null; }

/*
  Cronômetro da série por tempo: conta para baixo com os mesmos bipes do descanso.
  Ao zerar, salva a série sozinho e já começa o descanso.
  Tocar de novo antes do fim para e anota os segundos que você aguentou.
*/
const W = { end: 0, start: 0, target: 0, interval: null };
function startWork() {
  const ex = state.session.exercises[editing.ei];
  ensureAudio();
  stopTimer(); // se o descanso ainda estava correndo, para
  W.target = ex.reps;
  W.start = Date.now();
  W.end = W.start + W.target * 1000;
  scheduleCountdown(W.target);
  if (audioCtx) scheduleBeep(audioCtx.currentTime + 0.05, 660, 0.25); // bipe de largada
  W.interval = setInterval(tickWork, 200);
  tickWork();
}
function tickWork() {
  const ms = W.end - Date.now();
  const btn = $('#workBtn');
  if (ms > 0) {
    btn.textContent = `■ ${fmtClock(Math.ceil(ms / 1000))} · tocar para parar`;
    btn.classList.add('running');
    return;
  }
  stopWork(false);
  navigator.vibrate?.([300, 100, 300]);
  $('#inReps').value = W.target;
  $('#sheetForm').requestSubmit(); // salva e inicia o descanso
}
function stopWork(cancelSound = true) {
  if (!W.interval) return;
  clearInterval(W.interval);
  W.interval = null;
  if (cancelSound) cancelBeeps();
  $('#workBtn').classList.remove('running');
}
$('#workBtn').addEventListener('click', () => {
  if (!W.interval) { startWork(); return; }
  // Parou antes: anota quanto tempo aguentou
  const held = Math.round((Date.now() - W.start) / 1000);
  stopWork();
  $('#inReps').value = held;
  $('#workBtn').textContent = `▶ Cronometrar ${W.target}s`;
});

document.querySelectorAll('[data-step]').forEach((btn) => btn.addEventListener('click', () => {
  const input = btn.dataset.step === 'reps' ? $('#inReps') : $('#inWeight');
  const next = Math.max(0, (parseNum(input.value) || 0) + Number(btn.dataset.delta));
  input.value = btn.dataset.step === 'reps' ? next : toField(next);
}));
// Carga: aceita vírgula ou ponto e mostra sempre com vírgula
$('#inWeight').addEventListener('input', (e) => { e.target.value = cleanDecimal(e.target.value); });

$('#sheetForm').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!editing) return;
  ensureAudio(); // este toque libera o som do timer
  const n = parseInt($('#inReps').value, 10);
  const { ei, si, isNew, mode } = editing;
  if (!Number.isFinite(n) || n < 0) { toast(mode === 'time' ? 'Informe os segundos' : 'Informe as repetições'); return; }
  stopWork();
  const w = parseNum($('#inWeight').value);
  state.session.sets[ei][si] = mode === 'time' ? { reps: null, seconds: n, weight: w } : { reps: n, weight: w };
  save('session');
  closeSheet();
  render();
  if (isNew) {
    if (!nextSet(state.session)) { stopTimer(); toast('Treino completo! Toque em Finalizar.'); }
    else startTimer();
  }
});

$('#sheetClear').addEventListener('click', () => {
  const { ei, si } = editing;
  state.session.sets[ei][si] = null;
  save('session');
  closeSheet();
  render();
});
$('#sheetClose').addEventListener('click', closeSheet);
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });

/* =====================================================================
   6. TELAS
   ===================================================================== */
// Qual item do menu fica aceso em cada tela (Editar treinos agora fica nas configurações, sem item próprio)
const TAB_OF = {
  home: 'treino', treino: 'treino', registrar: 'treino', historico: 'treino', treinos: 'treino', editar: 'treino', novo: 'treino',
  habitos: 'habitos', habito: 'habitos',
  leitura: 'leitura', livro: 'leitura', 'livro-novo': 'leitura', 'livro-editar': 'leitura', 'meta-leitura': 'leitura',
};

/*
  Grupos que podem ser ocultados nas configurações: treinos (Treino + Histórico), hábitos e leitura.
  Cada tela pertence a um grupo; se ele estiver oculto, o app vai para o primeiro grupo visível.
*/
const GROUPS = { treino: { label: 'Treinos', home: '#/' }, habitos: { label: 'Hábitos', home: '#/habitos' }, leitura: { label: 'Leitura', home: '#/leitura' } };
const tabVisible = (g) => store.get('tabs', {})[g] !== false;
function groupOf(name) {
  if (name === 'config') return null;
  if (name === 'habitos' || name === 'habito') return 'habitos';
  if (TAB_OF[name] === 'leitura') return 'leitura';
  return 'treino';
}
const firstVisibleHome = () => GROUPS[Object.keys(GROUPS).find(tabVisible) || 'treino'].home;
function applyTabs() {
  document.querySelectorAll('.tabbar a').forEach((a) => { a.hidden = !tabVisible(a.dataset.group); });
}

/*
  Ponto do dia: aleatório, mas o mesmo o dia inteiro (e igual em todos os aparelhos).
  Como: embaralhamos os 999 pontos uma vez, com um gerador "pseudoaleatório" de semente fixa
  (sempre dá o mesmo embaralhamento), e cada dia pega a próxima posição dessa lista.
  Assim nenhum ponto se repete antes de passar pelos 999.
*/
const CAMINHO_ORDER = (() => {
  let seed = 20261211;
  const rand = () => { // mulberry32: gerador simples e conhecido
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const list = Array.from({ length: 999 }, (_, k) => k + 1);
  for (let i = list.length - 1; i > 0; i--) { // embaralhamento de Fisher–Yates
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
})();
function caminhoPoint(d = new Date()) {
  const dayNumber = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
  return CAMINHO_ORDER[dayNumber % 999];
}

function setHeader(title, showBack, opts = {}) {
  const r = route().name;
  $('#title').textContent = title;
  $('#kicker').textContent = opts.kicker || '';
  $('#kicker').hidden = !opts.kicker;
  $('#btnBack').hidden = !showBack;
  $('#btnSettings').hidden = r === 'config';
  $('#appFooter').hidden = r !== 'config';
  // Aviso "conecte a planilha": nas telas principais, até existir uma planilha conectada
  const st = Sheets.status();
  $('#syncBanner').hidden = !(st.configured && !st.spreadsheet && ['home', 'habitos', 'leitura'].includes(r));
  $('#btnAdd').hidden = !['treinos', 'habitos', 'leitura'].includes(r);
  applyTabs();
  const dp = $('#dailyPoint');
  if (opts.daily) {
    const n = caminhoPoint();
    dp.href = `https://escriva.org/pt-br/camino/${n}/`;
    dp.querySelector('b').textContent = n;
    dp.setAttribute('aria-label', `Ler o ponto ${n} de Caminho no site oficial`);
  }
  dp.hidden = !opts.daily;
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === TAB_OF[r]));
}

const dot = (color, size = 10) => `<span class="swatch-dot" style="background:${esc(color)};width:${size}px;height:${size}px"></span>`;

function sessionProgress(s) {
  if (s.type === 'amrap') return s.startedAt ? `${fmtAmrap(s.rounds, s.extra)} até agora` : 'Ainda não começou';
  if (s.type === 'corrida') return s.accMs || s.runStart ? `${fmtDuration(runElapsed(s) / 1000)} ${s.runStart ? 'correndo' : 'pausado'}` : 'Ainda não começou';
  return `${doneCount(s)} de ${totalCount(s)} séries feitas`;
}

// Faixa da semana (segunda a domingo), com os dias treinados pintados na cor do treino
function weekStrip() {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const byDate = {};
  getSessions().forEach((s) => { (byDate[s.date] = byDate[s.date] || new Set()).add(s.workout); });
  let trained = 0;
  const days = Array.from({ length: 7 }, (_, k) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + k);
    const iso = isoDate(d);
    const names = [...(byDate[iso] || [])];
    if (names.length) trained++;
    // Mais de um treino no dia: o círculo é dividido em fatias (conic-gradient)
    const colors = names.map(colorOf);
    const bg = colors.length > 1
      ? `conic-gradient(${colors.map((c, i) => `${c} ${(i * 100) / colors.length}% ${((i + 1) * 100) / colors.length}%`).join(', ')})`
      : colors[0] || '';
    const cls = ['wd', names.length && 'has', iso === today() && 'today', iso > today() && 'future'].filter(Boolean).join(' ');
    return `<div class="${cls}" title="${esc(names.join(', '))}"><span class="wd-name">${DAY_SHORT[d.getDay()].charAt(0)}</span>
      <span class="wd-num" ${bg ? `style="background:${bg}"` : ''}>${d.getDate()}</span></div>`;
  });
  return `<section class="week" aria-label="Esta semana">
    <div class="week-head"><span>Esta semana</span><b>${trained} ${trained === 1 ? 'dia' : 'dias'} de treino</b></div>
    <div class="week-days">${days.join('')}</div></section>`;
}

/* ---------- Aba Treino: início ---------- */
function renderHome() {
  const now = new Date();
  setHeader('Treino', false, { daily: true, kicker: now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }) });
  const s = state.session;
  const sugName = !s && suggestedWorkout();
  const sugIndex = state.workouts.findIndex((w) => w.name === sugName);
  let html = '';

  // Cartão de destaque: o treino em andamento ou o sugerido para hoje
  const hero = (w, label, sub, action, cta, i) => `
    <button class="hero" style="--wc:${esc(w.color)}" data-action="${action}" ${i !== undefined ? `data-i="${i}"` : ''}>
      <span class="hero-top"><span class="hero-icon">${icon(w.type)}</span>${label}</span>
      <span class="hero-name">${esc(w.name)}</span>
      <span class="hero-sub">${esc(sub)}</span>
      <span class="hero-cta">${cta} →</span>
    </button>`;
  if (s) {
    const w = workoutByName(s.workout) || { name: s.workout, color: UNKNOWN_COLOR, type: s.type };
    html += hero(w, 'Em andamento', sessionProgress(s), 'resume', 'Continuar');
  } else if (sugIndex >= 0) {
    const w = state.workouts[sugIndex];
    html += hero(w, 'Treino de hoje', `${w.days.length ? `${fmtDays(w.days)} · ` : ''}${workoutSummary(w)}`, 'start', 'Começar', sugIndex);
  }

  html += weekStrip();

  const others = state.workouts.map((w, i) => ({ w, i })).filter(({ w }) => !(s && w.name === s.workout) && w.name !== sugName);
  html += `<div class="section-title">${s || sugIndex >= 0 ? 'Outros treinos' : 'Escolha o treino'}</div>
    <div class="tile-grid">${others.map(({ w, i }) => `
      <button class="tile" style="--wc:${esc(w.color)}" data-action="start" data-i="${i}">
        <span class="tile-icon">${icon(w.type)}</span>
        <span class="tile-name">${esc(w.name)}</span>
        <span class="tile-sub">${w.days.length ? fmtDays(w.days) : TYPES[w.type]}</span>
      </button>`).join('')}</div>`;

  // Atalhos: histórico (calendário + gráficos) e edição dos treinos
  html += `<div class="home-links">
    <button class="list-row" data-action="go-historico">
      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>
      <span class="grow"><strong>Histórico e evolução</strong><span class="muted">Calendário e gráficos</span></span><span class="chev">›</span></button>
    <button class="list-row" data-action="go-treinos">
      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/></svg>
      <span class="grow"><strong>Editar treinos</strong><span class="muted">Exercícios, dias e cores</span></span><span class="chev">›</span></button>
  </div>`;

  const pending = state.history.filter((h) => !h.synced).length;
  if (pending && Sheets.status().spreadsheet) {
    html += `<div class="sync-note muted"><span>${pending} registros aguardando envio</span>
      <button class="chip" data-action="sync">Sincronizar</button></div>`;
  }
  view.innerHTML = html;
}

/* ---------- Aba Treino: treino em andamento ---------- */
function renderSession() {
  const s = state.session;
  if (!s) { go('#/'); return; }
  setHeader(s.workout, true, { kicker: TYPES[s.type] });
  // A cor do treino fica disponível para todo o conteúdo da tela via --wc
  view.style.setProperty('--wc', colorOf(s.workout));
  if (s.type === 'amrap') renderAmrap(s);
  else if (s.type === 'corrida') renderRun(s);
  else renderStrength(s);
}

function renderStrength(s) {
  const last = lastByExercise();
  const nxt = nextSet(s);
  const total = totalCount(s);
  const done = doneCount(s);
  let html = total ? `<div class="session-head">${icon('musculacao')}
    <div class="progress"><div style="width:${(done / total) * 100}%"></div></div>
    <span>${done} de ${total} séries</span></div>` : '';
  if (!s.exercises.length) {
    html += `<p>Este treino ainda não tem exercícios.</p>
      <button class="btn btn-primary" data-action="edit-current">Adicionar exercícios</button>`;
  }
  s.exercises.forEach((ex, ei) => {
    const sets = s.sets[ei];
    const prev = last[ex.name];
    const prevTxt = prev
      ? `Última vez (${fmtDate(prev.date)}): ${prev.sets.map(fmtSetShort).join(' · ')}${prev.sets.some((p) => hasWeight(p.weight)) ? ' kg' : ''}`
      : 'Primeira vez neste exercício';
    html += `<section class="exercise ${sets.every(Boolean) ? 'complete' : ''}">
      <div class="exercise-head"><h3>${esc(ex.name)}</h3>
        <span class="count-tag">${sets.filter(Boolean).length}/${ex.sets} · ${ex.sets}×${exTarget(ex)}</span></div>
      <div class="last muted">${esc(prevTxt)}</div>
      <div class="sets">${sets.map((v, si) => {
        const isNext = nxt && nxt[0] === ei && nxt[1] === si;
        const main = v ? (v.seconds !== null && v.seconds !== undefined ? `${v.seconds}s` : v.reps) : exTarget(ex);
        return `<button class="set ${v ? 'done' : 'todo'} ${isNext ? 'next' : ''}" data-action="set" data-e="${ei}" data-s="${si}" aria-label="Série ${si + 1}">
          <span class="reps">${esc(main)}</span>
          <span class="kg">${v ? (esc(fmtKg(v.weight)) || '—') : `S${si + 1}`}</span></button>`;
      }).join('')}</div></section>`;
  });
  html += `<div class="finish-row">
    <button class="btn btn-primary btn-block" data-action="finish" ${doneCount(s) ? '' : 'disabled'}>Finalizar treino</button>
    <button class="btn btn-ghost btn-block" data-action="discard" style="margin-top:8px">Descartar treino</button></div>`;
  view.innerHTML = html;
}

function renderAmrap(s) {
  const started = !!s.startedAt;
  const timeUp = started && amrapRemaining(s) <= 0;
  const prev = getSessions().filter((x) => x.workout === s.workout && sessionKind(x) === 'amrap').pop();
  const prevTxt = prev ? (() => { const r = amrapResult(prev); return `Última vez (${fmtDate(prev.date)}): ${fmtAmrap(r.rounds, r.extra)}`; })() : 'Primeira vez';
  view.innerHTML = `
    <div class="big-clock ${timeUp ? 'over' : ''}" id="amrapClock"></div>
    <p class="muted" style="text-align:center;margin:0 0 12px">${!started
      ? `${s.capMin} minutos para fazer o máximo de rodadas`
      : timeUp ? 'Tempo esgotado! Confira e salve o resultado.' : 'Toque em +1 a cada rodada completa'}</p>
    ${!started ? '<button class="btn btn-primary btn-block btn-huge" data-action="amrap-start">Começar</button>' : ''}
    ${started ? `
    <div class="amrap-round">
      <div class="count"><b>${s.rounds}</b><span class="muted">rodadas</span>
        <button class="chip" data-action="amrap-minus" style="margin-top:8px" aria-label="Tirar uma rodada">−1</button></div>
      <button class="btn btn-primary btn-huge" data-action="amrap-plus">+1 rodada</button>
    </div>
    <label class="field"><span>Reps extras (da rodada incompleta)</span>
      <div class="stepper">
        <button type="button" data-action="amrap-extra" data-d="-1">−</button>
        <input id="amrapExtra" type="number" inputmode="numeric" min="0" value="${s.extra}">
        <button type="button" data-action="amrap-extra" data-d="1">+</button>
      </div></label>` : ''}
    <section class="exercise" style="margin-top:12px">
      <div class="exercise-head"><h3>Cada rodada</h3><span class="muted">${s.exercises.reduce((a, e) => a + e.reps, 0)} reps</span></div>
      <ul class="exercise-list">${s.exercises.map((e) => `<li><b>${e.reps}</b>${esc(e.name)}</li>`).join('')}</ul>
      <div class="last muted" style="margin:10px 0 0">${esc(prevTxt)}</div>
    </section>
    <div class="finish-row">
      ${started ? '<button class="btn btn-primary btn-block" data-action="amrap-finish">Finalizar e salvar</button>' : ''}
      <button class="btn btn-ghost btn-block" data-action="discard" style="margin-top:8px">Descartar</button>
    </div>`;
  updateAmrapClock();
  $('#amrapExtra')?.addEventListener('change', (e) => {
    s.extra = Math.max(0, parseInt(e.target.value, 10) || 0);
    e.target.value = s.extra;
    save('session');
  });
}

/* ---------- Aba Treino: corrida ---------- */
function renderRun(s) {
  const elapsed = runElapsed(s) / 1000;
  const started = s.accMs > 0 || !!s.runStart;
  const prev = getSessions().filter((x) => x.workout === s.workout && sessionKind(x) === 'corrida').pop();
  const prevBox = prev ? `<p class="muted center" style="margin-top:14px">Última corrida (${fmtDate(prev.date)}): ${esc(fmtRun(runResult(prev)))}</p>` : '';

  if (s.form) {
    // Formulário final: distância, tempo (vem do cronômetro, mas dá para corrigir), data e observação
    view.innerHTML = `
      <label class="form-label" for="rDist">Distância (km)</label>
      <div class="stepper">
        <button type="button" data-action="r-dist" data-d="-0.5">−</button>
        <input id="rDist" type="text" inputmode="decimal" autocomplete="off" maxlength="6" placeholder="5,0">
        <button type="button" data-action="r-dist" data-d="0.5">+</button>
      </div>
      <label class="form-label" for="rTime">Tempo (digite só os números)</label>
      <input id="rTime" class="text-input" type="text" inputmode="numeric" autocomplete="off" placeholder="25:30" value="${elapsed >= 1 ? fmtDuration(elapsed) : ''}">
      <div class="pace-preview"><span class="muted">Ritmo médio</span><b id="rPace">—</b></div>
      <label class="form-label" for="rDate">Data</label>
      <input id="rDate" class="text-input" type="date" value="${s.date}" max="${today()}">
      <label class="form-label" for="rNote">Observação (opcional)</label>
      <input id="rNote" class="text-input" maxlength="200" placeholder="Ex.: parque, intervalado">
      <div class="form-actions">
        ${started ? '<button type="button" class="btn" data-action="run-back">Voltar</button>' : ''}
        <button class="btn btn-primary" data-action="run-save">Salvar corrida</button>
      </div>
      ${prevBox}
      <button class="btn btn-ghost btn-block" data-action="discard" style="margin-top:12px">Descartar</button>`;
    const updatePace = () => {
      const km = parseNum($('#rDist').value);
      const sec = parseDuration($('#rTime').value);
      $('#rPace').textContent = km > 0 && sec > 0 ? `${fmtPace(sec / km)} /km` : '—';
    };
    $('#rDist').addEventListener('input', (e) => { e.target.value = cleanDecimal(e.target.value); updatePace(); });
    $('#rTime').addEventListener('input', (e) => { e.target.value = maskDuration(e.target.value); updatePace(); });
    updatePace();
    return;
  }

  const running = !!s.runStart;
  view.innerHTML = `
    <div class="big-clock ${started && !running ? 'paused' : ''}" id="runClock">${fmtDuration(elapsed)}</div>
    <p class="muted center" style="margin:0 0 12px">${!started ? 'Toque em Começar quando sair para correr' : running ? 'Correndo… a tela fica acesa' : 'Pausado'}</p>
    ${!started ? `
      <button class="btn btn-primary btn-block btn-huge" data-action="run-toggle">Começar</button>
      <button class="btn btn-ghost btn-block" data-action="run-manual" style="margin-top:10px">Registrar corrida já feita</button>` : `
      <div class="row2">
        <button class="btn btn-huge" data-action="run-toggle">${running ? 'Pausar' : 'Continuar'}</button>
        <button class="btn btn-primary btn-huge" data-action="run-stop">Finalizar</button>
      </div>`}
    ${prevBox}
    <button class="btn btn-ghost btn-block" data-action="discard" style="margin-top:12px">Descartar</button>`;
}

/* ---------- Aba Treino: registrar presença (ex.: Jiu-Jitsu) ---------- */
function renderPresence(i) {
  const w = state.workouts[i];
  if (!w || w.type !== 'presenca') { go('#/'); return; }
  setHeader(w.name, true);
  const mine = getSessions().filter((s) => s.workout === w.name);
  const monthKey = today().slice(0, 7);
  const thisMonth = mine.filter((s) => s.date.startsWith(monthKey)).length;
  const last = mine[mine.length - 1];
  view.innerHTML = `
    <section class="exercise">
      <h3 style="display:flex;align-items:center;gap:8px">${dot(w.color, 12)}Registrar ${esc(w.name)}</h3>
      <p class="muted" style="margin:6px 0 0">${last ? `Último: ${fmtDate(last.date)}` : 'Primeiro registro'} · ${thisMonth} neste mês</p>
    </section>
    <label class="form-label" for="pDate">Data</label>
    <input id="pDate" class="text-input" type="date" value="${today()}" max="${today()}">
    <span class="form-label">Duração (min)</span>
    <div class="stepper">
      <button type="button" data-action="p-min" data-d="-15">−</button>
      <input id="pMin" type="number" inputmode="numeric" min="0" max="600" value="${w.minutes || 60}">
      <button type="button" data-action="p-min" data-d="15">+</button>
    </div>
    <label class="form-label" for="pNote">Observação (opcional)</label>
    <input id="pNote" class="text-input" maxlength="200" placeholder="Ex.: passagem de guarda">
    <div class="form-actions"><button class="btn btn-primary" data-action="p-save" data-i="${i}">Registrar treino</button></div>`;
}

function savePresence(i) {
  const w = state.workouts[i];
  const d = $('#pDate').value;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today() ? d : today();
  const minutes = Math.max(0, parseInt($('#pMin').value, 10) || 0) || null;
  const id = Date.now().toString(36);
  addHistory([{ id: `${id}-0-0`, sessionId: id, date, workout: w.name, exercise: 'Treino', set: 1, reps: null, minutes, note: $('#pNote').value.trim() }]);
  syncNow(true);
  toast(`${w.name} registrado 🥋`);
  go('#/');
}

/* ---------- Aba Editar treinos ---------- */
function renderWorkoutList() {
  setHeader('Editar treinos', true);
  view.innerHTML = state.workouts.map((w, i) => `
    <button class="list-row" data-action="edit" data-i="${i}" style="--wc:${esc(w.color)}">
      <span class="tile-icon">${icon(w.type)}</span>
      <span class="grow"><strong>${esc(w.name)}</strong>
        <span class="muted">${TYPES[w.type]}${w.days.length ? ` · ${fmtDays(w.days)}` : ''} · ${esc(workoutSummary(w))}</span></span>
      <span class="chev" aria-hidden="true">›</span>
    </button>`).join('')
    + '<button class="list-row add-row" data-action="new">+ Novo treino</button>';
}

const TYPE_FORM = {
  musculacao: {
    hint: 'Séries, repetições e carga, com timer de descanso entre as séries.',
    minutes: null,
    exLabel: 'Exercícios (um por linha: Nome; séries x repetições). Use "máx" para o máximo que der e "30s" para tempo.',
    placeholder: 'Barra fixa; 3xmáx\nSupino reto; 4x12\nPrancha; 3x45s',
  },
  amrap: {
    hint: 'Cronômetro regressivo: faça o máximo de rodadas no tempo e conte cada uma.',
    minutes: 'Tempo limite (min)',
    exLabel: 'Exercícios de cada rodada (um por linha: Nome; repetições)',
    placeholder: 'Flexões; 15\nAgachamentos; 10\nBarras; 5',
  },
  presenca: {
    hint: 'Só registra que você foi, com duração e observação. Ex.: Jiu-Jitsu, aula, natação.',
    minutes: 'Duração padrão (min)',
    exLabel: null,
  },
  corrida: {
    hint: 'Cronômetro com pausa e distância; o app calcula o ritmo por km.',
    minutes: null,
    exLabel: null,
  },
};

function nextFreeColor() {
  const used = new Set(state.workouts.map((w) => w.color));
  return PALETTE.find((c) => !used.has(c)) || PALETTE[state.workouts.length % PALETTE.length];
}

function renderEditForm(i) {
  const isNew = i === null;
  const w = isNew ? normalizeWorkout({ name: '', color: nextFreeColor() }, state.workouts.length) : state.workouts[i];
  if (!w) { go('#/treinos'); return; }
  if (isNew) w.name = '';
  setHeader(isNew ? 'Novo treino' : `Editar ${w.name}`, true);
  const exText = w.exercises.map((e) => (w.type === 'amrap' ? `${e.name}; ${e.reps}` : `${e.name}; ${e.sets}x${exTarget(e)}`)).join('\n');
  view.innerHTML = `
    <form id="wForm" autocomplete="off" novalidate>
      <label class="form-label" for="wName">Nome</label>
      <input id="wName" name="name" class="text-input" maxlength="40" value="${esc(w.name)}" placeholder="Ex.: Superiores">
      <span class="form-label">Tipo</span>
      <div class="segmented">${Object.entries(TYPES).map(([k, label]) => `
        <label><input type="radio" name="type" value="${k}" ${w.type === k ? 'checked' : ''}>${icon(k)}<span>${label}</span></label>`).join('')}</div>
      <p class="muted hint" id="typeHint"></p>
      <span class="form-label">Cor</span>
      <div class="swatches">${PALETTE.map((c, k) => `
        <label style="background:${c}" aria-label="Cor ${k + 1}"><input type="radio" name="color" value="${c}" ${w.color === c ? 'checked' : ''}></label>`).join('')}</div>
      <span class="form-label">Dias fixos (opcional)</span>
      <div class="day-chips">${DAY_SHORT.map((d, k) => `
        <label><input type="checkbox" name="days" value="${k}" ${w.days.includes(k) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div>
      <p class="muted hint">Nesses dias o treino aparece como "Hoje". Sem dias fixos, a musculação entra no rodízio.</p>
      <div data-field="minutes">
        <label class="form-label" for="wMin" id="wMinLabel"></label>
        <input id="wMin" name="minutes" class="text-input short" type="number" inputmode="numeric" min="1" max="600" value="${w.minutes || ''}">
      </div>
      <div data-field="exercises">
        <label class="form-label" for="wEx" id="wExLabel"></label>
        <textarea id="wEx" name="exercises" spellcheck="false">${esc(exText)}</textarea>
      </div>
      <p id="editErr" style="color:var(--danger)"></p>
      <div class="form-actions">
        ${isNew ? '' : `<button type="button" class="btn btn-ghost btn-danger" data-action="delete" data-i="${i}">Excluir</button>`}
        <button type="submit" class="btn btn-primary">${isNew ? 'Criar treino' : 'Salvar'}</button>
      </div>
    </form>`;

  const form = $('#wForm');
  // Mostra só os campos que fazem sentido para o tipo escolhido
  const applyType = () => {
    const t = form.querySelector('input[name="type"]:checked').value;
    const cfg = TYPE_FORM[t];
    $('#typeHint').textContent = cfg.hint;
    form.querySelector('[data-field="minutes"]').hidden = !cfg.minutes;
    form.querySelector('[data-field="exercises"]').hidden = !cfg.exLabel;
    $('#wMinLabel').textContent = cfg.minutes || '';
    $('#wExLabel').textContent = cfg.exLabel || '';
    $('#wEx').placeholder = cfg.placeholder || '';
    if (cfg.minutes && !$('#wMin').value) $('#wMin').value = t === 'amrap' ? 20 : 60;
  };
  form.addEventListener('change', (e) => { if (e.target.name === 'type') applyType(); });
  form.addEventListener('submit', (e) => { e.preventDefault(); saveWorkoutForm(form, i); });
  applyType();
}

function parseExercises(text, type) {
  const exercises = [];
  const errors = [];
  String(text).split('\n').map((l) => l.trim()).filter(Boolean).forEach((line, n) => {
    if (type === 'amrap') {
      // Aceita "Flexões; 15" ou "15 Flexões"
      const a = line.match(/^(.+?)\s*[;,]\s*(?:\d+\s*[xX×]\s*)?(\d+)$/);
      const b = line.match(/^(\d+)\s+(.+)$/);
      if (a) exercises.push({ name: a[1].trim(), sets: 1, reps: +a[2] });
      else if (b) exercises.push({ name: b[2].trim(), sets: 1, reps: +b[1] });
      else errors.push(`linha ${n + 1} ("${line}")`);
    } else {
      // "Nome; 4x12" · "Nome; 3xmáx" (ou "3x max") · "Nome; 3x30s" (ou "3x30 seg")
      const m = line.match(/^(.+?)\s*[;,]\s*(\d+)\s*[xX×]\s*(\d+\s*(?:s|seg|segundos?)?|m[aá]x(?:imo)?)$/i);
      if (!m) { errors.push(`linha ${n + 1} ("${line}")`); return; }
      const t = m[3].toLowerCase();
      const base = { name: m[1].trim(), sets: Math.min(+m[2], 20) };
      if (/^m/.test(t)) exercises.push({ ...base, mode: 'max', reps: null });
      else if (/\D/.test(t)) exercises.push({ ...base, mode: 'time', reps: parseInt(t, 10) });
      else exercises.push({ ...base, mode: 'reps', reps: +t });
    }
  });
  return { exercises, errors };
}

function saveWorkoutForm(form, i) {
  const fd = new FormData(form);
  const isNew = i === null;
  const old = isNew ? null : state.workouts[i];
  const fail = (msg) => { $('#editErr').textContent = msg; };
  const name = String(fd.get('name') || '').trim();
  const type = String(fd.get('type') || 'musculacao');
  if (!name) return fail('Dê um nome ao treino.');
  if (state.workouts.some((w, k) => k !== i && w.name.toLowerCase() === name.toLowerCase())) return fail('Já existe um treino com esse nome.');
  let exercises = [];
  if (type === 'musculacao' || type === 'amrap') {
    const parsed = parseExercises(fd.get('exercises') || '', type);
    if (parsed.errors.length) {
      return fail(`Não entendi a ${parsed.errors.join(', ')}. Use ${type === 'amrap' ? '"Nome; 15"' : '"Nome; 4x12", "Nome; 3xmáx" ou "Nome; 3x30s"'}.`);
    }
    exercises = parsed.exercises;
  }
  const minutes = parseInt(fd.get('minutes'), 10);
  if (type === 'amrap' && !(minutes > 0)) return fail('Informe o tempo limite em minutos.');

  const w = normalizeWorkout({
    name, type, exercises,
    color: fd.get('color') || (old && old.color) || nextFreeColor(),
    days: fd.getAll('days').map(Number),
    minutes: type === 'musculacao' ? null : minutes,
  }, isNew ? state.workouts.length : i);

  if (isNew) state.workouts.push(w);
  else {
    if (old.name !== w.name) renameWorkout(old.name, w.name);
    state.workouts[i] = w;
  }
  rebuildSession(w);
  markWorkoutsChanged();
  toast(isNew ? 'Treino criado' : 'Treino salvo');
  go('#/treinos');
  return undefined;
}

// Renomear: atualiza o histórico local e o treino em andamento
function renameWorkout(from, to) {
  state.history.forEach((h) => { if (h.workout === from) h.workout = to; });
  save('history');
  if (state.session && state.session.workout === from) { state.session.workout = to; save('session'); }
}

/* ---------- Aba Histórico ---------- */
const ui = { month: null, day: null, chartWorkout: null, chartMetric: 'volume', runMetric: 'pace' };

function renderHistory() {
  setHeader('Histórico', true);
  const now = new Date();
  if (!ui.month) ui.month = { y: now.getFullYear(), m: now.getMonth() };
  const { y, m } = ui.month;
  const monthKey = `${y}-${pad(m + 1)}`;
  const sessions = getSessions();
  const monthSessions = sessions.filter((s) => s.date.startsWith(monthKey));
  const byDate = {};
  monthSessions.forEach((s) => { (byDate[s.date] = byDate[s.date] || []).push(s); });
  const daysTrained = Object.keys(byDate).length;

  // Calendário: espaços vazios até o primeiro dia da semana, depois os dias do mês
  const startDow = new Date(y, m, 1).getDay();
  const daysIn = new Date(y, m + 1, 0).getDate();
  let cells = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d) => `<div class="dow" aria-hidden="true">${d}</div>`).join('');
  cells += '<div></div>'.repeat(startDow);
  for (let d = 1; d <= daysIn; d++) {
    const iso = `${monthKey}-${pad(d)}`;
    const list = byDate[iso] || [];
    const names = [...new Set(list.map((s) => s.workout))];
    const cls = ['day', list.length && 'has', iso === today() && 'today', iso === ui.day && 'selected'].filter(Boolean).join(' ');
    cells += `<button class="${cls}" ${list.length ? `data-action="day" data-date="${iso}"` : 'tabindex="-1"'}
      aria-label="${d} de ${MONTHS[m]}${names.length ? `: ${esc(names.join(', '))}` : ''}">
      <span>${d}</span><span class="dots">${names.slice(0, 3).map((n) => `<i style="background:${esc(colorOf(n))}"></i>`).join('')}</span></button>`;
  }

  // Sem legenda separada: as cores já aparecem nos botões da Evolução logo abaixo,
  // e tocar num dia mostra o que foi feito nele.

  const dayList = ui.day && byDate[ui.day];
  const detail = dayList ? `<div class="day-detail">
      <strong>${fmtDate(ui.day)}</strong>
      ${dayList.map((s) => `<div class="item">${dot(colorOf(s.workout))}<div><b>${esc(s.workout)}</b>
        <div class="muted">${esc(sessionSummary(s))}</div></div></div>`).join('')}</div>` : '';

  view.innerHTML = `
    <section class="panel">
      <div class="month-nav">
        <button class="icon-btn" data-action="month" data-d="-1" aria-label="Mês anterior">‹</button>
        <h2>${MONTHS[m]} ${y}</h2>
        <button class="icon-btn" data-action="month" data-d="1" aria-label="Próximo mês">›</button>
      </div>
      <p class="muted" style="margin:0 0 10px;text-align:center">${daysTrained} ${daysTrained === 1 ? 'dia' : 'dias'} de treino</p>
      <div class="calendar">${cells}</div>
      ${detail || (daysTrained ? '<p class="muted hint" style="text-align:center;margin:10px 0 0">Toque num dia para ver o treino.</p>' : '')}
    </section>
    <section class="panel" id="evolution"></section>`;
  renderEvolution(sessions);
}

/* =====================================================================
   7. GRÁFICOS (SVG desenhado à mão, sem bibliotecas)
   ===================================================================== */
function renderEvolution(sessions) {
  const box = $('#evolution');
  const withData = state.workouts.filter((w) => sessions.some((s) => s.workout === w.name));
  if (!ui.chartWorkout || !workoutByName(ui.chartWorkout)) ui.chartWorkout = (withData[0] || state.workouts[0] || {}).name;
  const w = workoutByName(ui.chartWorkout);
  const chips = state.workouts.map((x) => `<button class="chip ${x.name === ui.chartWorkout ? 'active' : ''}" data-action="chart-w" data-name="${esc(x.name)}">
    ${dot(x.color)}${esc(x.name)}</button>`).join('');
  if (!w) { box.innerHTML = '<h2>Evolução</h2><p class="muted empty">Nenhum treino cadastrado.</p>'; return; }
  const mine = sessions.filter((s) => s.workout === w.name);

  let title; let sub; let controls = ''; let draw; let rows;
  // Os últimos 6 meses, do mais antigo ao atual: [{ key: '2026-12', name: 'dezembro' }, ...]
  const lastMonths = () => Array.from({ length: 6 }, (_, k) => {
    const d = new Date(new Date().getFullYear(), new Date().getMonth() - (5 - k), 1);
    return { key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, name: MONTHS[d.getMonth()] };
  });
  if (w.type === 'corrida') {
    const runs = mine.filter((s) => sessionKind(s) === 'corrida').map((s) => ({ date: s.date, ...runResult(s) }));
    if (!['pace', 'dist', 'month'].includes(ui.runMetric)) ui.runMetric = 'pace';
    controls = `<select class="select" id="chartMetric" data-key="runMetric" aria-label="Medida do gráfico">
      <option value="pace">Ritmo médio (min/km)</option>
      <option value="dist">Distância por corrida</option>
      <option value="month">Km por mês</option></select>`;
    if (ui.runMetric === 'month') {
      const bars = lastMonths().map(({ key, name }) => {
        const list = runs.filter((r) => r.date.startsWith(key));
        const km = list.reduce((a, r) => a + r.km, 0);
        return { label: name.slice(0, 3), y: Math.round(km * 10) / 10, tip: `${fmtKm(km)} km`, tipSub: `${name} · ${list.length} ${list.length === 1 ? 'corrida' : 'corridas'}` };
      });
      title = 'Km por mês';
      sub = 'Últimos 6 meses';
      rows = bars.map((b) => [b.tipSub.split(' ·')[0], b.tip]);
      draw = (el) => drawBarChart(el, bars, w.color);
    } else if (ui.runMetric === 'dist') {
      const pts = runs.filter((r) => r.km).map((r) => ({ date: r.date, y: r.km, text: `${fmtKm(r.km)} km` }));
      title = 'Distância por corrida';
      sub = 'Em km';
      rows = pts.map((p) => [fmtDate(p.date), p.text]);
      draw = (el) => drawLineChart(el, pts, w.color, (v) => fmtNum(v));
    } else {
      const pts = runs.filter((r) => r.pace).map((r) => ({ date: r.date, y: r.pace, text: `${fmtPace(r.pace)} /km` }));
      title = 'Ritmo médio';
      sub = 'Minutos por km: quanto menor, mais rápido';
      rows = pts.map((p) => [fmtDate(p.date), p.text]);
      draw = (el) => drawLineChart(el, pts, w.color, fmtPace);
    }
  } else if (w.type === 'presenca') {
    // Barras: quantos treinos por mês, nos últimos 6 meses
    const bars = [];
    const ref = new Date();
    for (let k = 5; k >= 0; k--) {
      const d = new Date(ref.getFullYear(), ref.getMonth() - k, 1);
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
      const list = mine.filter((s) => s.date.startsWith(key));
      const mins = list.reduce((a, s) => a + (s.rows[0].minutes || 0), 0);
      bars.push({ label: MONTHS[d.getMonth()].slice(0, 3), y: list.length,
        tip: `${list.length} ${list.length === 1 ? 'treino' : 'treinos'}`, tipSub: `${MONTHS[d.getMonth()]}${mins ? ` · ${mins} min` : ''}` });
    }
    title = 'Treinos por mês';
    sub = 'Últimos 6 meses';
    rows = bars.map((b) => [b.tipSub.split(' ·')[0], b.tip]);
    draw = (el) => drawBarChart(el, bars, w.color);
  } else if (w.type === 'amrap') {
    const perRound = w.exercises.reduce((a, e) => a + e.reps, 0);
    const pts = mine.filter((s) => sessionKind(s) === 'amrap').map((s) => {
      const r = amrapResult(s);
      return { date: s.date, y: r.rounds + (perRound ? r.extra / perRound : 0), text: fmtAmrap(r.rounds, r.extra) };
    });
    title = 'Rodadas por treino';
    sub = 'Rodadas completas + a fração da rodada incompleta';
    rows = pts.map((p) => [fmtDate(p.date), p.text]);
    draw = (el) => drawLineChart(el, pts, w.color, (v) => fmtNum(v));
  } else {
    const strength = mine.filter((s) => sessionKind(s) === 'musculacao');
    /*
      Cada exercício ganha as medidas que fazem sentido para os dados dele:
      - ex:  carga máxima (quando você anotou carga)
      - rep: repetições da melhor série (barra fixa, abdominal: o "máximo que der")
      - sec: tempo total somando as séries (twist russo, prancha)
    */
    const allRows = strength.flatMap((s) => s.rows);
    const exNames = [...new Set(allRows.map((r) => r.exercise))];
    const exOptions = exNames.flatMap((n) => {
      const rs = allRows.filter((r) => r.exercise === n);
      const timed = rs.some((r) => r.seconds !== null && r.seconds !== undefined);
      const def = w.exercises.find((e) => e.name === n);
      const opts = [];
      if (rs.some((r) => hasWeight(r.weight))) opts.push([`ex:${n}`, `${n}: carga máxima`]);
      if (timed) opts.push([`sec:${n}`, `${n}: tempo total`]);
      else if ((def && def.mode === 'max') || !rs.some((r) => hasWeight(r.weight))) opts.push([`rep:${n}`, `${n}: melhor série (reps)`]);
      return opts;
    });
    const anyWeight = allRows.some((r) => hasWeight(r.weight));
    const valid = ['volume', 'reps', ...exOptions.map(([v]) => v)];
    if (!valid.includes(ui.chartMetric)) ui.chartMetric = anyWeight ? 'volume' : 'reps';
    controls = `<select class="select" id="chartMetric" data-key="chartMetric" aria-label="Medida do gráfico">
      <optgroup label="Treino todo">
        <option value="volume">Volume (kg × reps)</option>
        <option value="reps">Repetições totais</option></optgroup>
      ${exOptions.length ? `<optgroup label="Por exercício">${exOptions.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('')}</optgroup>` : ''}</select>`;
    let pts;
    // "rep:Barra fixa" → kind "rep", ex "Barra fixa"
    const cut = ui.chartMetric.indexOf(':');
    const [kind, ex] = cut > 0 ? [ui.chartMetric.slice(0, cut), ui.chartMetric.slice(cut + 1)] : [ui.chartMetric, null];
    if (kind === 'ex') {
      pts = strength.map((s) => {
        const ws = s.rows.filter((r) => r.exercise === ex && hasWeight(r.weight)).map((r) => Number(r.weight));
        return ws.length ? { date: s.date, y: Math.max(...ws), text: fmtKg(Math.max(...ws)) } : null;
      }).filter(Boolean);
      title = `Carga máxima: ${ex}`;
      sub = 'A maior carga usada no exercício em cada treino';
    } else if (kind === 'rep') {
      pts = strength.map((s) => {
        const rs = s.rows.filter((r) => r.exercise === ex && r.reps !== null && r.reps !== undefined).map((r) => r.reps);
        if (!rs.length) return null;
        const best = Math.max(...rs);
        return { date: s.date, y: best, text: `${best} reps${rs.length > 1 ? ` (total ${rs.reduce((a, b) => a + b, 0)} em ${rs.length} séries)` : ''}` };
      }).filter(Boolean);
      title = `Melhor série: ${ex}`;
      sub = 'O máximo de repetições numa série, em cada treino';
    } else if (kind === 'sec') {
      pts = strength.map((s) => {
        const ss = s.rows.filter((r) => r.exercise === ex && r.seconds !== null && r.seconds !== undefined).map((r) => r.seconds);
        if (!ss.length) return null;
        const tot = ss.reduce((a, b) => a + b, 0);
        return { date: s.date, y: tot, text: `${tot} s (${ss.map((x) => `${x}s`).join(' · ')})` };
      }).filter(Boolean);
      title = `Tempo total: ${ex}`;
      sub = 'Soma dos segundos de todas as séries';
    } else if (ui.chartMetric === 'reps') {
      pts = strength.map((s) => { const r = s.rows.reduce((a, x) => a + (x.reps || 0), 0); return { date: s.date, y: r, text: `${r} reps` }; });
      title = 'Repetições totais';
      sub = 'Soma das repetições de todas as séries';
    } else {
      pts = strength.map((s) => { const v = sessionVolume(s); return { date: s.date, y: v, text: `${fmtNum(v)} kg` }; });
      title = 'Volume do treino';
      sub = 'Soma de repetições × carga de cada série';
    }
    rows = pts.map((p) => [fmtDate(p.date), p.text]);
    draw = (el) => drawLineChart(el, pts, w.color, compact);
  }

  box.innerHTML = `
    <h2 style="margin-bottom:10px">Evolução</h2>
    <div class="chip-row">${chips}</div>
    ${controls}
    <p class="chart-title">${esc(title)}</p>
    <p class="muted chart-sub">${esc(sub)}</p>
    <div class="chart-wrap" id="chart"></div>
    ${rows.length ? `<details class="data-table"><summary>Ver dados</summary><table>
      <thead><tr><th>${w.type === 'presenca' || (w.type === 'corrida' && ui.runMetric === 'month') ? 'Mês' : 'Data'}</th><th>Valor</th></tr></thead>
      <tbody>${rows.slice().reverse().map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</tbody></table></details>` : ''}`;
  const sel = $('#chartMetric');
  if (sel) {
    const key = sel.dataset.key; // qual preferência este seletor controla (musculação ou corrida)
    sel.value = ui[key];
    sel.addEventListener('change', () => { ui[key] = sel.value; renderEvolution(getSessions()); });
  }
  draw($('#chart'));
}

const compact = (v) => (v >= 1000 ? `${fmtNum(v / 1000)} mil` : fmtNum(v));

// Escolhe marcas "redondas" para o eixo (0, 5, 10... ou 0, 200, 400...)
function niceTicks(min, max, count = 4) {
  if (min === max) { const pad1 = Math.abs(min) * 0.1 || 1; min -= pad1; max += pad1; }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag;
  const start = Math.floor(min / step) * step;
  const ticks = [];
  for (let v = start; v <= max + step * 0.001; v += step) ticks.push(Math.round(v * 1000) / 1000);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

const svgEl = (w, h, inner) => `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img">${inner}</svg>`;

function drawLineChart(el, pts, color, fmtY) {
  if (!pts.length) { el.innerHTML = '<p class="muted empty">Ainda sem registros. Faça este treino para ver a evolução.</p>'; return; }
  const W = Math.max(260, el.clientWidth);
  const H = 210;
  const m = { t: 22, r: 16, b: 26, l: 44 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const ys = pts.map((p) => p.y);
  const ticks = niceTicks(Math.min(...ys), Math.max(...ys));
  const y0 = ticks[0];
  const y1 = ticks[ticks.length - 1];
  // Um ponto por treino, espaçados igualmente
  const x = (i) => m.l + (pts.length === 1 ? iw / 2 : (i * iw) / (pts.length - 1));
  const y = (v) => m.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;

  let g = '';
  ticks.forEach((t, k) => {
    const yy = y(t);
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}" stroke="${k === 0 ? 'var(--axis)' : 'var(--grid)'}" stroke-width="1"/>`;
    g += `<text x="${m.l - 8}" y="${yy + 4}" text-anchor="end">${esc(fmtY(t))}</text>`;
  });
  const labelIdx = pts.length <= 2 ? pts.map((_, i) => i) : [0, Math.floor((pts.length - 1) / 2), pts.length - 1];
  [...new Set(labelIdx)].forEach((i) => {
    const anchor = pts.length === 1 ? 'middle' : i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle';
    g += `<text x="${x(i)}" y="${H - 6}" text-anchor="${anchor}">${fmtDate(pts[i].date)}</text>`;
  });
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ');
  g += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  pts.forEach((p, i) => { g += `<circle cx="${x(i)}" cy="${y(p.y)}" r="4" fill="${color}" stroke="var(--card)" stroke-width="2"/>`; });
  // Rótulo só no último ponto (o valor mais recente)
  const li = pts.length - 1;
  g += `<text x="${x(li)}" y="${y(pts[li].y) - 10}" text-anchor="${pts.length === 1 ? 'middle' : 'end'}" style="fill:var(--text);font-weight:700">${esc(pts[li].text)}</text>`;
  g += `<line id="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" stroke="var(--axis)" stroke-width="1" visibility="hidden"/>`;
  g += `<circle id="crossDot" r="6" fill="${color}" stroke="var(--card)" stroke-width="2" visibility="hidden"/>`;
  g += `<rect x="${m.l - 10}" y="0" width="${iw + 20}" height="${H}" fill="transparent" id="hit"/>`;
  el.innerHTML = svgEl(W, H, g) + '<div class="chart-tip" hidden></div>';

  // Toque/arraste mostra o valor do treino mais próximo
  const svg = el.querySelector('svg');
  const tip = el.querySelector('.chart-tip');
  const cross = el.querySelector('#cross');
  const cdot = el.querySelector('#crossDot');
  const show = (ev) => {
    const px = ev.clientX - svg.getBoundingClientRect().left;
    let best = 0;
    pts.forEach((_, i) => { if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i; });
    const cx = x(best);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
    cdot.setAttribute('cx', cx); cdot.setAttribute('cy', y(pts[best].y)); cdot.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${esc(pts[best].text)}</b>${fmtDate(pts[best].date)}`;
    tip.hidden = false;
    tip.style.left = `${Math.min(Math.max(cx, 60), W - 60)}px`;
  };
  const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); cdot.setAttribute('visibility', 'hidden'); };
  const hit = el.querySelector('#hit');
  hit.addEventListener('pointerdown', show);
  hit.addEventListener('pointermove', show);
  hit.addEventListener('pointerleave', hide);
}

function drawBarChart(el, bars, color) {
  const W = Math.max(260, el.clientWidth);
  const H = 190;
  const m = { t: 14, r: 12, b: 26, l: 32 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const ticks = niceTicks(0, Math.max(4, ...bars.map((b) => b.y)));
  const top = ticks[ticks.length - 1];
  const slot = iw / bars.length;
  const bw = Math.min(28, slot * 0.6);
  const y = (v) => m.t + ih - (v / top) * ih;
  let g = '';
  ticks.forEach((t, k) => {
    g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="${k === 0 ? 'var(--axis)' : 'var(--grid)'}" stroke-width="1"/>`;
    g += `<text x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${t}</text>`;
  });
  bars.forEach((b, i) => {
    const cx = m.l + slot * i + slot / 2;
    const x0 = cx - bw / 2;
    const yb = y(0);
    if (b.y > 0) {
      // Barra com cantos de 4px arredondados só em cima, apoiada na base
      const yt = y(b.y);
      const r = Math.min(4, (yb - yt) / 2, bw / 2);
      g += `<path d="M${x0},${yb} V${yt + r} Q${x0},${yt} ${x0 + r},${yt} H${x0 + bw - r} Q${x0 + bw},${yt} ${x0 + bw},${yt + r} V${yb} Z" fill="${color}"/>`;
    }
    g += `<text x="${cx}" y="${H - 6}" text-anchor="middle">${b.label}</text>`;
    g += `<rect class="bar-hit" data-i="${i}" x="${m.l + slot * i}" y="0" width="${slot}" height="${H}" fill="transparent"/>`;
  });
  el.innerHTML = svgEl(W, H, g) + '<div class="chart-tip" hidden></div>';
  const tip = el.querySelector('.chart-tip');
  el.querySelectorAll('.bar-hit').forEach((r) => {
    const showTip = () => {
      const i = Number(r.dataset.i);
      tip.innerHTML = `<b>${esc(bars[i].tip)}</b>${esc(bars[i].tipSub)}`;
      tip.hidden = false;
      tip.style.left = `${Math.min(Math.max(m.l + slot * i + slot / 2, 60), W - 60)}px`;
    };
    r.addEventListener('pointerenter', showTip);
    r.addEventListener('pointerdown', showTip);
  });
  el.querySelector('svg').addEventListener('pointerleave', () => { tip.hidden = true; });
}

/* ---------- Configurações ---------- */
function renderSettings() {
  setHeader('Configurações', true);
  const st = Sheets.status();
  const pending = state.history.filter((h) => !h.synced).length;
  let google;
  if (!st.configured) {
    google = `<p class="muted">A conexão com o Google ainda não foi configurada. Preencha as chaves no arquivo
      <b>config.js</b> (o passo a passo está no LEIA-ME).</p>`;
  } else if (!st.spreadsheet) {
    google = `<p class="muted">Hoje seus dados estão só neste aparelho. Conecte uma planilha do seu Google Drive
        para guardar treinos, hábitos e leituras e não perder nada se trocar de celular ou limpar o navegador.</p>
      <ol class="steps">
        <li>Toque em <b>Criar minha planilha</b>. Se já usou o app em outro aparelho, toque em <b>Escolher planilha existente</b>.</li>
        <li>Entre com sua conta Google e toque em <b>Continuar</b> para permitir o acesso.
          Se aparecer “O Google não verificou este app”, toque em <b>Avançado</b> e depois em <b>Acessar</b>.</li>
        <li>Pronto: o app passa a salvar sozinho na planilha.</li>
      </ol>
      <button class="btn btn-primary" data-action="g-create">Criar minha planilha</button>
      <button class="btn" data-action="g-pick">Escolher planilha existente</button>`;
  } else {
    google = `<p class="status"><span class="dot ${st.connected ? 'on' : ''}"></span>${esc(st.spreadsheet.name)}</p>
      <p class="muted">Envia o que você registrou e traz o que mudou na planilha. Acontece sozinho ao abrir o app
        e ao finalizar um treino.${pending ? ` <b>${pending} registros aguardando envio.</b>` : ''}</p>
      <button class="btn btn-primary" data-action="sync">Sincronizar</button>
      <a class="btn" style="display:inline-flex;align-items:center;text-decoration:none"
         href="https://docs.google.com/spreadsheets/d/${encodeURIComponent(st.spreadsheet.id)}" target="_blank" rel="noopener">Abrir planilha</a>
      <button class="btn btn-ghost" data-action="g-disconnect">Desconectar</button>`;
  }
  // Sem planilha conectada, o painel do Google vem primeiro (é o mais importante)
  const googlePanel = `<section class="panel ${st.configured && !st.spreadsheet ? 'panel-alert' : ''}" id="googlePanel"><h2>Google Planilhas</h2>${google}</section>`;
  const googleFirst = st.configured && !st.spreadsheet;
  view.innerHTML = `
    ${googleFirst ? googlePanel : ''}
    <section class="panel"><h2>Abas no menu</h2>
      <p class="muted">Mostre só o que você usa. Ocultar uma aba não apaga nada.</p>
      ${Object.entries(GROUPS).map(([k, g]) => `<label class="check-row"><input type="checkbox" data-group-toggle="${k}" ${tabVisible(k) ? 'checked' : ''}><span>${g.label}</span></label>`).join('')}
    </section>
    ${tabVisible('treino') ? `<section class="panel"><h2>Treinos</h2>
      <label class="muted" style="display:block">Descanso entre séries (segundos)
        <input id="restInput" class="text-input short" type="number" inputmode="numeric" min="10" max="600" value="${restSeconds()}" style="display:block;margin-top:6px">
      </label></section>` : ''}
    ${googleFirst ? '' : googlePanel}
    <section class="panel"><h2>Backup</h2>
      <p class="muted">Salve uma cópia dos seus dados num arquivo, ou restaure de um.</p>
      <button class="btn" data-action="export">Exportar backup</button>
      <button class="btn" data-action="import">Importar backup</button>
      <input id="importFile" type="file" accept="application/json,.json" hidden></section>`;

  // Liga/desliga abas; pelo menos uma precisa ficar visível
  view.querySelectorAll('[data-group-toggle]').forEach((cb) => cb.addEventListener('change', () => {
    const tabs = { ...store.get('tabs', {}), [cb.dataset.groupToggle]: cb.checked };
    if (!Object.keys(GROUPS).some((k) => tabs[k] !== false)) { cb.checked = true; toast('Deixe pelo menos uma aba visível'); return; }
    store.set('tabs', tabs);
    renderSettings();
  }));
  $('#restInput')?.addEventListener('change', (e) => {
    const v = Math.min(600, Math.max(10, parseInt(e.target.value, 10) || 60));
    store.set('restSeconds', v);
    e.target.value = v;
    toast(`Descanso: ${v} segundos`);
  });
  $('#importFile').addEventListener('change', importBackup);
}

function exportBackup() {
  const data = {
    app: 'treino', version: 4, exportedAt: new Date().toISOString(), workouts: state.workouts, history: state.history,
    habits: H.habits, habitLog: H.log, books: B.books, readLog: B.log, bookNotes: B.notes, readingGoal: B.goal,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `treino-backup-${today()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importBackup(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.workouts) || !Array.isArray(data.history)) throw new Error('formato');
    if (!confirm(`Substituir seus dados pelo backup (${data.history.length} registros)?`)) return;
    state.workouts = data.workouts.map(normalizeWorkout);
    state.history = data.history;
    save('history');
    if (Array.isArray(data.habits)) { // backups antigos não têm hábitos
      H.habits = data.habits.map(normalizeHabit);
      H.log = data.habitLog || {};
      H.dirty = true;
      saveHabitsLocal();
    }
    if (Array.isArray(data.books)) {
      B.books = data.books.map(normalizeBook);
      B.log = data.readLog || [];
      B.notes = data.bookNotes || [];
      if (data.readingGoal) B.goal = { ...B.goal, ...data.readingGoal };
      B.dirty = true;
      saveBooksLocal();
    }
    markWorkoutsChanged();
    toast('Backup restaurado');
    render();
  } catch {
    toast('Arquivo de backup inválido');
  }
}

/* =====================================================================
   8. AÇÕES (um único "ouvinte" de cliques para a tela toda)
   ===================================================================== */
async function runGoogle(task, okMsg) {
  try {
    await task();
    if (okMsg) toast(okMsg);
  } catch (err) {
    console.warn(err);
    toast(err.message === 'needs-login' ? 'Login com o Google cancelado' : `Erro: ${err.message}`);
  }
  render();
}

function bump(input, delta, min = 0) {
  input.value = Math.max(min, (parseInt(input.value, 10) || 0) + delta);
  input.dispatchEvent(new Event('change'));
}

view.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]');
  if (!b) return;
  const i = Number(b.dataset.i);
  const s = state.session;
  switch (b.dataset.action) {
    case 'resume': go('#/treino'); break;
    case 'start': {
      const w = state.workouts[i];
      if (w.type === 'presenca') { go(`#/registrar/${i}`); break; }
      const busy = s && (s.type === 'amrap' ? s.startedAt : s.type === 'corrida' ? (s.accMs || s.runStart) : doneCount(s));
      if (busy && !confirm(`Você tem um ${s.workout} em andamento. Descartar e começar ${w.name}?`)) return;
      stopTimer(); cancelBeeps();
      startSession(w);
      go('#/treino');
      break;
    }
    case 'set': openSheet(Number(b.dataset.e), Number(b.dataset.s)); break;
    case 'finish': finishWorkout(); break;
    case 'discard':
      if (confirm('Descartar este treino? O que foi anotado hoje será perdido.')) {
        state.session = null; save('session'); stopTimer(); cancelBeeps(); go('#/');
      }
      break;
    case 'amrap-start': startAmrap(); break;
    case 'amrap-plus': s.rounds += 1; save('session'); navigator.vibrate?.(40); render(); break;
    case 'amrap-minus': s.rounds = Math.max(0, s.rounds - 1); save('session'); render(); break;
    case 'amrap-extra': bump($('#amrapExtra'), Number(b.dataset.d)); break;
    case 'amrap-finish': $('#amrapExtra')?.dispatchEvent(new Event('change')); finishAmrap(); break;
    case 'run-toggle': runToggle(); break;
    case 'run-stop': runStop(); break;
    case 'run-manual': s.form = true; save('session'); render(); break;
    case 'run-back': s.form = false; save('session'); render(); break;
    case 'run-save': finishRun(); break;
    case 'r-dist': {
      const input = $('#rDist');
      input.value = toField(Math.max(0, (parseNum(input.value) || 0) + Number(b.dataset.d)));
      input.dispatchEvent(new Event('input'));
      break;
    }
    case 'p-min': bump($('#pMin'), Number(b.dataset.d)); break;
    case 'p-save': savePresence(i); break;
    case 'edit': go(`#/editar/${i}`); break;
    case 'new': go('#/novo'); break;
    case 'edit-current': go(`#/editar/${state.workouts.findIndex((w) => w.name === s.workout)}`); break;
    case 'delete': {
      const w = state.workouts[i];
      if (!confirm(`Excluir o treino ${w.name}? O histórico dele continua salvo.`)) return;
      state.workouts.splice(i, 1);
      if (s && s.workout === w.name) { state.session = null; save('session'); }
      markWorkoutsChanged();
      toast('Treino excluído');
      go('#/treinos');
      break;
    }
    case 'month': {
      const d = new Date(ui.month.y, ui.month.m + Number(b.dataset.d), 1);
      ui.month = { y: d.getFullYear(), m: d.getMonth() };
      ui.day = null;
      render();
      break;
    }
    case 'day': ui.day = ui.day === b.dataset.date ? null : b.dataset.date; render(); break;
    case 'chart-w': ui.chartWorkout = b.dataset.name; renderEvolution(getSessions()); break;
    case 'sync': syncNow('manual'); break;
    case 'g-create':
      runGoogle(async () => {
        await Sheets.createSpreadsheet(state.workouts);
        state.workoutsDirty = false; save('workoutsDirty');
        await syncNow(true);
      }, 'Planilha criada no seu Drive');
      break;
    case 'g-pick':
      runGoogle(async () => {
        const picked = await Sheets.pickSpreadsheet();
        if (!picked) return;
        await Sheets.useSpreadsheet(picked);
        state.workoutsDirty = false; save('workoutsDirty'); // os treinos da planilha escolhida prevalecem
        await syncNow(true);
      }, null);
      break;
    case 'g-disconnect':
      if (confirm('Desconectar a planilha? Seus dados continuam no celular e na planilha.')) { Sheets.disconnect(); render(); }
      break;
    case 'go-treinos': go('#/treinos'); break;
    case 'go-historico': go('#/historico'); break;
    case 'export': exportBackup(); break;
    case 'import': $('#importFile').click(); break;
    default: break;
  }
});

/* =====================================================================
   9. ROTAS (o que vem depois do # na URL decide a tela)
   ===================================================================== */
let navCount = 0;
function route() {
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  return { name: name || 'home', arg };
}
function go(hash) { if (location.hash === hash || (hash === '#/' && !location.hash)) render(); else location.hash = hash; }
function goBack() {
  const r = route().name;
  if (r === 'editar' || r === 'novo') go('#/treinos');
  else if (r === 'treinos' || r === 'historico') go('#/');
  else if (r === 'habito') go('#/habitos');
  else if (r === 'livro' || r === 'livro-novo' || r === 'meta-leitura') go('#/leitura');
  else if (r === 'livro-editar') go(`#/livro/${route().arg}`);
  else if (navCount > 0) history.back();
  else go('#/');
}

function render() {
  const r = route();
  const g = groupOf(r.name);
  if (g && !tabVisible(g)) { go(firstVisibleHome()); return; } // tela de uma aba oculta
  keepAwake(r.name === 'treino');
  view.style.removeProperty('--wc');
  if (r.name === 'treino') renderSession();
  else if (r.name === 'registrar') renderPresence(Number(r.arg));
  else if (r.name === 'treinos') renderWorkoutList();
  else if (r.name === 'editar') renderEditForm(Number(r.arg));
  else if (r.name === 'novo') renderEditForm(null);
  else if (r.name === 'historico') renderHistory();
  else if (r.name === 'config') renderSettings();
  else if (r.name === 'habitos') renderHabits();
  else if (r.name === 'habito') renderHabitForm(r.arg ? decodeURIComponent(r.arg) : null);
  else if (r.name === 'leitura') renderReading();
  else if (r.name === 'livro') renderBook(decodeURIComponent(r.arg || ''));
  else if (r.name === 'livro-novo') renderBookForm(null);
  else if (r.name === 'livro-editar') renderBookForm(decodeURIComponent(r.arg || ''));
  else if (r.name === 'meta-leitura') renderReadingGoal();
  else renderHome();
}

window.addEventListener('hashchange', () => { navCount++; render(); window.scrollTo(0, 0); });
$('#btnBack').addEventListener('click', goBack);
$('#btnSettings').addEventListener('click', () => go('#/config'));
$('#btnAdd').addEventListener('click', () => go({ habitos: '#/habito', leitura: '#/livro-novo' }[route().name] || '#/novo'));
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (route().name === 'historico') renderEvolution(getSessions()); }, 200);
});

/* =====================================================================
   10. INÍCIO
   ===================================================================== */
// Espera todos os scripts carregarem (o habits.js vem depois deste arquivo) antes de desenhar a tela
document.addEventListener('DOMContentLoaded', render);

// Sincroniza sozinho ao abrir (sem abrir janela de login) e quando a internet volta
Sheets.init().then(() => { if (Sheets.status().connected) syncNow(false); }).catch(() => {});
window.addEventListener('online', () => syncNow(false));

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
