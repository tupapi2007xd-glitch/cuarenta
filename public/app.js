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
  const opts = { caidaLimpia: 4, ronda: 4 };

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
    if (mode === 'quick' && everConnected) socket.emit('quickMatch', { name: myName() });
    everConnected = true;
  });
  socket.on('disconnect', () => showConn('Sin conexión. Reconectando…'));
  socket.io.on('reconnect_attempt', () => showConn('Sin conexión. Reconectando…'));

  socket.on('state', st => {
    if (!st) {
      if (mode === 'quick') return;
      S = null;
      show('home');
      if (pendingCode && myName(true)) { joinCode(pendingCode); }
      return;
    }
    S = st;
    if (!st.game) {
      mode = 'room';
      $('roomCode').textContent = st.room.code;
      $('waitQuick').classList.add('hidden');
      $('waitRoom').classList.remove('hidden');
      show('wait');
    } else {
      if (mode !== 'game') { requestWakeLock(); }
      mode = 'game';
      show('game');
      render();
    }
  });
  socket.on('queued', () => {
    mode = 'quick';
    $('waitRoom').classList.add('hidden');
    $('waitQuick').classList.remove('hidden');
    show('wait');
  });
  socket.on('roomClosed', d => {
    S = null; mode = 'home'; seenSeq = null;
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
    socket.emit('quickMatch', { name: myName() });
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
  document.querySelectorAll('.seg').forEach(seg => {
    seg.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      opts[seg.dataset.opt] = Number(b.dataset.v);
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
  function render() {
    if (!S || !S.game) return;
    const g = S.game, me = S.me, op = 1 - me;
    const players = S.room.players;
    const myTurn = g.phase === 'playing' && g.turn === me;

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
    document.querySelector('.side.me').classList.toggle('turn', myTurn);
    document.querySelector('.side.opp').classList.toggle('turn', g.phase === 'playing' && g.turn === op);

    // mano rival
    const oh = $('oppHand');
    if (oh.children.length !== g.oppCount) {
      oh.textContent = '';
      for (let i = 0; i < g.oppCount; i++) { const b = document.createElement('div'); b.className = 'back'; oh.appendChild(b); }
    }

    // mesa
    const stealIds = g.steal && g.steal.by === me ? new Set(g.steal.ids) : new Set();
    syncCards($('table'), g.table);
    $('table').querySelectorAll('.card').forEach(el => {
      const id = el.dataset.id;
      el.classList.toggle('sel', selTable.has(id));
      el.classList.toggle('last', !!(g.lastPlayed && g.lastPlayed.id === id));
      el.classList.toggle('stealable', stealIds.has(id) && myTurn);
    });
    $('tableEmpty').classList.toggle('hidden', g.table.length > 0);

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
    if (g.phase !== 'playing') st.textContent = '';
    else if (oppOff && !myTurn) st.textContent = 'El rival se desconectó… esperando que vuelva';
    else if (!myTurn) st.textContent = 'Turno de ' + (players[op] ? players[op].name : 'rival');
    else if (!selHand) st.textContent = 'Tu turno: elige una carta';
    else if (!selTable.size) st.textContent = 'Toca en la mesa lo que te llevas, o tírala';
    else st.textContent = 'Revisa tu selección y presiona Llevar';
    const btn = $('btnPlay');
    btn.disabled = !(myTurn && selHand);
    btn.textContent = !myTurn ? 'Espera tu turno' : !selHand ? 'Elige una carta' : selTable.size ? 'Llevar (' + (selTable.size + 1) + ')' : 'Tirar';
    $('btnHelp').disabled = !(myTurn && selHand);

    processEvents(g);
    renderModal(g);
    $('menuRoom').textContent = 'Sala ' + S.room.code + ' · Caída y limpia ' + g.opts.caidaLimpia + ' · Ronda ' + g.opts.ronda;
  }

  // Interacción
  $('hand').addEventListener('click', e => {
    const el = e.target.closest('.card');
    if (!el || !S || !S.game) return;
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
    if (!el || !S || !S.game) return;
    const g = S.game;
    if (!(g.phase === 'playing' && g.turn === S.me)) return;
    if (!selHand) { toast('Primero elige una carta de tu mano'); return; }
    const id = el.dataset.id;
    if (selTable.has(id)) selTable.delete(id); else selTable.add(id);
    click();
    render();
  });
  $('btnPlay').onclick = () => {
    if (!S || !S.game || !selHand) return;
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
    if (!S || !S.game || !selHand) return;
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
