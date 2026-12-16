// Prueba de red: dos "teléfonos" juegan partidas completas contra el servidor real.
process.env.PORT = 3999;
const assert = require('assert');
const { io: Client } = require('socket.io-client');
const { server, rooms } = require('../server.js');
const { captureOptions } = require('../public/engine.js');

const URL = 'http://localhost:3999';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function player(name, token) {
  const s = Client(URL, { forceNew: true, transports: ['websocket'] });
  const p = { s, name, token, state: null, errors: [], closed: null };
  s.on('connect', () => s.emit('hello', { token, name }));
  s.on('state', st => { p.state = st; });
  s.on('errorMsg', m => p.errors.push(m));
  s.on('roomClosed', d => { p.closed = d; });
  return p;
}
async function until(fn, ms = 4000) {
  const t = Date.now();
  while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await sleep(10); }
}

async function playGame(a, b) {
  const ps = [a, b];
  let steps = 0;
  while (true) {
    await until(() => a.state && b.state && a.state.game && b.state.game);
    const g = a.state.game;
    if (g.phase === 'over') return g;
    if (g.phase === 'handEnd') {
      const hn = g.handNo;
      a.s.emit('action', { type: 'nextHand' });
      b.s.emit('action', { type: 'nextHand' });
      await until(() => a.state.game.handNo !== hn || a.state.game.phase === 'over');
      continue;
    }
    const turnSeat = g.turn;
    const pl = ps.find(p => p.state.me === turnSeat);
    const v = pl.state.game;
    const seq = v.events.length ? v.events[v.events.length - 1].seq : 0;
    if (v.steal && v.steal.by === pl.state.me) {
      pl.s.emit('action', { type: 'steal' });
      await until(() => !pl.state.game.steal || pl.state.game.steal.by !== pl.state.me);
    }
    const vv = pl.state.game;
    const card = vv.hand[Math.floor(Math.random() * vv.hand.length)];
    const opts = captureOptions(card, vv.table, vv.lastPlayed && vv.lastPlayed.id);
    pl.s.emit('action', { type: 'play', cardId: card.id, tableIds: opts.length ? opts[0].ids : [] });
    await until(() => { const e = pl.state.game.events; return e.length && e[e.length - 1].seq > seq; });
    await sleep(2);
    if (++steps > 3000) throw new Error('demasiados pasos');
  }
}

(async () => {
  await new Promise(r => server.listening ? r() : server.once('listening', r));

  // 1) Sala con código
  const a = player('Alex', 'tokenAAAAAAAA1');
  const b = player('Amigo', 'tokenBBBBBBBB1');
  await until(() => a.s.connected && b.s.connected);
  a.s.emit('createRoom', { name: 'Alex', opts: { caidaLimpia: 4, ronda: 4 } });
  await until(() => a.state && a.state.room);
  const code = a.state.room.code;
  assert.strictEqual(a.state.game, null);
  b.s.emit('joinRoom', { code: code.toLowerCase(), name: 'Amigo' });
  await until(() => a.state.game && b.state.game);
  assert.notStrictEqual(a.state.me, b.state.me);
  // la mano del rival no se filtra
  assert.ok(!JSON.stringify(a.state).includes(JSON.stringify(b.state.game.hand)));
  console.log('ok - sala creada y unida:', code);

  // jugada fuera de turno es rechazada
  const notTurn = [a, b].find(p => p.state.game.turn !== p.state.me);
  notTurn.s.emit('action', { type: 'play', cardId: notTurn.state.game.hand[0].id, tableIds: [] });
  await until(() => notTurn.errors.length > 0);
  console.log('ok - jugada fuera de turno rechazada:', notTurn.errors[0]);

  // tercer jugador no entra
  const c = player('Intruso', 'tokenCCCCCCCC1');
  await until(() => c.s.connected);
  c.s.emit('joinRoom', { code, name: 'X' });
  await until(() => c.errors.length > 0);
  console.log('ok - sala llena:', c.errors[0]);

  // 2) Reconexión a mitad de partida
  const before = JSON.stringify(b.state.game.hand);
  b.s.disconnect();
  await until(() => a.state.room.players.some(p => !p.connected));
  const b2 = player('Amigo', 'tokenBBBBBBBB1');
  await until(() => b2.state && b2.state.game);
  assert.strictEqual(JSON.stringify(b2.state.game.hand), before);
  await until(() => a.state.room.players.every(p => p.connected));
  console.log('ok - reconexión conserva la mano');

  // 3) Partida completa + revancha
  let g = await playGame(a, b2);
  console.log('ok - partida completa, ganador asiento', g.winner, 'marcador', g.scores.join('-'), '-', g.winReason);
  a.s.emit('action', { type: 'rematch' });
  b2.s.emit('action', { type: 'rematch' });
  await until(() => a.state.game.phase === 'playing' && a.state.game.scores[0] + a.state.game.scores[1] < 10);
  g = await playGame(a, b2);
  console.log('ok - revancha completa', g.scores.join('-'));

  // chat
  let got = null;
  a.s.once('chat', m => { got = m; });
  b2.s.emit('chat', { text: '¡Dos, señor juez! <b>x</b>' });
  await until(() => got);
  console.log('ok - chat:', got.text);

  // abandono
  a.s.emit('leaveRoom');
  await until(() => b2.closed);
  console.log('ok - abandono notificado:', b2.closed.reason);

  // 4) Emparejamiento rápido
  const q1 = player('Q1', 'tokenQQQQQQQQ1');
  const q2 = player('Q2', 'tokenQQQQQQQQ2');
  await until(() => q1.s.connected && q2.s.connected);
  let queued = false;
  q1.s.once('queued', () => { queued = true; });
  q1.s.emit('quickMatch', { name: 'Q1' });
  await until(() => queued);
  q2.s.emit('quickMatch', { name: 'Q2' });
  await until(() => q1.state && q1.state.game && q2.state && q2.state.game);
  assert.strictEqual(q1.state.room.code, q2.state.room.code);
  g = await playGame(q1, q2);
  console.log('ok - emparejamiento rápido y partida completa', g.scores.join('-'));

  // 5) Muchas partidas seguidas para estabilidad
  for (let i = 0; i < 15; i++) {
    q1.s.emit('action', { type: 'rematch' });
    q2.s.emit('action', { type: 'rematch' });
    await until(() => q1.state.game.phase === 'playing' && q1.state.game.handNo === 1 && q1.state.room.rematch.every(x => !x));
    await playGame(q1, q2);
  }
  console.log('ok - 15 revanchas seguidas sin errores. Salas activas:', rooms.size);
  const allErr = [a, b, b2, q1, q2].flatMap(p => p.errors);
  console.log('errores de servidor durante partidas:', allErr.filter(e => !e.includes('No es tu turno')).length);

  [a, b2, c, q1, q2].forEach(p => p.s.disconnect());
  server.close();
  process.exit(0);
})().catch(e => { console.error('FALLÓ:', e); process.exit(1); });
