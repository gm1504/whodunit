/* Whodunit ? — moteur de règles (v4-1) + bots. Fonctionne dans le navigateur et sous Node. */
(function (root) {
'use strict';
let EVID = 0;
const LOUP_V = { 3: 1, 4: 2, 5: 2, 6: 2, 7: 1 };
const COLNAME = { R: 'rouge', B: 'bleu', G: 'vert', V: 'violet', Y: 'jaune (atout)' };

function info(code) {
  if (code === 'T14') return { code, col: null, v: 14, loup: 0, kind: 'thief' };
  if (code === 'PISTE') return { code, col: null, v: 0, loup: 3, kind: 'piste' };
  if (code === 'CHIEN') return { code, col: null, v: 0, loup: 0, kind: 'chien' };
  if (code === 'BAV') return { code, col: null, v: 0, loup: 0, kind: 'bav' };
  if (code === 'CIVIL') return { code, col: null, v: 7.5, loup: 0, kind: 'civil' };
  const col = code[0], v = +code.slice(1);
  return { code, col, v, loup: col === 'Y' ? 0 : (LOUP_V[v] || 0), kind: (v === 1 && col !== 'Y') ? 'one' : 'num' };
}
function label(code) {
  const i = info(code);
  if (i.kind === 'thief') return 'la voleuse (14)';
  if (i.kind === 'piste') return 'la piste brûlante';
  if (i.kind === 'chien') return 'le chien renifleur';
  if (i.kind === 'bav') return 'la bavure';
  if (i.kind === 'civil') return 'le gendarme en civil (7,5)';
  return i.v + ' ' + COLNAME[i.col];
}
function makeDeck(n) {
  const cols = n >= 5 ? ['R', 'B', 'G', 'V'] : ['R', 'B', 'G'];
  const d = [];
  cols.forEach(c => { for (let v = 1; v <= 9; v++) d.push(c + v); });
  for (let v = 10; v <= 13; v++) d.push('Y' + v);
  d.push('T14', 'PISTE', 'CHIEN', 'BAV', 'CIVIL');
  return d;
}
function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function sortHand(h) {
  const order = { R: 0, B: 1, G: 2, V: 3, Y: 4 };
  return h.slice().sort((a, b) => {
    const A = info(a), B = info(b);
    const ka = A.col ? order[A.col] : 9, kb = B.col ? order[B.col] : 9;
    return ka - kb || A.v - B.v || (a < b ? -1 : 1);
  });
}

function newGame(opts) {
  const o = Object.assign({ n: 4, win: 'weakest', margin: 4, rounds: 1, show: 'plis', names: [], human: [], rng: Math.random }, opts);
  const g = { n: o.n, opts: o, rng: o.rng, log: [], round: 0, pts: [], totLoup: [], players: [] };
  for (let i = 0; i < o.n; i++) {
    g.players.push({ name: o.names[i] || ('Joueur ' + (i + 1)), human: !!o.human[i], hand: [], loup: 0, tricks: 0, muted: false, ones: [], onesTo: [], priv: [] });
    g.pts.push(0); g.totLoup.push(0);
  }
  startRound(g);
  return g;
}
function say(g, t) { g.log.push(t); if (g.log.length > 300) g.log.shift(); }

function startRound(g) {
  g.round++;
  const deck = shuffle(makeDeck(g.n), g.rng);
  g.players.forEach((p, i) => {
    p.hand = sortHand(deck.slice(i * 9, i * 9 + 9));
    p.loup = 0; p.tricks = 0; p.muted = false; p.ones = []; p.onesTo = []; p.priv = []; p.reveal = null;
  });
  g.pacts = [];
  g.trick = []; g.trickNo = 0; g.prompt = null; g.cur = null; g.result = null; g.ev = null;
  const holder = g.players.findIndex(p => p.hand.includes('PISTE'));
  g.leader = g.turn = holder;
  g.phase = 'play';
  say(g, `— Manche ${g.round} —`);
  say(g, `${g.players[holder].name} détient la piste brûlante et commence.`);
}
function thiefSeat(g) { return g.players.findIndex(p => p.hand.includes('T14') || p.playedThief); }

function ledColor(trick) {
  for (const p of trick) { const c = info(p.card).col; if (c) return c; }
  return null;
}
function legal(g, seat) {
  const hand = g.players[seat].hand;
  // La voleuse ne peut pas être jouée au dernier pli : avec 2 cartes en main, on doit la jouer maintenant.
  if (hand.length === 2 && hand.includes('T14')) return ['T14'];
  const led = ledColor(g.trick);
  if (!led) return hand.slice();
  if (!hand.some(c => info(c).col === led)) return hand.slice();
  return hand.filter(c => { const k = info(c).col; return k === led || k === null; });
}
function rankOf(code, led) {
  const i = info(code);
  if (i.kind === 'thief') return 1000;
  if (i.col === 'Y') return 500 + i.v;
  if (led && i.col === led) return 100 + i.v;
  if (i.kind === 'civil') return 107.5;
  return -1;
}
function winnerOf(trick) {
  const led = ledColor(trick);
  let best = null, br = -Infinity;
  for (const p of trick) { const r = rankOf(p.card, led); if (r > br) { br = r; best = p.seat; } }
  return best;
}
function trickLoup(trick) { return trick.reduce((s, p) => s + info(p.card).loup, 0); }

function play(g, seat, card) {
  if (g.phase !== 'play' || g.turn !== seat) return { error: 'Pas ton tour' };
  const p = g.players[seat];
  if (!p.hand.includes(card)) return { error: 'Carte inconnue' };
  if (!legal(g, seat).includes(card)) return { error: 'Tu dois fournir la couleur demandée (ou jouer une carte sans couleur)' };
  p.hand.splice(p.hand.indexOf(card), 1);
  g.trick.push({ seat, card });
  if (card === 'T14') p.playedThief = true;
  say(g, `${p.name} joue ${label(card)}.`);
  if (g.trick.length === g.n) g.phase = 'trickEnd';
  else g.turn = (seat + 1) % g.n;
  return { ok: true };
}

function partnersOf(g, s) {
  const r = [];
  g.pacts.forEach(([a, b]) => { if (a === s) r.push(b); else if (b === s) r.push(a); });
  return [...new Set(r)];
}

function resolve(g) {
  if (g.phase !== 'trickEnd') return;
  const w = winnerOf(g.trick);
  const q = [];
  if (g.trick.some(p => p.card === 'BAV')) q.push({ k: 'bav', seat: g.trick.find(p => p.card === 'BAV').seat });
  const ch = g.trick.find(p => p.card === 'CHIEN');
  if (ch && ch.seat !== w && !g.trick.some(p => p.card === 'T14')) q.push({ k: 'chien', seat: w, to: ch.seat });
  q.push({ k: 'give', seat: w });
  g.trick.forEach(p => { if (info(p.card).kind === 'one') q.push({ k: 'point', seat: p.seat, card: p.card }); });
  g.cur = { winner: w, given: [], recipient: w, queue: q };
  say(g, `${g.players[w].name} remporte le pli.`);
  runQueue(g);
}
function doChien(g, s, card) {
  const w = g.players[s.seat], c = g.players[s.to];
  c.muted = true;
  say(g, `${w.name} montre secrètement une carte à ${c.name} (chien renifleur) — ${c.name} doit se taire.`);
  c.priv.push(`${w.name} te montre : ${label(card)}.`);
  if (c.human) c.reveal = { from: w.name, card };
  w.priv.push(`Tu as montré ${label(card)} à ${c.name}.`);
}
function runQueue(g) {
  const q = g.cur.queue;
  while (q.length) {
    const s = q[0], p = g.players[s.seat];
    if (s.k === 'bav') {
      const options = g.trick.filter(x => info(x.card).kind !== 'one').map(x => x.card);
      if (!options.length) { q.shift(); continue; }
      g.prompt = { k: 'bav', seat: s.seat, options }; g.phase = 'prompt'; return;
    }
    if (s.k === 'chien') {
      if (!p.hand.length) { q.shift(); continue; }
      if (p.hand.includes('T14')) { doChien(g, s, 'T14'); q.shift(); continue; }
      g.prompt = { k: 'chien', seat: s.seat, to: s.to, options: p.hand.slice() }; g.phase = 'prompt'; return;
    }
    if (s.k === 'give') {
      const options = partnersOf(g, s.seat);
      if (!options.length) { q.shift(); continue; }
      g.prompt = { k: 'give', seat: s.seat, options }; g.phase = 'prompt'; return;
    }
    if (s.k === 'point') {
      g.prompt = { k: 'point', seat: s.seat, card: s.card, options: g.players.map((_, i) => i).filter(i => i !== s.seat) };
      g.phase = 'prompt'; return;
    }
  }
  finalize(g);
}
function answer(g, seat, d) {
  if (g.phase !== 'prompt' || !g.prompt || g.prompt.seat !== seat) return { error: 'Pas de décision pour toi' };
  const s = g.cur.queue[0], pr = g.prompt, me = g.players[seat];
  d = d || {};
  if (s.k === 'bav') {
    if (d.card) {
      if (!pr.options.includes(d.card) || !(d.to >= 0 && d.to < g.n)) return { error: 'Choix invalide' };
      g.cur.given.push({ card: d.card, to: d.to });
      say(g, `${me.name} (bavure) donne ${label(d.card)} à ${g.players[d.to].name}.`);
    } else say(g, `${me.name} ne donne rien avec la bavure.`);
  } else if (s.k === 'chien') {
    if (!pr.options.includes(d.card)) return { error: 'Choix invalide' };
    doChien(g, s, d.card);
  } else if (s.k === 'give') {
    if (d.to === seat || d.to == null) { /* garde le pli */ }
    else if (pr.options.includes(d.to)) { g.cur.recipient = d.to; say(g, `${me.name} donne le pli à ${g.players[d.to].name} (pacte).`); }
    else return { error: 'Choix invalide' };
  } else if (s.k === 'point') {
    if (!pr.options.includes(d.to)) return { error: 'Choix invalide' };
    me.ones.push(s.card); me.onesTo.push({ card: s.card, to: d.to });
    const a = Math.min(seat, d.to), b = Math.max(seat, d.to);
    if (!g.pacts.some(x => x[0] === a && x[1] === b)) g.pacts.push([a, b]);
    say(g, `${me.name} garde son 1 devant lui et pointe ${g.players[d.to].name} : pacte (ils peuvent se donner leurs plis).`);
  }
  g.cur.queue.shift(); g.prompt = null;
  runQueue(g);
  return { ok: true };
}
function finalize(g) {
  const c = g.cur, rp = g.players[c.recipient];
  const givenCards = c.given.map(x => x.card);
  let sum = 0;
  g.trick.forEach(p => {
    const i = info(p.card);
    if (i.kind === 'one') return;
    if (givenCards.includes(p.card)) return;
    sum += i.loup;
  });
  c.given.forEach(x => { g.players[x.to].loup += info(x.card).loup; });
  rp.loup += sum; rp.tricks++;
  g.ev = { id: ++EVID, winner: c.winner, recipient: c.recipient, sum, gift: c.recipient !== c.winner };
  say(g, `Le pli (${sum} loupe${sum > 1 ? 's' : ''}) va à ${rp.name}.`);
  g.trickNo++; g.trick = []; g.prompt = null;
  const w = c.winner; g.cur = null;
  if (g.players.every(p => !p.hand.length)) return endRound(g);
  g.leader = g.turn = w; g.phase = 'play';
}
function endRound(g) {
  const t = g.players.findIndex(p => p.playedThief);
  const loups = g.players.map(p => p.loup);
  const gend = g.players.map((_, i) => i).filter(i => i !== t);
  const gl = gend.map(i => loups[i]).sort((a, b) => a - b);
  const ref = g.opts.win === 'two' ? gl[0] + gl[1] : gl[0];
  const diff = loups[t] - ref;
  const thiefWins = diff >= g.opts.margin;
  g.result = { thief: t, loups, thiefWins, diff, ref, rule: g.opts.win, margin: g.opts.margin };
  g.players.forEach((p, i) => { g.totLoup[i] += loups[i]; });
  if (thiefWins) g.pts[t] += 2; else gend.forEach(i => { g.pts[i] += 1; });
  say(g, thiefWins ? `La voleuse (${g.players[t].name}) l'emporte !` : `Les gendarmes arrêtent la voleuse (${g.players[t].name}) !`);
  const stop = g.round >= g.opts.rounds || (g.opts.rounds > 1 && Math.max(...g.pts) >= 5);
  g.phase = stop ? 'gameEnd' : 'roundEnd';
  if (stop) {
    const best = Math.max(...g.pts);
    let c = g.pts.map((p, i) => i).filter(i => g.pts[i] === best);
    const bl = Math.max(...c.map(i => g.totLoup[i]));
    c = c.filter(i => g.totLoup[i] === bl);
    g.winners = c;
  }
}
function ack(g, seat) { const p = g.players[seat]; if (p) p.reveal = null; }
function nextRound(g) { if (g.phase === 'roundEnd') startRound(g); }

/* ---------- vue personnalisée ---------- */
function view(g, seat, extra) {
  const end = g.phase === 'roundEnd' || g.phase === 'gameEnd';
  const sh = g.opts.show || (g.opts.showLoup === false ? 'none' : 'loupes');
  const me = g.players[seat];
  const v = {
    n: g.n, me: seat, phase: g.phase, round: g.round, rounds: g.opts.rounds, opts: { win: g.opts.win, margin: g.opts.margin, show: sh }, ev: g.ev,
    players: g.players.map((p, i) => ({
      name: p.name, human: p.human, handCount: p.hand.length, loup: (sh === 'loupes' || end) ? p.loup : null, tricks: (sh === 'plis' || end) ? p.tricks : null,
      muted: p.muted, ones: p.ones, onesTo: p.onesTo, partners: partnersOf(g, i), pts: g.pts[i], totLoup: g.totLoup[i],
      conn: extra && extra.conn ? extra.conn[i] : true
    })),
    hand: me.hand, legal: (g.phase === 'play' && g.turn === seat) ? legal(g, seat) : [],
    trick: g.trick, turn: g.turn, leader: g.leader, trickNo: g.trickNo,
    winner: (g.phase === 'trickEnd') ? winnerOf(g.trick) : (g.cur ? g.cur.winner : null),
    prompt: (g.prompt && g.prompt.seat === seat) ? g.prompt : null,
    promptSeat: g.prompt ? g.prompt.seat : null, promptKind: g.prompt ? g.prompt.k : null,
    log: g.log.slice(-60), priv: me.priv.slice(-8), reveal: me.reveal || null,
    isThief: me.hand.includes('T14') || !!me.playedThief,
    result: g.result, winners: g.winners || null, pacts: g.pacts
  };
  return v;
}

/* ---------- bots ---------- */
function cost(code) { const i = info(code); if (i.kind === 'thief') return 999; return i.loup * 10 + i.v + (i.kind === 'piste' ? 20 : 0); }
function aiPlay(g, seat) {
  const p = g.players[seat], L = legal(g, seat), tr = g.trick;
  const cur = trickLoup(tr), left = g.n - tr.length - 1;
  const hasT = L.includes('T14');
  const wouldWin = c => winnerOf(tr.concat([{ seat, card: c }])) === seat;
  const wins = L.filter(wouldWin).sort((a, b) => rankOf(a, ledColor(tr.concat([{ seat, card: a }]))) - rankOf(b, ledColor(tr.concat([{ seat, card: b }]))));
  const dump = () => L.filter(c => c !== 'T14').sort((a, b) => cost(a) - cost(b))[0] || L[0];
  if (hasT) {
    const n = p.hand.length, no = g.trickNo;
    const exp = cur + left * 0.75;
    const thr = no === 0 ? 5 : no <= 4 ? 4 : 2;
    if (L.length === 1 || n <= 1 || exp >= thr || (no >= 6 && cur >= 2)) return 'T14';
    return dump();
  }
  const rich = cur >= 2 || (cur >= 1 && left === 0);
  const nonT = wins.filter(c => c !== 'T14');
  if (tr.length && rich && nonT.length) return nonT.find(c => info(c).loup === 0 && info(c).kind !== 'piste') || nonT[0];
  return dump();
}
function pileSum(g) {
  const given = g.cur ? g.cur.given.map(x => x.card) : [];
  return g.trick.reduce((s, p) => (info(p.card).kind === 'one' || given.includes(p.card)) ? s : s + info(p.card).loup, 0);
}
function aiAnswer(g, seat) {
  const pr = g.prompt, me = g.players[seat], isT = !!me.hand.includes('T14') || !!me.playedThief;
  const poorest = list => list.slice().sort((a, b) => g.players[a].loup - g.players[b].loup || g.players[a].tricks - g.players[b].tricks)[0];
  if (pr.k === 'bav') {
    const best = pr.options.slice().sort((a, b) => info(b).loup - info(a).loup)[0];
    if (info(best).loup === 0) return { card: null };
    if (isT) return { card: best, to: seat };
    const others = g.players.map((_, i) => i);
    return { card: best, to: poorest(others) };
  }
  if (pr.k === 'chien') return { card: pr.options.slice().sort((a, b) => cost(a) - cost(b))[0] };
  if (pr.k === 'give') {
    const sum = pileSum(g), tgt = poorest(pr.options), pt = g.players[tgt];
    if (isT) return (sum === 0 && g.rng() < 0.5) ? { to: tgt } : { to: seat };
    // gendarme : équilibrer les loupes (et les plis) avec son partenaire
    if (me.loup > pt.loup || (sum === 0 && me.tricks > pt.tricks + 1)) return { to: tgt };
    if (me.loup === pt.loup && sum > 0 && me.tricks > pt.tricks) return { to: tgt };
    return { to: seat };
  }
  if (pr.k === 'point') return { to: poorest(pr.options) };
  return {};
}

const API = { ack, info, label, makeDeck, newGame, play, resolve, answer, nextRound, startRound, legal, view, aiPlay, aiAnswer, winnerOf, sortHand, partnersOf };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.WD = API;
})(typeof window !== 'undefined' ? window : globalThis);
