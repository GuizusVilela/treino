'use strict';
/*
  Integração com o Google Planilhas.
  O app.js só usa as funções do objeto "Sheets" que este arquivo devolve no final.
*/
const Sheets = (() => {
  const CFG = window.APP_CONFIG || {};
  // drive.file = acesso SÓ às planilhas que o app criou ou que você escolheu
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const API = 'https://sheets.googleapis.com/v4/spreadsheets';
  const TAB_WORKOUTS = 'Treinos';
  const TAB_HISTORY = 'Histórico';
  const HEAD_WORKOUTS = ['Treino', 'Exercício', 'Séries', 'Repetições', 'Tipo', 'Cor', 'Dias', 'Minutos'];
  const HEAD_HISTORY = ['ID', 'Data', 'Treino', 'Exercício', 'Série', 'Repetições', 'Carga (kg)', 'Minutos', 'Observação', 'Distância (km)', 'Segundos'];
  const TYPE_LABEL = { musculacao: 'Musculação', presenca: 'Presença', amrap: 'Contra o tempo', corrida: 'Corrida' };
  const DAY_NAMES = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

  let tokenClient = null;
  let pending = null;              // login em andamento
  let pickerReady = null;
  let historyHeaderChecked = false;
  let token = readJSON('g_token'); // { value, exp }
  let sheet = readJSON('g_sheet'); // { id, name }

  function readJSON(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
  function writeJSON(k, v) { try { v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k); } catch { /* ignora */ } }

  const isConfigured = () => !!(CFG.GOOGLE_CLIENT_ID && CFG.GOOGLE_API_KEY && CFG.GOOGLE_APP_ID);
  const hasToken = () => !!(token && token.exp > Date.now() + 60_000);

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error('sem conexão com o Google'));
      document.head.appendChild(s);
    });
  }

  /* ---------- Carregar as bibliotecas do Google (no início, para o login abrir na hora) ---------- */
  let initPromise = null;
  function init() {
    if (!isConfigured()) return Promise.resolve(false);
    if (!initPromise) {
      initPromise = loadScript('https://accounts.google.com/gsi/client').then(() => {
        tokenClient = google.accounts.oauth2.initTokenClient({
          client_id: CFG.GOOGLE_CLIENT_ID,
          scope: SCOPE,
          callback: (resp) => {
            if (!pending) return;
            if (resp.error) { pending.reject(new Error('needs-login')); }
            else {
              token = { value: resp.access_token, exp: Date.now() + resp.expires_in * 1000 };
              writeJSON('g_token', token);
              localStorage.setItem('g_consented', '1');
              pending.resolve(token.value);
            }
            pending = null;
          },
          error_callback: () => { if (pending) { pending.reject(new Error('needs-login')); pending = null; } },
        });
        return true;
      }).catch((err) => { initPromise = null; throw err; });
      pickerReady = loadScript('https://apis.google.com/js/api.js')
        .then(() => new Promise((res) => gapi.load('picker', res)));
    }
    return initPromise;
  }

  /*
    Garante um token válido. IMPORTANTE: não é "async" de propósito. A janela de login
    precisa abrir no mesmo instante do toque do usuário, senão o navegador bloqueia o pop-up.
  */
  function ensureToken(interactive) {
    if (hasToken()) return Promise.resolve(token.value);
    if (!interactive) return Promise.reject(new Error('needs-login'));
    if (!tokenClient) return Promise.reject(new Error('Google ainda carregando, tente de novo em instantes'));
    if (pending) return pending.promise;
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    pending = { promise, resolve, reject };
    tokenClient.requestAccessToken({ prompt: localStorage.getItem('g_consented') ? '' : 'consent' });
    return promise;
  }

  /* ---------- Chamada genérica à API ---------- */
  async function api(path, { method = 'GET', body, interactive = false } = {}) {
    const t = await ensureToken(interactive);
    const res = await fetch(API + path, {
      method,
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { token = null; writeJSON('g_token', null); throw new Error('needs-login'); }
    if (!res.ok) {
      let msg = `Google respondeu ${res.status}`;
      try { msg = (await res.json()).error.message || msg; } catch { /* sem detalhes */ }
      throw new Error(msg);
    }
    return res.json();
  }

  const range = (tab, a1) => encodeURIComponent(`'${tab}'!${a1}`);
  const requireSheet = () => { if (!sheet) throw new Error('nenhuma planilha conectada'); return sheet.id; };
  // Impede que um texto começando com "=" vire fórmula na planilha
  const safeText = (s) => (/^[=+\-@]/.test(String(s)) ? `'${s}` : String(s));
  const unquote = (s) => String(s ?? '').replace(/^'/, '');

  // A planilha devolve datas como número de dias desde 30/12/1899
  function toISODate(v) {
    if (typeof v === 'number') {
      return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86_400_000).toISOString().slice(0, 10);
    }
    const m = String(v).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : String(v);
  }

  const noAccent = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  function parseType(v) {
    const n = noAccent(v);
    return Object.keys(TYPE_LABEL).find((k) => k === n || noAccent(TYPE_LABEL[k]) === n) || 'musculacao';
  }
  function parseDays(v) {
    return String(v || '').split(/[,;\s]+/).map((d) => DAY_NAMES.map(noAccent).indexOf(noAccent(d).slice(0, 3)))
      .filter((i) => i >= 0);
  }

  /*
    Coluna "Repetições" da aba Treinos:
    12 = 12 repetições · máx = o máximo que conseguir · 30s = 30 segundos
  */
  const repsCell = (e) => (e.mode === 'max' ? 'máx' : e.mode === 'time' ? `${e.reps}s` : e.reps);
  function parseRepsCell(v) {
    const t = noAccent(v);
    if (/^max/.test(t)) return { mode: 'max', reps: null };
    const sec = t.match(/^(\d+)\s*(s|seg|segundos?)$/);
    if (sec) return { mode: 'time', reps: Number(sec[1]) };
    const n = parseInt(t, 10);
    return n > 0 ? { mode: 'reps', reps: n } : null;
  }

  const workoutRows = (workouts) => workouts.flatMap((w) => {
    const meta = [TYPE_LABEL[w.type] || TYPE_LABEL.musculacao, w.color || '', (w.days || []).map((d) => DAY_NAMES[d]).join(', '), w.minutes || ''];
    const list = w.exercises.length ? w.exercises : [null];
    return list.map((e) => (e
      ? [w.name, e.name, w.type === 'amrap' ? '' : e.sets, repsCell(e), ...meta]
      : [w.name, '', '', '', ...meta]));
  });

  /* ---------- Operações usadas pelo app ---------- */

  async function createSpreadsheet(workouts) {
    const created = await api('', {
      method: 'POST',
      interactive: true,
      body: {
        properties: { title: 'Meu Treino', locale: 'pt_BR' },
        sheets: [
          { properties: { title: TAB_WORKOUTS, gridProperties: { frozenRowCount: 1 } } },
          { properties: { title: TAB_HISTORY, gridProperties: { frozenRowCount: 1 } } },
        ],
      },
    });
    sheet = { id: created.spreadsheetId, name: created.properties.title };
    writeJSON('g_sheet', sheet);
    await api(`/${sheet.id}/values:batchUpdate`, {
      method: 'POST',
      body: {
        valueInputOption: 'RAW',
        data: [
          { range: `'${TAB_WORKOUTS}'!A1`, values: [HEAD_WORKOUTS, ...workoutRows(workouts)] },
          { range: `'${TAB_HISTORY}'!A1`, values: [HEAD_HISTORY] },
        ],
      },
    });
    historyHeaderChecked = true;
    return sheet;
  }

  // Abre o seletor de arquivos do Google Drive, filtrado para planilhas
  async function pickSpreadsheet() {
    const t = await ensureToken(true);
    await pickerReady;
    return new Promise((resolve) => {
      const docs = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS)
        .setMode(google.picker.DocsViewMode.LIST);
      new google.picker.PickerBuilder()
        .addView(docs)
        .setOAuthToken(t)
        .setDeveloperKey(CFG.GOOGLE_API_KEY)
        .setAppId(CFG.GOOGLE_APP_ID)
        .setLocale('pt-BR')
        .setTitle('Escolha a planilha de treino')
        .setCallback((data) => {
          if (data.action === google.picker.Action.PICKED) resolve({ id: data.docs[0].id, name: data.docs[0].name });
          else if (data.action === google.picker.Action.CANCEL) resolve(null);
        })
        .build()
        .setVisible(true);
    });
  }

  // Usa uma planilha escolhida: cria as abas que faltarem
  async function useSpreadsheet({ id, name }) {
    const info = await api(`/${id}?fields=sheets.properties.title`, { interactive: true });
    const titles = info.sheets.map((s) => s.properties.title);
    const missing = [TAB_WORKOUTS, TAB_HISTORY].filter((t) => !titles.includes(t));
    if (missing.length) {
      await api(`/${id}:batchUpdate`, {
        method: 'POST',
        body: { requests: missing.map((title) => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } })) },
      });
    }
    await api(`/${id}/values:batchUpdate`, {
      method: 'POST',
      body: {
        valueInputOption: 'RAW',
        data: [{ range: `'${TAB_HISTORY}'!A1`, values: [HEAD_HISTORY] }]
          .concat(missing.includes(TAB_WORKOUTS) ? [{ range: `'${TAB_WORKOUTS}'!A1`, values: [HEAD_WORKOUTS] }] : []),
      },
    });
    historyHeaderChecked = true;
    sheet = { id, name };
    writeJSON('g_sheet', sheet);
  }

  async function loadWorkouts(interactive) {
    const id = requireSheet();
    const res = await api(`/${id}/values/${range(TAB_WORKOUTS, 'A2:H')}`, { interactive });
    const byName = new Map();
    for (const [w, ex, sets, reps, type, color, days, minutes] of res.values || []) {
      const name = String(w || '').trim();
      if (!name) continue;
      if (!byName.has(name)) {
        byName.set(name, { name, type: parseType(type), color: String(color || '').trim(), days: parseDays(days), minutes: parseInt(minutes, 10) || null, exercises: [] });
      }
      const wk = byName.get(name);
      const r = parseRepsCell(reps);
      const s = wk.type === 'amrap' ? 1 : parseInt(sets, 10);
      if (ex && s > 0 && r) wk.exercises.push({ name: String(ex).trim(), sets: Math.min(s, 20), ...r });
    }
    return [...byName.values()];
  }

  async function saveWorkouts(workouts, interactive) {
    const id = requireSheet();
    await api(`/${id}/values/${range(TAB_WORKOUTS, 'A2:H')}:clear`, { method: 'POST', interactive });
    await api(`/${id}/values/${range(TAB_WORKOUTS, 'A1')}?valueInputOption=RAW`, {
      method: 'PUT',
      body: { values: [HEAD_WORKOUTS, ...workoutRows(workouts)] },
    });
  }

  // Adiciona as linhas no fim da aba Histórico
  async function appendHistory(entries, interactive) {
    const id = requireSheet();
    const rows = entries.map((h) => [
      h.id, h.date, safeText(h.workout), safeText(h.exercise), h.set, h.reps ?? '', h.weight ?? '',
      h.minutes ?? '', h.note ? safeText(h.note) : '', h.distance ?? '', h.seconds ?? '',
    ]);
    // USER_ENTERED faz a planilha entender a data como data (bom para gráficos)
    await api(`/${id}/values/${range(TAB_HISTORY, 'A1:K1')}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, {
      method: 'POST', interactive, body: { values: rows },
    });
    if (!historyHeaderChecked) {
      // Planilhas de versões anteriores não tinham todas as colunas (Minutos, Observação, Distância, Segundos)
      await api(`/${id}/values/${range(TAB_HISTORY, 'A1:K1')}?valueInputOption=RAW`, { method: 'PUT', body: { values: [HEAD_HISTORY] } });
      historyHeaderChecked = true;
    }
  }

  async function loadHistory(interactive) {
    const id = requireSheet();
    const res = await api(`/${id}/values/${range(TAB_HISTORY, 'A2:K')}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`, { interactive });
    const num = (v) => (v === '' || v === undefined || v === null ? null : Number(v));
    return (res.values || [])
      .filter((r) => r[0] && r[3])
      .map(([rid, date, workout, exercise, set, reps, weight, minutes, note, distance, seconds]) => ({
        id: String(rid),
        sessionId: String(rid).split('-')[0],
        date: toISODate(date),
        workout: unquote(workout),
        exercise: unquote(exercise),
        set: Number(set) || 1,
        reps: num(reps),
        weight: num(weight),
        minutes: num(minutes),
        note: note ? unquote(note) : '',
        distance: num(distance),
        seconds: num(seconds),
      }));
  }

  function disconnect() {
    if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token.value, () => {});
    token = null; sheet = null;
    writeJSON('g_token', null); writeJSON('g_sheet', null);
    localStorage.removeItem('g_consented');
  }

  const status = () => ({ configured: isConfigured(), connected: hasToken(), spreadsheet: sheet });

  return {
    init, status, createSpreadsheet, pickSpreadsheet, useSpreadsheet,
    loadWorkouts, saveWorkouts, appendHistory, loadHistory, disconnect,
  };
})();
