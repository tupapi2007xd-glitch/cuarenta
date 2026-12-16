/*
 * Servidor del 40 en línea: salas con código, emparejamiento rápido,
 * reconexión, chat y revancha. Las reglas se validan aquí (no se puede hacer trampa
 * desde el teléfono).
 */
const path = require('path');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Game } = require('./public/engine.js');

const PORT = process.env.PORT || 3000;
const RECONNECT_GRACE_MS = 5 * 60 * 1000; // 5 min para volver si se cae la conexión
const IDLE_ROOM_MS = 3 * 60 * 60 * 1000; // salas sin actividad se borran a las 3 h

const app = express();
// Sin caché para html/js/css: el teléfono siempre pide la última versión (revalida con ETag)
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, file) {
    if (/\.(html|js|css|json)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=86400');
  }
}));
// Versión del cliente: si cambia el código, los teléfonos abiertos se recargan solos
const fs = require('fs');
const APP_VERSION = crypto.createHash('sha1')
  .update(['index.html', 'app.js', 'engine.js', 'styles.css'].map(f => fs.readFileSync(path.join(__dirname, 'public', f))).join(''))
  .digest('hex').slice(0, 10);
app.get('/health', (req, res) => res.json({ ok: true, rooms: rooms.size, queue: queue.length }));

const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 15000 });

const rooms = new Map(); // code -> room
const tokenRoom = new Map(); // token -> code
let queue = []; // [{ token, name, socketId }]

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() {
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  } while (rooms.has(code));
  return code;
}

function cleanName(n) {
  const s = String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
  return s || 'Jugador';
}
function cleanToken(t) {
  const s = String(t || '');
  return /^[a-zA-Z0-9_-]{8,64}$/.test(s) ? s : null;
}
function cleanOpts(o) {
  o = o || {};
  return {
    caidaLimpia: o.caidaLimpia === 2 ? 2 : 4,
    ronda: o.ronda === 2 ? 2 : 4,
    caidaRonda: 10,
    target: 40,
    iluminar: o.iluminar !== false,
    pista: o.pista === true
  };
}

function createRoom(opts, quick) {
  const room = {
    code: newCode(),
    opts: cleanOpts(opts),
    quick: !!quick,
    players: [],
    game: null,
    chat: [],
    rematch: [false, false],
    lastDealer: null,
    touched: Date.now(),
    timers: [null, null],
    closed: false
  };
  rooms.set(room.code, room);
  return room;
}

function seatOf(room, token) {
  return room.players.findIndex(p => p.token === token);
}

function addPlayer(room, token, name, socket) {
  leaveQueue(token);
  const prev = tokenRoom.get(token);
  if (prev && prev !== room.code) leaveRoom(token, 'salió de la sala');
  room.players.push({ token, name, socketId: socket.id, connected: true });
  tokenRoom.set(token, room.code);
  socket.join(room.code);
  if (room.players.length === 2) startGame(room);
}

function startGame(room) {
  const dealer = room.lastDealer === null ? null : 1 - room.lastDealer;
  room.game = new Game(room.opts, dealer);
  room.gameNo = (room.gameNo || 0) + 1;
  room.lastDealer = room.game.dealer;
  room.rematch = [false, false];
  systemChat(room, '¡Comienza la partida! Reparte ' + room.players[room.game.dealer].name + '.');
}

function systemChat(room, text) {
  room.chat.push({ from: -1, name: '', text, t: Date.now() });
  if (room.chat.length > 60) room.chat.shift();
  io.to(room.code).emit('chat', room.chat.slice(-1)[0]);
}

function stateFor(room, i) {
  return {
    room: {
      code: room.code,
      quick: room.quick,
      opts: room.opts,
      players: room.players.map(p => ({ name: p.name, connected: p.connected })),
      rematch: room.rematch.slice(),
      gameNo: room.gameNo || 0,
      closed: room.closed
    },
    me: i,
    game: room.game ? room.game.view(i) : null
  };
}

function broadcast(room) {
  room.touched = Date.now();
  room.players.forEach((p, i) => {
    if (p.socketId) io.to(p.socketId).emit('state', stateFor(room, i));
  });
}

function closeRoom(room, reason) {
  room.closed = true;
  for (const p of room.players) {
    if (p.socketId) io.to(p.socketId).emit('roomClosed', { reason });
    tokenRoom.delete(p.token);
  }
  room.timers.forEach(t => t && clearTimeout(t));
  rooms.delete(room.code);
  io.in(room.code).socketsLeave(room.code);
}

function leaveRoom(token, why) {
  const code = tokenRoom.get(token);
  if (!code) return;
  tokenRoom.delete(token);
  const room = rooms.get(code);
  if (!room) return;
  const i = seatOf(room, token);
  if (i < 0) return;
  const name = room.players[i].name;
  const sid = room.players[i].socketId;
  if (sid) io.sockets.sockets.get(sid)?.leave(code);
  if (room.game || room.players.length === 2) {
    room.players.splice(i, 1);
    closeRoom(room, name + ' ' + (why || 'abandonó la partida') + '.');
  } else {
    room.players.splice(i, 1);
    if (room.players.length === 0) closeRoom(room, 'Sala vacía');
  }
}

function leaveQueue(token) {
  queue = queue.filter(q => q.token !== token);
}

