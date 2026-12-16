const assert = require('assert');
const { Game, evaluateCapture, cartonesPoints, captureOptions } = require('../public/engine.js');

const C = id => {
  const l = id.slice(0, -1), s = id.slice(-1);
  const v = ['A', '2', '3', '4', '5', '6', '7', 'J', 'Q', 'K'].indexOf(l) + 1;
  return { id, v, l, s };
};
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

// Juego controlado: p0 no reparte (dealer = 1), juega primero
function setup(h0, h1, table, opts) {
  const g = new Game(opts, 1, () => 0.42);
  g.hands = [h0.map(C), h1.map(C)];
  g.table = table.map(C);
  g.rondas = [[], []];
  g.scores = [0, 0];
  g.piles = [[], []];
  g.turn = 0;
  g.lastPlayed = null;
  g.steal = null;
  g.phase = 'playing';
  return g;
}

test('igual simple', () => {
  const g = setup(['5P', 'KP'], ['2C', '3C'], ['5C', '7D']);
  assert.ok(g.play(0, '5P', ['5C']).ok);
  assert.deepStrictEqual(g.table.map(c => c.id), ['7D']);
  assert.strictEqual(g.piles[0].length, 2);
  assert.strictEqual(g.scores[0], 0);
});

test('suma de dos y de tres', () => {
  assert.ok(evaluateCapture(C('7P'), [C('AC'), C('2C'), C('4D')]).ok);
  assert.ok(evaluateCapture(C('5P'), [C('2C'), C('3D')]).ok);
  assert.ok(!evaluateCapture(C('5P'), [C('2C'), C('2D')]).ok);
  assert.ok(!evaluateCapture(C('JP'), [C('4C'), C('4D')]).ok, 'figuras no suman');
  assert.ok(!evaluateCapture(C('5P'), [C('5C'), C('2D'), C('3D')]).ok, 'igual + suma no');
});

test('escalera tras igual y tras suma', () => {
  assert.ok(evaluateCapture(C('2P'), [C('2C'), C('3C'), C('4D'), C('5D')]).ok);
  assert.ok(!evaluateCapture(C('2P'), [C('2C'), C('3C'), C('5D')]).ok, 'sin saltos');
  assert.ok(evaluateCapture(C('6P'), [C('2C'), C('4C'), C('7D'), C('JD'), C('QD')]).ok);
  assert.ok(evaluateCapture(C('7P'), [C('7C'), C('JD')]).ok, '7 sigue J');
  assert.ok(!evaluateCapture(C('5P'), [C('6C')]).ok, 'escalera sola no levanta');
});

test('caída = 2 y caída y limpia = 4', () => {
  const g = setup(['5P', 'KP'], ['5C', '3C'], []);
  g.play(0, '5P', []);
  const r = g.play(1, '5C', ['5P']);
  assert.ok(r.ok);
  assert.strictEqual(g.scores[1], 4);
  const g2 = setup(['5P', 'KP'], ['5C', '3C'], ['7D']);
  g2.play(0, '5P', []);
  g2.play(1, '5C', ['5P']);
  assert.strictEqual(g2.scores[1], 2);
});

test('variante caída y limpia = 2', () => {
  const g = setup(['5P', 'KP'], ['5C', '3C'], [], { caidaLimpia: 2 });
  g.play(0, '5P', []);
  g.play(1, '5C', ['5P']);
  assert.strictEqual(g.scores[1], 2);
});

test('suma de la carta recién tirada no es caída', () => {
  const g = setup(['2P', 'KP'], ['5C', '3C'], ['3D']);
  g.play(0, '2P', []);
  g.play(1, '5C', ['2P', '3D']);
  assert.strictEqual(g.scores[1], 2); // solo limpia
});

test('limpia sin caída', () => {
  const g = setup(['4P', 'KP'], ['5C', '3C'], ['4D', '5D']);
  g.play(0, '4P', ['4D', '5D']);
  assert.strictEqual(g.scores[0], 2);
});

test('en 38 no cuenta limpia, en 36 caída y limpia gana', () => {
  const g = setup(['4P', 'KP'], ['5C', '3C'], ['4D']);
  g.scores[0] = 38;
  g.play(0, '4P', ['4D']);
  assert.strictEqual(g.scores[0], 38);
  const g2 = setup(['5P', 'KP'], ['5C', '3C'], []);
  g2.scores[1] = 36;
  g2.play(0, '5P', []);
  g2.play(1, '5C', ['5P']);
  assert.strictEqual(g2.phase, 'over');
  assert.strictEqual(g2.winner, 1);
});

