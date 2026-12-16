(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const SUIT = { P: '♠', C: '♥', D: '♦', T: '♣' };
  const RED = { C: true, D: true };

  // ---------- Identidad local ----------
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  let token = store('c40_token');
  if (!token || !/^[a-zA-Z0-9_-]{8,64}$/.test(token)) {
    token = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    store('c40_token', token);
  }
  $('name').value = store('c40_name') || '';
  let soundOn = store('c40_sound') !== '0';
  const opts = { caidaLimpia: 4, ronda: 4, iluminar: true, pista: false };
  try { Object.assign(opts, JSON.parse(store('c40_opts') || '{}')); } catch (e) { /* */ }

  // ---------- Estado ----------
  let S = null;            // último estado del servidor
  let mode = 'home';       // home | quick | room | game
  let selHand = null;
  const selTable = new Set();
  let seenSeq = null;
  let chatUnread = false;
  const params = new URLSearchParams(location.search);
  let pendingCode = (params.get('sala') || '').toUpperCase().slice(0, 4);
  if (pendingCode) $('code').value = pendingCode;

  // ---------- Conexión ----------
  const socket = io({ reconnectionDelayMax: 4000 });
  let everConnected = false;
  const slowTimer = setTimeout(() => {
    if (!socket.connected) showConn('Despertando el servidor… puede tardar hasta 1 minuto la primera vez.');
  }, 2500);

  function showConn(text) { $('conn').textContent = text; $('conn').classList.remove('hidden'); }
  function hideConn() { $('conn').classList.add('hidden'); }

  socket.on('connect', () => {
    clearTimeout(slowTimer);
    hideConn();
    socket.emit('hello', { token, name: myName() });
    if (mode === 'quick' && everConnected) socket.emit('quickMatch', { name: myName(), opts });
    everConnected = true;
  });
  socket.on('disconnect', () => showConn('Sin conexión. Reconectando…'));
  let appVersion = null;
  socket.on('version', v => {
    if (appVersion && v !== appVersion) { location.reload(); return; }
    appVersion = v;
  });
  socket.io.on('reconnect_attempt', () => showConn('Sin conexión. Reconectando…'));

  // Los estados se procesan en orden para poder animar cada jugada
  const stateQueue = [];
  let busy = false;
  let shownMove = null;   // { gameNo, seq }
  socket.on('state', st => { stateQueue.push(st); pump(); });
  async function pump() {
    if (busy) return;
    busy = true;
    try {
      while (stateQueue.length) await applyState(stateQueue.shift(), stateQueue.length > 2);
    } finally { busy = false; }
  }
  async function applyState(st, catchUp) {
    if (!st) {
      if (mode === 'quick') return;
      S = null; shownMove = null;
      show('home');
      if (pendingCode && myName(true)) { joinCode(pendingCode); }
      return;
    }
    const prev = S;
    S = st;
    if (!st.game) {
      mode = 'room';
      $('roomCode').textContent = st.room.code;
      $('waitQuick').classList.add('hidden');
      $('waitRoom').classList.remove('hidden');
      show('wait');
      return;
    }
    if (mode !== 'game') requestWakeLock();
    mode = 'game';
    show('game');
    const g = st.game, lm = g.lastMove;
    const isNew = lm && shownMove && shownMove.gameNo === st.room.gameNo && lm.seq > shownMove.seq;
    shownMove = { gameNo: st.room.gameNo, seq: lm ? lm.seq : 0 };
    if (!isNew || catchUp || !prev || !prev.game) { render(); return; }
    await animateMove(g, lm);
  }

  const wait = ms => new Promise(r => setTimeout(r, ms));
  function moveText(lm, mine, oppName) {
    const who = mine ? 'Tú' : oppName;
    const c = lm.card ? lm.card.l + SUIT[lm.card.s] : '';
    if (lm.type === 'throw') return mine ? 'Tiraste ' + c : who + ' tiró ' + c;
    if (lm.type === 'steal') return (mine ? 'Robaste ' : who + ' robó ') + lm.taken.length + ' de escalera olvidada';
    const n = lm.taken.length;
    return (mine ? 'Te llevaste ' : who + ' se llevó ') + n + (n === 1 ? ' carta' : ' cartas') + ' con ' + c + (lm.caida ? ' (¡caída!)' : '');
  }
  async function animateMove(g, lm) {
    const mine = lm.p === S.me;
    const players = S.room.players;
    const oppName = players[1 - S.me] ? players[1 - S.me].name : 'Rival';
    const text = moveText(lm, mine, oppName);
    if (lm.type === 'throw') {
      render({ inId: lm.card.id, inCls: mine ? 'in-me' : 'in-opp', status: text, lock: true });
      await wait(mine ? 500 : 1100);
      render();
      return;
    }
    // Mesa intermedia: como estaba antes + la carta jugada
    const byId = new Map();
    g.table.forEach(c => byId.set(c.id, c));
    lm.taken.forEach(c => byId.set(c.id, c));
    const mid = lm.before.map(id => byId.get(id)).filter(Boolean);
    if (lm.card) mid.push(lm.card);
    const takeIds = new Set(lm.taken.map(c => c.id));
    if (lm.card) takeIds.add(lm.card.id);
    render({ table: mid, inId: lm.card && lm.card.id, inCls: mine ? 'in-me' : 'in-opp', status: text, lock: true, noModal: true });
    await wait(mine ? 450 : 800);
    render({ table: mid, taking: takeIds, playedId: lm.card && lm.card.id, status: text, lock: true, noModal: true });
    await wait(mine ? 800 : 1300);
    $('table').querySelectorAll('.card').forEach(el => {
      if (takeIds.has(el.dataset.id)) el.classList.add(mine ? 'out-me' : 'out-opp');
    });
    await wait(560);
    render();
  }

  socket.on('queued', () => {
    mode = 'quick';
    $('waitRoom').classList.add('hidden');
    $('waitQuick').classList.remove('hidden');
    show('wait');
  });
  socket.on('roomClosed', d => {
    S = null; mode = 'home'; seenSeq = null; shownMove = null;
    closeAll();
    show('home');
    toast((d && d.reason) || 'La sala se cerró.', 4000);
  });
  socket.on('errorMsg', m => toast(m));
  socket.on('chatHistory', list => { $('chatLog').textContent = ''; (list || []).forEach(m => addMsg(m, false)); });
  socket.on('chat', m => addMsg(m, true));

  // ---------- Pantallas ----------
  function show(id) {
    ['home', 'wait', 'game'].forEach(s => $(s).classList.toggle('hidden', s !== id));
    if (id === 'home') mode = 'home';
  }
  function myName(silent) {
    const n = $('name').value.trim().slice(0, 16);
    if (n) store('c40_name', n);
    if (!n && silent === undefined) { /* nada */ }
    return n;
  }
  function needName() {
    if (myName()) return true;
    toast('Escribe tu nombre primero');
    $('name').focus();
    return false;
  }
  function joinCode(code) {
    pendingCode = '';
    history.replaceState(null, '', location.pathname);
    socket.emit('joinRoom', { code, name: myName() });
  }

  $('btnQuick').onclick = () => {
    if (!needName()) return;
    unlockAudio();
    mode = 'quick';
    socket.emit('quickMatch', { name: myName(), opts });
  };
  $('btnCreate').onclick = () => {
    if (!needName()) return;
    unlockAudio();
    socket.emit('createRoom', { name: myName(), opts });
  };
  $('btnJoin').onclick = () => {
    if (!needName()) return;
    const code = $('code').value.trim().toUpperCase();
    if (code.length !== 4) return toast('El código tiene 4 letras/números');
    unlockAudio();
    joinCode(code);
  };
  $('code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnJoin').click(); });
  const BOOL_OPTS = { iluminar: true, pista: true };
  document.querySelectorAll('.seg').forEach(seg => {
    const key = seg.dataset.opt;
    const cur = BOOL_OPTS[key] ? (opts[key] ? '1' : '0') : String(opts[key]);
    seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === cur));
    seg.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      opts[key] = BOOL_OPTS[key] ? b.dataset.v === '1' : Number(b.dataset.v);
      store('c40_opts', JSON.stringify(opts));
    });
  });
  $('btnCancel').onclick = () => {
    if (mode === 'quick') socket.emit('cancelQuick');
    else socket.emit('leaveRoom');
    mode = 'home';
    show('home');
  };
  $('btnShare').onclick = async () => {
    if (!S) return;
    const url = location.origin + '/?sala=' + S.room.code;
    const text = '¡Juguemos 40! Entra a la sala ' + S.room.code;
    try {
      if (navigator.share) { await navigator.share({ title: '40 · Caída y Limpia', text, url }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text + ': ' + url); toast('Link copiado'); }
    catch (e) { toast(url, 6000); }
  };

  // ---------- Cartas ----------
  function cardEl(c) {
    const el = document.createElement('div');
    el.className = 'card' + (RED[c.s] ? ' red' : '') + (c.v > 7 ? ' face' : '');
    el.dataset.id = c.id;
    const s = SUIT[c.s];
    const corner = cls => { const d = document.createElement('div'); d.className = 'c ' + cls; d.innerHTML = '<span></span><small></small>'; d.firstChild.textContent = c.l; d.lastChild.textContent = s; return d; };
    const pip = document.createElement('div');
    pip.className = 'pip';
    pip.textContent = c.v > 7 ? c.l : (c.v === 1 ? s : s);
    el.append(corner('tl'), pip, corner('br'));
    return el;
  }
  // Reutiliza nodos para que solo se animen las cartas nuevas
  function syncCards(container, cards) {
    const existing = new Map();
    container.querySelectorAll(':scope > .card').forEach(el => existing.set(el.dataset.id, el));
    const keep = new Set(cards.map(c => c.id));
    existing.forEach((el, id) => { if (!keep.has(id)) el.remove(); });
    cards.forEach((c, i) => {
      let el = existing.get(c.id) || cardEl(c);
      if (container.children[i] !== el) container.insertBefore(el, container.children[i] || null);
    });
    return container;
  }

  // ---------- Render del juego ----------
  // ov (opcional): { table, inId, inCls, taking:Set, playedId, status, lock, noModal } para animaciones
  let animLock = false;
  function render(ov) {
    if (!S || !S.game) return;
    ov = ov || {};
    animLock = !!ov.lock;
    const g = S.game, me = S.me, op = 1 - me;
    const players = S.room.players;
    const myTurn = g.phase === 'playing' && g.turn === me && !ov.lock;
    const table = ov.table || g.table;

    // limpiar selecciones inválidas
    if (!myTurn) { selHand = null; selTable.clear(); }
    if (selHand && !g.hand.some(c => c.id === selHand)) selHand = null;
    for (const id of [...selTable]) if (!g.table.some(c => c.id === id)) selTable.delete(id);

    $('myName').textContent = players[me] ? players[me].name + ' (tú)' : 'Tú';
    $('oppName').textContent = players[op] ? players[op].name : 'Rival';
    $('oppDot').classList.toggle('off', !(players[op] && players[op].connected));
    $('myScore').textContent = g.scores[me];
    $('oppScore').textContent = g.scores[op];
    $('myPile').textContent = g.piles[me];
    $('oppPile').textContent = g.piles[op];
    $('myBar').style.width = Math.min(100, g.scores[me] / g.opts.target * 100) + '%';
    $('oppBar').style.width = Math.min(100, g.scores[op] / g.opts.target * 100) + '%';
    $('deckCount').textContent = g.deckCount;
    $('handInfo').textContent = 'Mano ' + g.handNo + ' · ' + g.dealNo + '/4 · reparte ' + (g.dealer === me ? 'tú' : 'rival');
    document.querySelector('.side.me').classList.toggle('turn', g.phase === 'playing' && g.turn === me);
    document.querySelector('.side.opp').classList.toggle('turn', g.phase === 'playing' && g.turn === op);

    // mano rival
    const oh = $('oppHand');
    if (oh.children.length !== g.oppCount) {
      oh.textContent = '';
      for (let i = 0; i < g.oppCount; i++) { const b = document.createElement('div'); b.className = 'back'; oh.appendChild(b); }
    }

    // iluminación de jugadas posibles
    let canIds = new Set(), caidaId = null;
    if (g.opts.iluminar && myTurn && selHand) {
      const card = g.hand.find(c => c.id === selHand);
      const lp = g.lastPlayed && g.lastPlayed.p !== me ? g.lastPlayed.id : null;
      for (const o of Cuarenta.captureOptions(card, g.table, lp)) {
        o.ids.forEach(id => canIds.add(id));
        if (o.caida) caidaId = o.ids[0];
      }
    }

    // mesa
    const stealIds = g.steal && g.steal.by === me ? new Set(g.steal.ids) : new Set();
    fitTable(table.length);
    syncCards($('table'), table);
    $('table').querySelectorAll('.card').forEach(el => {
      const id = el.dataset.id;
      el.classList.remove('out-me', 'out-opp');
      el.classList.toggle('sel', !ov.lock && selTable.has(id));
      el.classList.toggle('last', !ov.lock && !!(g.lastPlayed && g.lastPlayed.id === id));
      el.classList.toggle('stealable', stealIds.has(id) && myTurn);
      el.classList.toggle('can', canIds.has(id) && id !== caidaId && !selTable.has(id));
      el.classList.toggle('can-caida', id === caidaId && !selTable.has(id));
      el.classList.toggle('taking', !!(ov.taking && ov.taking.has(id)));
      el.classList.toggle('played', id === ov.playedId);
      if (ov.inId === id) { el.classList.remove('in-me', 'in-opp'); void el.offsetWidth; el.classList.add(ov.inCls); }
    });
    $('tableEmpty').classList.toggle('hidden', table.length > 0);

    // mano propia (ordenada por valor)
    const hand = g.hand.slice().sort((a, b) => a.v - b.v || a.s.localeCompare(b.s));
    syncCards($('hand'), hand);
    $('hand').querySelectorAll('.card').forEach(el => el.classList.toggle('sel', el.dataset.id === selHand));
    $('hand').classList.toggle('locked', !myTurn);

    // robo de escalera
    $('stealBar').classList.toggle('hidden', !(myTurn && stealIds.size));
    if (stealIds.size) $('btnSteal').textContent = 'Robar ' + stealIds.size;

    // estado y botón
    const st = $('status');
    const oppOff = players[op] && !players[op].connected;
    st.classList.toggle('mine', myTurn);
    st.classList.toggle('move', !!ov.status);
    if (ov.status) st.textContent = ov.status;
    else if (g.phase !== 'playing') st.textContent = '';
    else if (oppOff && !myTurn) st.textContent = 'El rival se desconectó… esperando que vuelva';
    else if (!myTurn) st.textContent = 'Turno de ' + (players[op] ? players[op].name : 'rival');
    else if (!selHand) st.textContent = 'Tu turno: elige una carta';
    else if (g.opts.iluminar && !canIds.size && !selTable.size) st.textContent = 'Con esta carta no te llevas nada: tírala o elige otra';
    else if (!selTable.size) st.textContent = 'Toca en la mesa lo que te llevas, o tírala';
    else st.textContent = 'Revisa tu selección y presiona Llevar';
    const btn = $('btnPlay');
    btn.disabled = !(myTurn && selHand);
    btn.textContent = !myTurn ? 'Espera tu turno' : !selHand ? 'Elige una carta' : selTable.size ? 'Llevar (' + (selTable.size + 1) + ')' : 'Tirar';
    $('btnHelp').classList.toggle('hidden', !g.opts.pista);
    $('btnHelp').disabled = !(myTurn && selHand);

    processEvents(g);
    if (!ov.noModal) renderModal(g);
    $('menuRoom').textContent = 'Sala ' + S.room.code + ' · Caída y limpia ' + g.opts.caidaLimpia + ' · Ronda ' + g.opts.ronda +
      ' · ' + (g.opts.iluminar ? 'con ayuda' : 'sin ayuda') + ' · pista ' + (g.opts.pista ? 'sí' : 'no');
  }

  // Tamaño de las cartas de la mesa según el espacio disponible
  function fitTable(n) {
    const wrap = $('tableWrap');
    const W = wrap.clientWidth - 24, H = wrap.clientHeight - 28;
    if (W <= 0 || H <= 0) return;
    const gap = 8;
    let best = 40;
    for (let w = 108; w >= 40; w -= 2) {
      const cols = Math.max(1, Math.floor((W + gap) / (w + gap)));
      const rows = Math.ceil(Math.max(n, 1) / cols);
      if (rows * (w * 1.42 + gap) - gap <= H) { best = w; break; }
    }
    $('table').style.setProperty('--tw', best + 'px');
  }
  window.addEventListener('resize', () => { if (S && S.game && !busy) render(); });

  // Interacción
  $('hand').addEventListener('click', e => {
    const el = e.target.closest('.card');
    if (!el || !S || !S.game || animLock) return;
    const g = S.game;
    if (!(g.phase === 'playing' && g.turn === S.me)) { toast('Espera tu turno'); return; }
    const id = el.dataset.id;
    if (selHand === id) { selHand = null; selTable.clear(); }
    else selHand = id;
    click();
    render();
  });
  $('table').addEventListener('click', e => {
    const el = e.target.closest('.card');
    if (!el || !S || !S.game || animLock) return;
    const g = S.game;
    if (!(g.phase === 'playing' && g.turn === S.me)) return;
    if (!selHand) { toast('Primero elige una carta de tu mano'); return; }
    const id = el.dataset.id;
    if (selTable.has(id)) selTable.delete(id); else selTable.add(id);
    click();
    render();
  });
  $('btnPlay').onclick = () => {
    if (!S || !S.game || !selHand || animLock) return;
    const g = S.game;
    const card = g.hand.find(c => c.id === selHand);
    const sel = g.table.filter(c => selTable.has(c.id));
    if (sel.length) {
      const ev = Cuarenta.evaluateCapture(card, sel);
      if (!ev.ok) { toast(ev.error, 3200); buzz(); return; }
    }
    socket.emit('action', { type: 'play', cardId: selHand, tableIds: [...selTable] });
    selHand = null; selTable.clear();
  };
  $('btnHelp').onclick = () => {
    if (!S || !S.game || !selHand || animLock || !S.game.opts.pista) return;
    const g = S.game;
    const card = g.hand.find(c => c.id === selHand);
    const options = Cuarenta.captureOptions(card, g.table, g.lastPlayed && g.lastPlayed.p !== S.me ? g.lastPlayed.id : null);
    selTable.clear();
    if (!options.length) { toast('Con esa carta no levantas nada: solo puedes tirarla'); render(); return; }
    options[0].ids.forEach(id => selTable.add(id));
    toast(options[0].caida ? '¡Tienes caída!' : options.length > 1 ? 'Mejor opción (hay ' + options.length + ')' : 'Puedes llevarte esto');
    render();
  };
  $('btnSteal').onclick = () => socket.emit('action', { type: 'steal' });

  // ---------- Eventos (caída, limpia, ronda…) ----------
  function processEvents(g) {
    const evs = g.events || [];
    const maxSeq = evs.length ? evs[evs.length - 1].seq : 0;
    if (seenSeq === null) { seenSeq = maxSeq; return; } // al entrar/reconectar no repetir avisos viejos
    if (maxSeq < seenSeq) seenSeq = 0; // nueva partida (revancha)
    for (const ev of evs) {
      if (ev.seq <= seenSeq) continue;
      const mine = ev.p === S.me;
      if (ev.type === 'punto' || ev.type === 'cuatro') {
        let text = ev.text;
        flash(text, ev.pts ? (mine ? '+' : 'Rival +') + ev.pts : '', !mine);
        sound(mine ? 'win' : 'lose');
        if (!mine) vibrate([80, 60, 80]);
      } else if (ev.type === 'ronda') {
        const txt = mine && g.myRondas.length ? '¡Ronda de ' + g.myRondas[g.myRondas.length - 1] + '!' : (mine ? ev.text : 'El rival tiene ronda');
        flash(txt, ev.pts ? (mine ? '+' : 'Rival +') + ev.pts : '', !mine);
        sound(mine ? 'win' : 'lose');
      } else if (ev.type === 'olvido' && mine) {
        toast('El rival olvidó la escalera: ¡puedes robarla!', 3000);
      } else if (ev.type === 'robo' && !mine) {
        toast('El rival te robó la escalera olvidada', 3000);
      } else if (ev.type === 'tira' || ev.type === 'levanta') {
        sound('card');
      }
    }
    if (g.phase === 'playing' && g.turn === S.me && maxSeq > seenSeq) vibrate(30);
    seenSeq = maxSeq;
  }

  // ---------- Modal fin de mano / partida ----------
  function renderModal(g) {
    const m = $('modal');
    if (g.phase === 'playing') { m.classList.add('hidden'); return; }
    const me = S.me, op = 1 - me, players = S.room.players;
    const body = $('modalBody');
    body.textContent = '';
    if (g.summary) {
      const t = document.createElement('table');
      t.innerHTML = '<tr><th></th><th>Cartones</th><th>Puntos</th><th>Total</th></tr>';
      [me, op].forEach(p => {
        const tr = document.createElement('tr');
        const cells = [p === me ? 'Tú' : (players[p] ? players[p].name : 'Rival'), g.summary.counts[p], g.summary.pts[p] ? '+' + g.summary.pts[p] : '—', g.scores[p]];
        cells.forEach((v, i) => { const td = document.createElement('td'); td.textContent = v; if (i === 2 && g.summary.pts[p]) td.className = 'plus'; tr.appendChild(td); });
        t.appendChild(tr);
      });
      body.appendChild(t);
      (g.summary.blocked38 || []).forEach((b, p) => {
        if (!b) return;
        const n = document.createElement('p'); n.className = 'sub';
        n.textContent = (p === me ? 'Tú estás' : (players[p] ? players[p].name : 'El rival') + ' está') + ' en 38 que no juega: los cartones no cuentan, solo una caída.';
        body.appendChild(n);
      });
      if (g.summary.tableLeft) {
        const p = document.createElement('p'); p.className = 'sub';
        p.textContent = 'Quedaron ' + g.summary.tableLeft + ' cartas en la mesa (no cuentan).';
        body.appendChild(p);
      }
    }
    const b1 = $('modalBtn'), b2 = $('modalBtn2');
    if (g.phase === 'handEnd') {
      $('modalTitle').textContent = 'Fin de la mano ' + g.handNo;
      b1.textContent = g.ready[me] ? 'Esperando al rival…' : 'Siguiente mano';
      b1.disabled = g.ready[me];
      b1.onclick = () => socket.emit('action', { type: 'nextHand' });
      b2.classList.add('hidden');
    } else {
      const won = g.winner === me;
      $('modalTitle').textContent = won ? '¡Ganaste!' : 'Ganó ' + (players[op] ? players[op].name : 'el rival');
      const tro = document.createElement('div'); tro.className = 'trophy'; tro.textContent = won ? '🏆' : '🃏';
      body.prepend(tro);
      const p = document.createElement('p'); p.className = 'sub';
      p.textContent = g.winReason + ' · ' + g.scores[me] + ' a ' + g.scores[op];
      body.appendChild(p);
      const wait = S.room.rematch[me];
      b1.textContent = wait ? 'Esperando al rival…' : (S.room.rematch[op] ? 'Aceptar revancha' : 'Revancha');
      b1.disabled = wait;
      b1.onclick = () => socket.emit('action', { type: 'rematch' });
      b2.textContent = 'Salir';
      b2.classList.remove('hidden');
      b2.onclick = () => { socket.emit('leaveRoom'); S = null; seenSeq = null; m.classList.add('hidden'); show('home'); };
    }
    m.classList.remove('hidden');
  }

  // ---------- Chat ----------
  function addMsg(m, live) {
    const d = document.createElement('div');
    if (m.from === -1) { d.className = 'msg sys'; d.textContent = m.text; }
    else {
      const mine = S && m.from === S.me;
      d.className = 'msg' + (mine ? ' mine' : '');
      if (!mine) { const b = document.createElement('b'); b.textContent = m.name; d.appendChild(b); }
      d.appendChild(document.createTextNode(m.text));
      if (live && !mine) {
        if ($('chatPanel').classList.contains('hidden')) { $('chatBadge').classList.remove('hidden'); toast(m.name + ': ' + m.text, 2600); }
        sound('msg');
      }
    }
    $('chatLog').appendChild(d);
    $('chatLog').scrollTop = 1e6;
  }
  function sendChat(text) { if (text.trim()) socket.emit('chat', { text }); }
  $('btnChat').onclick = () => { openSheet('chatPanel'); $('chatBadge').classList.add('hidden'); $('chatLog').scrollTop = 1e6; };
  $('chatForm').onsubmit = e => { e.preventDefault(); sendChat($('chatInput').value); $('chatInput').value = ''; };
  document.querySelector('.quick').addEventListener('click', e => { const b = e.target.closest('button'); if (b) sendChat(b.textContent); });

  // ---------- Menú / hojas ----------
  function openSheet(id) { closeAll(); $(id).classList.remove('hidden'); }
  function closeAll() { ['chatPanel', 'menuPanel', 'rulesPanel'].forEach(id => $(id).classList.add('hidden')); }
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => $(b.dataset.close).classList.add('hidden'));
  $('btnMenu').onclick = () => openSheet('menuPanel');
  $('btnRules').onclick = $('btnRules2').onclick = () => openSheet('rulesPanel');
  $('btnSound').textContent = 'Sonido: ' + (soundOn ? 'sí' : 'no');
  $('btnSound').onclick = () => { soundOn = !soundOn; store('c40_sound', soundOn ? '1' : '0'); $('btnSound').textContent = 'Sonido: ' + (soundOn ? 'sí' : 'no'); };
  $('btnLeave').onclick = () => {
    if (!confirm('¿Seguro que quieres abandonar? La partida se termina para los dos.')) return;
    socket.emit('leaveRoom'); S = null; seenSeq = null; closeAll(); $('modal').classList.add('hidden'); show('home');
  };

  // ---------- Avisos, sonido, vibración ----------
  let toastT;
  function toast(text, ms) {
    const t = $('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.add('hidden'), ms || 2200);
  }
  let flashT;
  function flash(text, pts, opp) {
    const f = $('flash');
    $('flashText').textContent = text;
    $('flashPts').textContent = pts || '';
    f.classList.toggle('opp', !!opp);
    f.classList.remove('hidden');
    const inner = f.firstElementChild;
    inner.style.animation = 'none'; void inner.offsetWidth; inner.style.animation = '';
    clearTimeout(flashT);
    flashT = setTimeout(() => f.classList.add('hidden'), 1800);
  }
  function vibrate(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* */ } }
  function buzz() { vibrate(120); sound('lose'); }
  let actx = null;
  function unlockAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) { /* */ } }
  function tone(freq, dur, when, type, vol) {
    const t0 = actx.currentTime + (when || 0);
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.12, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + dur);
  }
  function sound(kind) {
    if (!soundOn || !actx) return;
    try {
      if (kind === 'card') tone(220, 0.07, 0, 'triangle', 0.08);
      else if (kind === 'click') tone(660, 0.03, 0, 'square', 0.03);
      else if (kind === 'win') { tone(523, .12); tone(659, .12, .1); tone(784, .22, .2); }
      else if (kind === 'lose') { tone(330, .15, 0, 'sawtooth', .06); tone(247, .25, .12, 'sawtooth', .06); }
      else if (kind === 'msg') tone(880, .08, 0, 'sine', .06);
    } catch (e) { /* */ }
  }
  function click() { unlockAudio(); sound('click'); }
  document.addEventListener('pointerdown', unlockAudio, { once: true });

  let wakeLock = null;
  async function requestWakeLock() {
    try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) { /* */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (mode === 'game') requestWakeLock();
      if (!socket.connected) socket.connect();
    }
  });
})();
