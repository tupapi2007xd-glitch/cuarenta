/*
 * Motor del juego de 40 (Cuarenta ecuatoriano) para 2 jugadores.
 * Se usa en el servidor (Node) y en el navegador (para ayudas visuales).
 *
 * Reglas implementadas (variante "a todo rigor", configurable):
 *  - Baraja de 40: A,2,3,4,5,6,7,J,Q,K de los 4 palos. Orden de escalera A..7,J,Q,K.
 *  - 5 cartas por jugador, 4 repartos por mano. Juega primero quien no repartió.
 *  - Levante por carta igual (1 carta), o por suma (2 o más cartas numéricas A-7 que sumen el valor).
 *  - Después de levantar, escalera hacia arriba desde la carta jugada, sin saltos.
 *  - Si dejas escalera olvidada, el rival puede robarla en su turno.
 *  - Caída: levantar por igual la carta que el rival acaba de tirar = 2 pts.
 *  - Limpia: dejar la mesa vacía = 2 pts. Caída y limpia = 4 (o 2 según opción).
 *  - Ronda (3 iguales al recibir) = 4 pts (o 2). Caída a una carta de la ronda del rival = 10 pts.
 *  - Con 30 o más no se cobra ronda ni caída a la ronda.
 *  - "38 que no juega": con 38 solo se gana con caída (no cuenta limpia ni cartones).
 *  - Cuatro cartas iguales al recibir: gana la partida.
 *  - Cartones al final de la mano: 20 cartas = 6 pts, luego de 2 en 2 redondeando hacia arriba.
 *    Si ninguno llega a 20, el que tiene más cartas gana 2 (empate: el que no repartió).
 *  - Gana el primero en llegar a 40.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Cuarenta = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LABELS = ['A', '2', '3', '4', '5', '6', '7', 'J', 'Q', 'K']; // valor = índice + 1
  const SUITS = ['P', 'C', 'D', 'T']; // picas, corazones, diamantes, tréboles
  const DEFAULT_OPTS = { caidaLimpia: 4, ronda: 4, caidaRonda: 10, target: 40, iluminar: true, pista: false };

  function makeDeck() {
    const deck = [];
    for (const s of SUITS) {
      LABELS.forEach((l, i) => deck.push({ id: l + s, v: i + 1, l, s }));
    }
    return deck;
  }

  function shuffle(arr, rnd) {
    const r = rnd || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /** Valida si "card" puede levantar exactamente las cartas "sel" de la mesa. */
  function evaluateCapture(card, sel) {
    const ids = new Set(sel.map(c => c.id));
    if (ids.size !== sel.length) return { ok: false, error: 'Seleccionaste una carta repetida.' };
    const eq = sel.filter(c => c.v === card.v);
    const lo = sel.filter(c => c.v < card.v);
    const hi = sel.filter(c => c.v > card.v).sort((a, b) => a.v - b.v);
    let mode, matchId = null;
    if (eq.length > 0) {
      if (eq.length > 1) return { ok: false, error: 'Con una carta solo puedes levantar una carta igual.' };
      if (lo.length > 0) return { ok: false, error: 'No puedes levantar por igual y por suma en la misma jugada.' };
      mode = 'match';
      matchId = eq[0].id;
    } else if (lo.length > 0) {
      if (card.v > 7) return { ok: false, error: 'Las figuras (J, Q, K) no suman.' };
      if (lo.length < 2) return { ok: false, error: 'Para sumar necesitas al menos dos cartas.' };
      const sum = lo.reduce((a, c) => a + c.v, 0);
      if (sum !== card.v) return { ok: false, error: 'Las cartas seleccionadas suman ' + sum + ', no ' + card.l + '.' };
      mode = 'sum';
    } else {
      return { ok: false, error: 'Para hacer escalera primero debes levantar una carta igual o una suma.' };
    }
    for (let i = 0; i < hi.length; i++) {
      if (hi[i].v !== card.v + 1 + i) {
        return { ok: false, error: 'La escalera debe seguir desde tu carta, sin saltos (A-7, J, Q, K).' };
      }
    }
    return { ok: true, mode, matchId, top: hi.length ? hi[hi.length - 1].v : card.v };
  }

  /** Cartas de la mesa que siguen la escalera desde el valor "top" (una por valor). */
  function chainFrom(table, top) {
    const out = [];
    let v = top + 1;
    while (v <= 10) {
      const c = table.find(t => t.v === v);
      if (!c) break;
      out.push(c);
      v++;
    }
    return out;
  }

  /** Todas las formas válidas (completas) de levantar con "card". Ordenadas por más cartas. */
  function captureOptions(card, table, lastPlayedId) {
    const opts = [];
    const chainBase = chainFrom(table, card.v);
    for (const t of table) {
      if (t.v === card.v) {
        opts.push({ ids: [t.id, ...chainBase.map(c => c.id)], caida: t.id === lastPlayedId, mode: 'match' });
      }
    }
    if (card.v <= 7) {
      const lo = table.filter(t => t.v < card.v);
      const n = Math.min(lo.length, 16);
      for (let mask = 1; mask < (1 << n); mask++) {
        let sum = 0, cnt = 0;
        const pick = [];
        for (let i = 0; i < n; i++) {
          if (mask & (1 << i)) { sum += lo[i].v; cnt++; pick.push(lo[i].id); if (sum > card.v) break; }
        }
        if (cnt >= 2 && sum === card.v) {
          opts.push({ ids: [...pick, ...chainBase.map(c => c.id)], caida: false, mode: 'sum' });
        }
      }
    }
    opts.sort((a, b) => (b.caida - a.caida) || (b.ids.length - a.ids.length));
    return opts;
  }

  function cartonesPoints(counts, dealer) {
    const nd = 1 - dealer;
    const pts = [0, 0];
    if (counts[0] >= 20 && counts[1] >= 20) {
      pts[nd] = 6;
    } else if (counts[0] >= 20 || counts[1] >= 20) {
      for (const p of [0, 1]) if (counts[p] >= 20) pts[p] = 6 + 2 * Math.ceil((counts[p] - 20) / 2);
    } else if (counts[0] !== counts[1]) {
      pts[counts[0] > counts[1] ? 0 : 1] = 2;
    } else {
      pts[nd] = 2;
    }
    return pts;
  }

  class Game {
    constructor(opts, firstDealer, rnd) {
      this.opts = Object.assign({}, DEFAULT_OPTS, opts || {});
      this.rnd = rnd || Math.random;
      this.scores = [0, 0];
      this.dealer = firstDealer === 0 || firstDealer === 1 ? firstDealer : (this.rnd() < 0.5 ? 0 : 1);
      this.handNo = 0;
      this.winner = null;
      this.winReason = '';
      this.events = [];
      this.seq = 0;
      this.moveSeq = 0;
      this.lastMove = null;
      this.startHand();
    }

    emit(p, type, text, pts) {
      this.events.push({ seq: ++this.seq, p, type, text, pts: pts || 0 });
      if (this.events.length > 30) this.events.shift();
    }

    startHand() {
      this.handNo++;
      this.deck = shuffle(makeDeck(), this.rnd);
      this.hands = [[], []];
      this.piles = [[], []];
      this.table = [];
      this.rondas = [[], []];
      this.lastPlayed = null;
      this.steal = null;
      this.summary = null;
      this.ready = [false, false];
      this.dealNo = 0;
      this.phase = 'playing';
      this.turn = 1 - this.dealer;
      this.emit(null, 'hand', 'Mano ' + this.handNo, 0);
      this.deal();
    }

    deal() {
      const order = [1 - this.dealer, this.dealer];
      for (let i = 0; i < 5; i++) for (const p of order) this.hands[p].push(this.deck.pop());
      this.dealNo++;
      this.lastPlayed = null; // no hay caída a la última carta del reparto anterior
      this.turn = 1 - this.dealer;
      for (const p of order) {
        const count = {};
        for (const c of this.hands[p]) count[c.v] = (count[c.v] || 0) + 1;
        for (const v in count) {
          if (count[v] === 4) {
            this.emit(p, 'cuatro', '¡Cuatro cartas iguales! Gana la partida', 0);
            this.finish(p, 'Cuatro cartas iguales en la mano');
            return;
          }
        }
        for (const v in count) {
          if (count[v] === 3) {
            this.rondas[p].push(Number(v));
            if (this.scores[p] < 30) {
              this.emit(p, 'ronda', '¡Ronda!', this.opts.ronda);
              this.addPoints(p, this.opts.ronda);
            } else {
              this.emit(p, 'ronda', '¡Ronda! (no cuenta con 30 o más)', 0);
            }
          }
        }
      }
    }

    addPoints(p, n) {
      if (!n) return;
      this.scores[p] += n;
      if (this.scores[p] >= this.opts.target && this.phase !== 'over') {
        this.finish(p, 'Llegó a ' + this.opts.target);
      }
    }

    finish(p, reason) {
      this.phase = 'over';
      this.winner = p;
      this.winReason = reason;
    }

    _check(p) {
      if (this.phase !== 'playing') return 'La mano no está en juego.';
      if (this.turn !== p) return 'No es tu turno.';
      return null;
    }

    play(p, cardId, tableIds) {
      const err = this._check(p);
      if (err) return { ok: false, error: err };
      const hand = this.hands[p];
      const card = hand.find(c => c.id === cardId);
      if (!card) return { ok: false, error: 'Esa carta no está en tu mano.' };
      tableIds = Array.isArray(tableIds) ? tableIds : [];
      const sel = [];
      for (const id of tableIds) {
        const c = this.table.find(t => t.id === id);
        if (!c) return { ok: false, error: 'Esa carta ya no está en la mesa.' };
        sel.push(c);
      }

      const before = this.table.map(t => t.id);
      if (sel.length === 0) {
        hand.splice(hand.indexOf(card), 1);
        this.lastMove = { seq: ++this.moveSeq, p, type: 'throw', card, taken: [], before };
        this.table.push(card);
        this.lastPlayed = { p, id: card.id };
        this.steal = null;
        this.emit(p, 'tira', 'Tiró ' + card.l, 0);
        this.advance();
        return { ok: true };
      }

      const ev = evaluateCapture(card, sel);
      if (!ev.ok) return ev;

      hand.splice(hand.indexOf(card), 1);
      const selIds = new Set(sel.map(c => c.id));
      this.table = this.table.filter(t => !selIds.has(t.id));
      this.piles[p].push(card, ...sel);

      const score0 = this.scores[p];
      const isCaida = ev.mode === 'match' && this.lastPlayed && this.lastPlayed.p !== p && this.lastPlayed.id === ev.matchId;
      const limpia = this.table.length === 0;
      let pts = 0;
      const labels = [];
      if (isCaida) {
        if (this.rondas[1 - p].includes(card.v) && score0 < 30) {
          pts += this.opts.caidaRonda;
          labels.push('Caída a la ronda');
        } else {
          pts += 2;
          labels.push('Caída');
        }
      }
      if (limpia) {
        if (score0 >= 38) {
          labels.push('Limpia (no cuenta en 38)');
        } else if (isCaida && this.opts.caidaLimpia === 2) {
          labels[0] = labels[0] + ' y limpia';
        } else {
          pts += 2;
          labels.push('Limpia');
        }
      }

      // Escalera olvidada: el rival puede robarla en su turno
      const missed = chainFrom(this.table, ev.top);
      this.steal = missed.length ? { by: 1 - p, ids: missed.map(c => c.id) } : null;
      this.lastPlayed = null;
      this.lastMove = { seq: ++this.moveSeq, p, type: 'capture', card, taken: sel.slice(), before, caida: !!isCaida, pts };

      const n = sel.length + 1;
      const text = labels.length
        ? '¡' + labels.map((l, i) => (i ? l.toLowerCase() : l)).join(' y ') + '!'
        : 'Levantó ' + sel.length + (sel.length === 1 ? ' carta' : ' cartas');
      this.emit(p, labels.length ? 'punto' : 'levanta', text, pts);
      if (missed.length) this.emit(1 - p, 'olvido', 'Escalera olvidada: puedes robar ' + missed.length + (missed.length === 1 ? ' carta' : ' cartas'), 0);
      this.addPoints(p, pts);
      this.advance();
      return { ok: true, captured: n, pts };
    }

    takeSteal(p) {
      const err = this._check(p);
      if (err) return { ok: false, error: err };
      if (!this.steal || this.steal.by !== p) return { ok: false, error: 'No hay escalera para robar.' };
      const ids = new Set(this.steal.ids);
      const before = this.table.map(t => t.id);
      const got = this.table.filter(t => ids.has(t.id));
      this.lastMove = { seq: ++this.moveSeq, p, type: 'steal', card: null, taken: got.slice(), before };
      this.table = this.table.filter(t => !ids.has(t.id));
      this.piles[p].push(...got);
      this.steal = null;
      this.emit(p, 'robo', 'Robó la escalera olvidada (' + got.length + ')', 0);
      return { ok: true };
    }

    advance() {
      if (this.phase !== 'playing') return;
      this.turn = 1 - this.turn;
      if (this.hands[0].length === 0 && this.hands[1].length === 0) {
        if (this.deck.length > 0) this.deal();
        else this.endHand();
      }
    }

    endHand() {
      const counts = [this.piles[0].length, this.piles[1].length];
      const pts = cartonesPoints(counts, this.dealer);
      const blocked38 = [false, false];
      for (const p of [0, 1]) {
        if (this.scores[p] >= 38 && pts[p]) { blocked38[p] = true; pts[p] = 0; }
      }
      this.summary = { counts, pts, blocked38, tableLeft: this.table.length, dealer: this.dealer };
      this.steal = null;
      this.phase = 'handEnd';
      this.emit(null, 'cartones', 'Fin de la mano: cartones', 0);
      // primero el que no repartió
      for (const p of [1 - this.dealer, this.dealer]) {
        if (pts[p]) this.addPoints(p, pts[p]);
      }
    }

    nextHand(p) {
      if (this.phase !== 'handEnd') return { ok: false, error: 'La mano no ha terminado.' };
      this.ready[p] = true;
      if (this.ready[0] && this.ready[1]) {
        this.dealer = 1 - this.dealer;
        this.startHand();
      }
      return { ok: true };
    }

    view(p) {
      const o = 1 - p;
      const lpId = this.lastPlayed && this.table.some(t => t.id === this.lastPlayed.id) ? this.lastPlayed.id : null;
      return {
        me: p,
        hand: this.hands[p].slice(),
        oppCount: this.hands[o].length,
        table: this.table.slice(),
        scores: this.scores.slice(),
        piles: [this.piles[0].length, this.piles[1].length],
        deckCount: this.deck.length,
        turn: this.turn,
        dealer: this.dealer,
        phase: this.phase,
        winner: this.winner,
        winReason: this.winReason,
        lastPlayed: lpId ? { id: lpId, p: this.lastPlayed.p } : null,
        steal: this.steal ? { by: this.steal.by, ids: this.steal.ids.slice() } : null,
        myRondas: this.rondas[p].map(v => LABELS[v - 1]),
        oppRondas: this.rondas[o].length,
        summary: this.summary,
        ready: this.ready.slice(),
        events: this.events.slice(-12),
        handNo: this.handNo,
        dealNo: this.dealNo,
        lastMove: this.lastMove,
        opts: this.opts
      };
    }
  }

  return { Game, makeDeck, shuffle, evaluateCapture, captureOptions, chainFrom, cartonesPoints, LABELS, SUITS, DEFAULT_OPTS };
});