test('38 que no juega: cartones no cuentan, caída sí', () => {
  const g = setup([], [], []);
  g.scores = [38, 10];
  g.deck = [];
  g.piles = [new Array(26).fill(C('AP')), new Array(14).fill(C('2P'))];
  g.endHand();
  assert.strictEqual(g.scores[0], 38);
  assert.ok(g.summary.blocked38[0]);
  const g2 = setup(['5P', 'KP'], ['5C', '3C'], ['7D']);
  g2.scores[1] = 38;
  g2.play(0, '5P', []);
  g2.play(1, '5C', ['5P']);
  assert.strictEqual(g2.winner, 1);
});

test('lastMove registra tirada y levante', () => {
  const g = setup(['5P', 'KP'], ['5C', '3C'], ['7D', '6D']);
  g.play(0, '5P', []);
  assert.strictEqual(g.lastMove.type, 'throw');
  assert.deepStrictEqual(g.lastMove.before, ['7D', '6D']);
  g.play(1, '5C', ['5P', '6D', '7D']);
  assert.strictEqual(g.lastMove.type, 'capture');
  assert.strictEqual(g.lastMove.taken.length, 3);
  assert.ok(g.lastMove.caida);
});

test('caída a la ronda = 10', () => {
  const g = setup(['5P', 'KP'], ['5C', '3C'], ['7D']);
  g.rondas[0] = [5];
  g.play(0, '5P', []);
  g.play(1, '5C', ['5P']);
  assert.strictEqual(g.scores[1], 10);
});

test('escalera olvidada: el rival la roba', () => {
  const g = setup(['2P', 'KP'], ['6C', 'QC'], ['2C', '3C', '4D', 'JD']);
  g.play(0, '2P', ['2C']);
  assert.deepStrictEqual(g.steal, { by: 1, ids: ['3C', '4D'] });
  assert.ok(g.takeSteal(1).ok);
  assert.strictEqual(g.piles[1].length, 2);
  assert.ok(!g.takeSteal(1).ok);
});

test('no hay caída tras nuevo reparto', () => {
  const g = new Game({}, 1, () => 0.3);
  // juega todo el primer reparto tirando cartas sin levantar si se puede
  let guard = 0;
  while (g.dealNo === 1 && guard++ < 20) {
    const p = g.turn;
    g.play(p, g.hands[p][0].id, []);
  }
  assert.strictEqual(g.lastPlayed, null);
});

test('cartones', () => {
  assert.deepStrictEqual(cartonesPoints([20, 20], 1), [6, 0]);
  assert.deepStrictEqual(cartonesPoints([21, 19], 1), [8, 0]);
  assert.deepStrictEqual(cartonesPoints([22, 18], 0), [8, 0]);
  assert.deepStrictEqual(cartonesPoints([17, 23], 0), [0, 10]);
  assert.deepStrictEqual(cartonesPoints([19, 18], 0), [2, 0]);
  assert.deepStrictEqual(cartonesPoints([18, 18], 0), [0, 2]);
  assert.deepStrictEqual(cartonesPoints([30, 10], 0), [16, 0]);
});

test('opciones de captura sugeridas', () => {
  const opts = captureOptions(C('5P'), [C('2C'), C('3C'), C('5D'), C('6D')], '5D');
  assert.ok(opts[0].caida);
  assert.ok(opts.some(o => o.mode === 'sum' && o.ids.includes('6D')));
});

test('partidas aleatorias completas sin errores (2000)', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 2000; k++) {
    const g = new Game({}, null, rnd);
    let steps = 0;
    while (g.phase !== 'over' && steps++ < 5000) {
      if (g.phase === 'handEnd') {
        const total = g.summary.counts[0] + g.summary.counts[1] + g.summary.tableLeft;
        assert.strictEqual(total, 40, 'conservación de cartas');
        g.nextHand(0); g.nextHand(1); continue;
      }
      const p = g.turn;
      if (g.steal && g.steal.by === p && rnd() < 0.7) assert.ok(g.takeSteal(p).ok);
      const card = g.hands[p][Math.floor(rnd() * g.hands[p].length)];
      const options = captureOptions(card, g.table, g.lastPlayed && g.lastPlayed.id);
      const pick = options.length && rnd() < 0.85 ? options[0].ids : [];
      const r = g.play(p, card.id, pick);
      assert.ok(r.ok, r.error);
      const inPlay = g.hands[0].length + g.hands[1].length + g.table.length + g.piles[0].length + g.piles[1].length + g.deck.length;
      assert.strictEqual(inPlay, 40);
    }
    assert.strictEqual(g.phase, 'over');
    assert.ok(g.scores[g.winner] >= 40 || g.winReason.includes('Cuatro'));
  }
});

console.log(`\n${passed} pruebas OK`);