io.on('connection', socket => {
  socket.emit('version', APP_VERSION);
  let token = null;
  let lastMsg = 0;

  const room = () => {
    const code = token && tokenRoom.get(token);
    return code ? rooms.get(code) : null;
  };
  const fail = (msg) => socket.emit('errorMsg', msg);

  socket.on('hello', data => {
    token = cleanToken(data && data.token);
    if (!token) return fail('Identificador inválido. Recarga la página.');
    socket.data.name = cleanName(data.name);
    const r = room();
    if (r) {
      const i = seatOf(r, token);
      if (i >= 0) {
        r.players[i].socketId = socket.id;
        r.players[i].connected = true;
        if (data.name) r.players[i].name = cleanName(data.name);
        if (r.timers[i]) { clearTimeout(r.timers[i]); r.timers[i] = null; }
        socket.join(r.code);
        socket.emit('chatHistory', r.chat);
        broadcast(r);
        return;
      }
    }
    socket.emit('state', null);
  });

  socket.on('createRoom', data => {
    if (!token) return fail('Conectando… intenta de nuevo.');
    const r = createRoom(data && data.opts, false);
    addPlayer(r, token, cleanName(data && data.name), socket);
    socket.emit('chatHistory', r.chat);
    broadcast(r);
  });

  socket.on('joinRoom', data => {
    if (!token) return fail('Conectando… intenta de nuevo.');
    const code = String((data && data.code) || '').toUpperCase().trim();
    const r = rooms.get(code);
    if (!r) return fail('No existe una sala con el código ' + code + '.');
    if (seatOf(r, token) >= 0) { broadcast(r); return; }
    if (r.players.length >= 2) return fail('La sala ' + code + ' ya está llena.');
    addPlayer(r, token, cleanName(data && data.name), socket);
    socket.emit('chatHistory', r.chat);
    broadcast(r);
  });

  socket.on('quickMatch', data => {
    if (!token) return fail('Conectando… intenta de nuevo.');
    if (room()) leaveRoom(token, 'salió de la sala');
    leaveQueue(token);
    const name = cleanName(data && data.name);
    queue = queue.filter(q => io.sockets.sockets.get(q.socketId));
    const other = queue.shift();
    if (other) {
      const r = createRoom(other.opts, true); // usa las opciones de quien estaba esperando
      const otherSocket = io.sockets.sockets.get(other.socketId);
      addPlayer(r, other.token, other.name, otherSocket);
      addPlayer(r, token, name, socket);
      io.to(r.code).emit('chatHistory', r.chat);
      broadcast(r);
    } else {
      queue.push({ token, name, socketId: socket.id, opts: cleanOpts(data && data.opts) });
      socket.emit('queued', { position: queue.length });
    }
  });

  socket.on('cancelQuick', () => { if (token) leaveQueue(token); socket.emit('state', null); });

  socket.on('leaveRoom', () => {
    if (!token) return;
    leaveQueue(token);
    leaveRoom(token, 'abandonó la partida');
    socket.emit('state', null);
  });

  socket.on('action', data => {
    const r = room();
    if (!r || !r.game) return fail('No estás en una partida.');
    const i = seatOf(r, token);
    const g = r.game;
    let res;
    switch (data && data.type) {
      case 'play':
        res = g.play(i, String(data.cardId || ''), Array.isArray(data.tableIds) ? data.tableIds.slice(0, 40).map(String) : []);
        break;
      case 'steal':
        res = g.takeSteal(i);
        break;
      case 'nextHand':
        res = g.nextHand(i);
        break;
      case 'rematch':
        if (g.phase !== 'over') return fail('La partida no ha terminado.');
        r.rematch[i] = true;
        if (r.rematch[0] && r.rematch[1]) startGame(r);
        res = { ok: true };
        break;
      default:
        res = { ok: false, error: 'Acción desconocida.' };
    }
    if (!res.ok) fail(res.error);
    broadcast(r);
  });

  socket.on('chat', data => {
    const r = room();
    if (!r) return;
    const now = Date.now();
    if (now - lastMsg < 700) return;
    lastMsg = now;
    const text = String((data && data.text) || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 160);
    if (!text) return;
    const i = seatOf(r, token);
    const msg = { from: i, name: r.players[i].name, text, t: now };
    r.chat.push(msg);
    if (r.chat.length > 60) r.chat.shift();
    io.to(r.code).emit('chat', msg);
  });

  socket.on('disconnect', () => {
    if (!token) return;
    queue = queue.filter(q => q.socketId !== socket.id);
    const r = room();
    if (!r) return;
    const i = seatOf(r, token);
    if (i < 0 || r.players[i].socketId !== socket.id) return;
    r.players[i].connected = false;
    r.players[i].socketId = null;
    broadcast(r);
    if (r.timers[i]) clearTimeout(r.timers[i]);
    r.timers[i] = setTimeout(() => {
      if (rooms.get(r.code) === r && !r.players[i]?.connected) {
        const name = r.players[i]?.name || 'El rival';
        if (r.players.length < 2) closeRoom(r, 'Sala cerrada por inactividad.');
        else closeRoom(r, name + ' se desconectó y no volvió.');
      }
    }, RECONNECT_GRACE_MS);
  });
});

setInterval(() => {
  const now = Date.now();
  for (const r of rooms.values()) if (now - r.touched > IDLE_ROOM_MS) closeRoom(r, 'Sala cerrada por inactividad.');
}, 10 * 60 * 1000).unref();

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  40 · Caída y Limpia listo en el puerto ' + PORT);
  console.log('  En esta PC:         http://localhost:' + PORT);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const n of nets[name] || []) {
      if (n.family === 'IPv4' && !n.internal) {
        console.log('  Desde los celulares (misma Wi-Fi): http://' + n.address + ':' + PORT);
      }
    }
  }
  console.log('');
});

module.exports = { server, io, rooms };
