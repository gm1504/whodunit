/* Whodunit ? — interface + réseau (PeerJS, hôte autoritaire). */
(function () {
'use strict';
const $app = document.getElementById('app');
const $zoom = document.getElementById('zoom'), $zimg = $zoom.querySelector('img');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = (() => { try { localStorage.setItem('_t', 1); return localStorage; } catch (e) { return {}; } })();
const sstore = (() => { try { sessionStorage.setItem('_t', 1); return sessionStorage; } catch (e) { return {}; } })();
const BOT_NAMES = ['Bot Dupont', 'Bot Durand', 'Bot Martin', 'Bot Bernard', 'Bot Moreau'];
const rnd = n => Array.from({ length: n }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)]).join('');
let token = sstore.wdToken || (sstore.wdToken = rnd(12));

const S = { screen: 'home', name: store.wdName || '', joinCode: (new URLSearchParams(location.search).get('join') || '').toUpperCase(), err: '', status: '', lobby: null, view: null, isHost: false, sel: null, bavCard: null, showLog: false, ended: false };
let H = null; // hôte
let C = null; // client distant

/* ================= HÔTE ================= */
function genCode() { return rnd(5); }
function startHost(name, solo) {
  H = { code: genCode(), players: [{ token: 'host', name, conn: null, connected: true }], opts: { n: 4, win: 'two', margin: 5, rounds: 1, show: 'plis' }, g: null, seatTok: [], ver: 0, online: false, solo: !!solo };
  S.isHost = true; S.screen = 'lobby'; S.err = '';
  if (!solo) openPeer();
  pushLobby();
}
function openPeer() {
  if (typeof Peer === 'undefined') { S.err = 'Le module réseau (PeerJS) ne s\'est pas chargé.'; render(); return; }
  if (H.peer) { try { H.peer.destroy(); } catch (e) {} }
  const peer = H.peer = new Peer('whodunit-' + H.code);
  peer.on('open', () => { H.online = true; pushLobby(); });
  peer.on('error', e => {
    if (e.type === 'unavailable-id') { H.code = genCode(); openPeer(); return; }
    S.err = 'Réseau : ' + e.type + ' — le jeu en ligne n\'est pas joignable. Tu peux quand même jouer seul avec les bots.'; render();
  });
  peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) {} });
  peer.on('connection', conn => {
    conn.on('data', m => hostMsg(conn, m));
    conn.on('close', () => hostDrop(conn));
    conn.on('error', () => hostDrop(conn));
  });
}
function lobbyData() {
  return { code: H.code, online: H.online, solo: H.solo, opts: H.opts, started: !!H.g, players: H.players.map(p => ({ name: p.name, connected: p.connected, host: p.token === 'host' })) };
}
function sendTo(p, m) { if (p.conn && p.conn.open) { try { p.conn.send(m); } catch (e) {} } }
function pushLobby() {
  if (H.g) return pushState();
  const d = lobbyData();
  H.players.forEach(p => { if (p.token !== 'host') sendTo(p, { t: 'lobby', d }); });
  S.lobby = d; render();
}
function seatOfToken(tok) { return H.seatTok.indexOf(tok); }
function isBotSeat(seat) {
  const tok = H.seatTok[seat]; if (!tok) return true;
  const p = H.players.find(x => x.token === tok); return !p || !p.connected;
}
function pushState() {
  const g = H.g;
  const conn = g.players.map((_, i) => { const t = H.seatTok[i]; if (!t) return true; const p = H.players.find(x => x.token === t); return !!(p && p.connected); });
  H.players.forEach(p => {
    const seat = seatOfToken(p.token); if (seat < 0) return;
    const v = WD.view(g, seat, { conn });
    if (p.token === 'host') { S.view = v; S.screen = 'game'; render(); } else sendTo(p, { t: 'view', v });
  });
}
function hostMsg(conn, m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'hello') {
    const name = String(m.name || 'Joueur').slice(0, 20), tok = String(m.token || '').slice(0, 24);
    let p = H.players.find(x => x.token === tok);
    if (p) { p.conn = conn; p.connected = true; p.name = p.name || name; }
    else {
      if (H.g) return conn.send({ t: 'err', msg: 'La partie a déjà commencé.' });
      if (H.players.length >= 5) return conn.send({ t: 'err', msg: 'La partie est complète (5 joueurs max).' });
      p = { token: tok, name, conn, connected: true };
      let base = name, k = 2; while (H.players.some(x => x.name === p.name)) p.name = base + ' ' + k++;
      H.players.push(p);
    }
    conn.wdTok = tok;
    pushLobby(); if (H.g) afterChange(true);
    return;
  }
  handleAction(conn.wdTok, m, conn);
}
function hostDrop(conn) {
  const p = H.players.find(x => x.conn === conn); if (!p) return;
  p.connected = false; p.conn = null;
  if (!H.g) { H.players = H.players.filter(x => x !== p); }
  pushLobby(); if (H.g) afterChange(true);
}
function handleAction(tok, m, conn) {
  const g = H.g; const reply = e => { if (e && e.error) { if (tok === 'host') { S.err = e.error; render(); } else if (conn) conn.send({ t: 'err', msg: e.error }); } };
  if (m.t === 'opts' && tok === 'host' && !g) { Object.assign(H.opts, m.opts); pushLobby(); return; }
  if (m.t === 'kick' && tok === 'host' && !g) { H.players = H.players.filter((p, i) => i !== m.i || p.token === 'host'); pushLobby(); return; }
  if (m.t === 'start' && tok === 'host' && !g) return startGame();
  if (!g) return;
  const seat = seatOfToken(tok); if (seat < 0) return;
  if (m.t === 'play') { reply(WD.play(g, seat, m.card)); afterChange(); }
  else if (m.t === 'ans') { reply(WD.answer(g, seat, m.d)); afterChange(); }
  else if (m.t === 'ack') { WD.ack(g, seat); pushState(); }
  else if (m.t === 'next' && tok === 'host') { WD.nextRound(g); afterChange(); }
  else if (m.t === 'again' && tok === 'host' && g.phase === 'gameEnd') { H.g = null; H.seatTok = []; S.view = null; S.screen = 'lobby'; pushLobby(); H.players.forEach(p => sendTo(p, { t: 'lobby', d: lobbyData() })); }
}
function startGame() {
  const o = H.opts, humans = H.players.filter(p => p.connected);
  if (humans.length > o.n) { S.err = `Il y a ${humans.length} joueurs : choisis 5 joueurs.`; return render(); }
  H.players = humans;
  const seats = humans.map(p => p.token); while (seats.length < o.n) seats.push(null);
  for (let i = seats.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [seats[i], seats[j]] = [seats[j], seats[i]]; }
  let b = 0;
  const names = seats.map(t => t ? humans.find(p => p.token === t).name : BOT_NAMES[b++]);
  H.seatTok = seats; H.gameId = rnd(6);
  H.g = WD.newGame({ n: o.n, win: o.win, margin: +o.margin, rounds: +o.rounds, show: o.show, names, human: seats.map(t => !!t) });
  S.err = ''; afterChange();
}
function recordRound() {
  const g = H.g; if (!g || !g.result) return;
  const key = H.gameId + ':' + g.round; if (H.rec === key) return; H.rec = key;
  const r = g.result, gl = r.loups.filter((_, i) => i !== r.thief).sort((x, y) => x - y);
  let arr = []; try { arr = JSON.parse(store.wdStats || '[]'); } catch (e) {}
  arr.push({ n: g.n, h: H.seatTok.filter(Boolean).length, tl: r.loups[r.thief], w: gl[0], w2: gl[0] + gl[1] });
  try { store.wdStats = JSON.stringify(arr.slice(-500)); } catch (e) {}
}
function afterChange(noSchedule) {
  recordRound();
  H.ver++; pushState(); if (!noSchedule || true) schedule();
}
function schedule() {
  const g = H.g, ver = H.ver; if (!g) return;
  const later = (ms, f) => setTimeout(() => { if (H.ver === ver && H.g === g) { f(); afterChange(); } }, ms);
  if (g.phase === 'trickEnd') later(1700, () => WD.resolve(g));
  else if (g.phase === 'play' && isBotSeat(g.turn)) later(650 + Math.random() * 500, () => WD.play(g, g.turn, WD.aiPlay(g, g.turn)));
  else if (g.phase === 'prompt' && isBotSeat(g.prompt.seat)) later(900, () => WD.answer(g, g.prompt.seat, WD.aiAnswer(g, g.prompt.seat)));
}

/* ================= CLIENT ================= */
function joinGame(code, name) {
  S.err = ''; S.screen = 'joining'; S.status = 'Connexion…'; render();
  if (typeof Peer === 'undefined') { S.err = 'Module réseau absent.'; S.screen = 'home'; return render(); }
  C = { code: code.toUpperCase(), name, tries: 0 };
  const peer = C.peer = new Peer();
  peer.on('open', () => connect());
  peer.on('error', e => {
    if (e.type === 'peer-unavailable') { S.err = 'Code introuvable : l\'hôte a-t-il bien créé la partie ?'; S.screen = 'home'; render(); }
    else { S.err = 'Réseau : ' + e.type; render(); }
  });
}
function connect() {
  const conn = C.conn = C.peer.connect('whodunit-' + C.code, { reliable: true });
  conn.on('open', () => { C.tries = 0; conn.send({ t: 'hello', token, name: C.name }); });
  conn.on('data', onHostMsg);
  conn.on('close', () => {
    if (S.ended || !C) return;
    S.status = 'Connexion perdue… reconnexion'; render();
    if (C.tries++ < 20) setTimeout(() => { if (C && !C.conn.open) { try { C.peer.disconnected ? C.peer.reconnect() : 0; connect(); } catch (e) {} } }, 3000);
    else { S.err = 'Connexion à l\'hôte perdue.'; S.screen = 'home'; render(); }
  });
}
function onHostMsg(m) {
  S.status = '';
  if (m.t === 'lobby') { S.lobby = m.d; if (S.screen !== 'game' || m.d) { S.screen = 'lobby'; S.view = null; } }
  else if (m.t === 'view') { S.view = m.v; S.screen = 'game'; }
  else if (m.t === 'err') { S.err = m.msg; if (S.screen === 'joining') S.screen = 'home'; setTimeout(() => { S.err = ''; render(); }, 4000); }
  render();
}
function act(m) {
  S.err = '';
  if (S.isHost) handleAction('host', m, null); else if (C && C.conn && C.conn.open) C.conn.send(m);
}

/* ================= RENDU ================= */
function cardImg(code, cls) {
  return `<img class="cardimg ${cls || ''}" src="img/cartes/${code}.webp" data-card="${code}" alt="${esc(WD.label(code))}" draggable="false">`;
}
function render() {
  const sc = S.screen;
  if (sc === 'home') $app.innerHTML = homeHTML();
  else if (sc === 'joining') $app.innerHTML = `<div class="center"><h1>Whodunit ?</h1><p>${esc(S.status || 'Connexion…')}</p><p class="err">${esc(S.err)}</p></div>`;
  else if (sc === 'lobby') $app.innerHTML = lobbyHTML();
  if (S.showStats && sc !== 'game') $app.insertAdjacentHTML('beforeend', statsHTML());
  else if (sc === 'game') {
    $app.innerHTML = gameHTML();
    const v = S.view;
    if (v) {
      if (S.lastEv === undefined) S.lastEv = v.ev ? v.ev.id : 0;
      else if (v.ev && v.ev.id > S.lastEv) { S.lastEv = v.ev.id; flyTrick(v, v.ev, S.lastTrick); }
      if (v.trick.length) S.lastTrick = v.trick;
      drawOnes(v);
    }
  }
}
function statsHTML() {
  let arr = []; try { arr = JSON.parse(store.wdStats || '[]'); } catch (e) {}
  const f = S.stF || { n: 0, h: 2 };
  const R = arr.filter(r => (!f.n || r.n === f.n) && r.h >= f.h);
  const rng = (x, y) => Array.from({ length: y - x + 1 }, (_, i) => x + i);
  const fam = [
    { t: 'Règle A — contre le gendarme le plus pauvre', sub: 'La voleuse gagne si elle a au moins X loupes de plus que le gendarme le plus pauvre.', vals: rng(2, 12), fn: (r, m) => r.tl - r.w >= m, name: m => `au moins ${m} de plus que le plus pauvre gendarme`, pre: '+' },
    { t: 'Règle B — contre les deux plus pauvres réunis', sub: 'La voleuse gagne si elle a au moins X loupes de plus que la somme des deux gendarmes les plus pauvres.', vals: rng(0, 10), fn: (r, m) => r.tl - r.w2 >= m, name: m => `au moins ${m} de plus que les deux plus pauvres gendarmes réunis`, pre: '+' },
    { t: 'Règle C — nombre de loupes fixe', sub: 'La voleuse gagne si elle a au moins X loupes, sans regarder les gendarmes.', vals: rng(7, 16), fn: (r, m) => r.tl >= m, name: m => `au moins ${m} loupes pour la voleuse`, pre: '' }
  ];
  let best = null;
  fam.forEach(F => { F.p = F.vals.map(m => R.length ? Math.round(100 * R.filter(r => F.fn(r, m)).length / R.length) : null); F.p.forEach((p, i) => { if (p !== null && (!best || Math.abs(p - 50) < best.d)) best = { d: Math.abs(p - 50), p, txt: F.name(F.vals[i]) }; }); });
  const chart = F => `<div class="chartt">${F.t}</div><div class="muted" style="font-size:.8em">${F.sub}</div><div class="chart"><div class="l50"><span>50 %</span></div>${F.vals.map((m, i) => { const p = F.p[i]; const ok = p !== null && Math.abs(p - 50) <= 7;
    return `<div class="col"><span class="pv">${p === null ? '' : p}</span><div class="bar ${ok ? 'ok' : ''}" style="height:${p || 0}%"></div><span class="xl">${F.pre}${m}</span></div>`; }).join('')}</div>`;
  const avg = k => R.length ? (R.reduce((s, r) => s + r[k], 0) / R.length).toFixed(1) : '–';
  return `<div class="modal"><div class="box"><b style="font-size:1.1em">📊 Quelle règle de victoire choisir ?</b>
  <div class="howto"><b>Comment lire :</b> chaque colonne = une règle possible (le nombre en dessous). Sa <b>hauteur</b> = pourcentage de vos manches que la voleuse <b>aurait gagnées</b> avec cette règle. La ligne pointillée = 50 % (jeu équilibré). <b>Les colonnes vertes sont les plus proches de 50 %.</b></div>
  ${R.length < 5 ? `<p class="err">Seulement ${R.length} manche(s) enregistrée(s) : jouez-en au moins 10 pour que ce soit fiable.</p>` : `<div class="reco">👉 Règle la plus équilibrée sur vos ${R.length} manches : <b>${best.txt}</b> (la voleuse gagne ${best.p} % du temps).</div>`}
  <p class="muted">En moyenne sur vos manches : voleuse <b>${avg('tl')}</b> loupes · gendarme le plus pauvre <b>${avg('w')}</b> · deux plus pauvres réunis <b>${avg('w2')}</b>.</p>
  <div class="row"><label>Nombre de joueurs <select data-stat="n"><option value="0" ${f.n === 0 ? 'selected' : ''}>4 et 5</option><option value="4" ${f.n === 4 ? 'selected' : ''}>4</option><option value="5" ${f.n === 5 ? 'selected' : ''}>5</option></select></label>
  <label>Humains à table (min.) <select data-stat="h">${[1, 2, 3, 4].map(k => `<option value="${k}" ${f.h === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label></div>
  ${fam.map(chart).join('')}
  <div class="row"><button data-act="stats">Fermer</button><button class="sec" data-act="statsreset">${S.stReset ? 'Confirmer l\'effacement' : 'Effacer les données'}</button></div></div></div>`;
}
function homeHTML() {
  return `<div class="hero"><div class="behind">${['BAV', 'CHIEN', 'PISTE', 'CIVIL'].map((c, i) => `<img src="img/cartes/${c}.webp" class="bc b${i}" alt="" draggable="false">`).join('')}</div>
  <div class="boxwrap"><div class="gbox"><div class="gspine"><span>WHODUNIT ?</span></div>
    <div class="gfront"><div class="gtop"><span class="pub">STUDIO H</span><span class="age">8+ · 4-5 joueurs · 45 min</span></div>
    <div class="gtitle">WHODUNIT ?</div><div class="gsub">— Au voleur ! —</div>
    <div class="gart"><span class="loupe">🔍</span></div>
    <div class="gbot">Un jeu de plis où l'un d'entre vous est la voleuse…</div></div></div></div>
  <div class="note">Visuel de boîte provisoire</div></div>
  <div class="center" style="padding-top:6px">
  <div class="card-box"><label>Ton prénom<br><input id="name" maxlength="20" value="${esc(S.name)}" placeholder="Prénom"></label></div>
  <div class="card-box"><b>Créer une partie</b><div class="row"><button data-act="create">Créer (en ligne)</button><button class="sec" data-act="solo">Jouer seul contre des bots</button></div></div>
  <div class="card-box"><b>Rejoindre une partie</b><div class="row"><input id="code" maxlength="5" size="7" style="text-transform:uppercase" placeholder="CODE" value="${esc(S.joinCode)}"><button data-act="join">Rejoindre</button></div></div>
  <p class="err">${esc(S.err)}</p>
  <p class="muted">Pour se parler pendant la partie : utilisez Discord (ou autre) à côté. <a href="#" data-act="stats" style="color:#ffd24d">📊 Statistiques</a></p></div>`;
}
function winLabel(o) {
  return o.win === 'two' ? `la voleuse doit avoir au moins ${o.margin} loupes de plus que les deux gendarmes les plus pauvres réunis` : `la voleuse doit avoir au moins ${o.margin} loupes de plus que le gendarme le plus pauvre`;
}
function lobbyHTML() {
  const L = S.lobby || { players: [], opts: {}, code: '' }, o = L.opts, host = S.isHost;
  const link = location.origin + location.pathname + '?join=' + L.code;
  const opt = (k, v) => o[k] == v ? 'selected' : '';
  return `<div class="center"><h1>Salle d'attente</h1>
  <div class="card-box">${L.solo ? '<span class="muted">Mode solo (hors ligne)</span>' : `Code : <b style="font-size:1.6em;letter-spacing:.15em">${esc(L.code)}</b> ${L.online ? '' : '<span class="muted">(connexion au serveur…)</span>'}
  <div class="muted" style="word-break:break-all">Lien à envoyer : <a style="color:#ffd24d" href="${esc(link)}">${esc(link)}</a></div>
  <div class="row"><button class="sec" data-act="copy">Copier le lien</button></div>`}</div>
  <div class="card-box"><b>Joueurs (${L.players.length})</b>${L.players.map((p, i) => `<div class="seat"><span>${esc(p.name)}${p.host ? ' 👑' : ''}</span><span class="muted">${p.connected ? 'prêt' : 'déconnecté'} ${host && !p.host ? `<a href="#" data-act="kick" data-i="${i}" style="color:#ff9a8a">retirer</a>` : ''}</span></div>`).join('')}
  <p class="muted">Les places libres seront prises par des bots.</p></div>
  <div class="card-box"><b>Réglages</b> ${host ? '' : '<span class="muted">(choisis par l\'hôte)</span>'}
  <div class="row"><label>Joueurs à table <select data-opt="n" ${host ? '' : 'disabled'}><option value="4" ${opt('n', 4)}>4</option><option value="5" ${opt('n', 5)}>5 (couleur violette)</option></select></label></div>
  <div class="row"><label>Victoire de la voleuse <select data-opt="win" ${host ? '' : 'disabled'}><option value="weakest" ${opt('win', 'weakest')}>vs le gendarme le plus pauvre</option><option value="two" ${opt('win', 'two')}>vs les deux plus pauvres réunis</option></select></label>
  <label>Écart ≥ <input data-opt="margin" type="number" min="1" max="30" style="width:4.5em" value="${o.margin}" ${host ? '' : 'disabled'}></label></div>
  <div class="row"><label>Manches <select data-opt="rounds" ${host ? '' : 'disabled'}><option value="1" ${opt('rounds', 1)}>1 seule</option><option value="4" ${opt('rounds', 4)}>4 (2 pts voleuse / 1 pt gendarme, arrêt à 5 pts)</option></select></label></div>
  <div class="row"><label>Information visible pendant la partie <select data-opt="show" ${host ? '' : 'disabled'}><option value="plis" ${opt('show', 'plis')}>Nombre de plis de chaque joueur</option><option value="loupes" ${opt('show', 'loupes')}>Nombre de loupes de chaque joueur</option><option value="none" ${opt('show', 'none')}>Rien (à vous de compter)</option></select></label></div>
  <p class="muted">Règle : ${esc(winLabel(o))}.</p></div>
  <p class="err">${esc(S.err)}</p>
  ${host ? '<button data-act="start" style="font-size:1.2em">▶ Lancer la partie</button> <button class="sec" data-act="stats">📊 Statistiques</button>' : '<p class="muted">En attente du lancement par l\'hôte…</p>'}
  </div>`;
}
const POS = {
  4: { opp: { 1: [15, 52], 2: [50, 20], 3: [85, 52] }, slot: { 0: [50, 76], 1: [36, 54], 2: [50, 46], 3: [64, 54] } },
  5: { opp: { 1: [15, 58], 2: [31, 21], 3: [69, 21], 4: [85, 58] }, slot: { 0: [50, 76], 1: [34, 60], 2: [42, 46], 3: [58, 46], 4: [66, 60] } }
};
function pileHTML(n) {
  const k = Math.min(n, 9);
  let cards = '';
  for (let i = 0; i < k; i++) {
    const land = i % 2 === 1, jx = ((i * 37) % 7) - 3, jr = ((i * 53) % 9) - 4;
    cards += `<i class="pc" style="left:calc(50% + ${i * 1.6 + jx}px);top:calc(50% - ${i * 1.6}px);transform:translate(-50%,-50%) rotate(${(land ? 90 : 0) + jr}deg)"></i>`;
  }
  return `<span class="pile2${n ? '' : ' empty'}"><span class="pstack">${cards}</span><b>${n}</b><small>pli${n > 1 ? 's' : ''}</small></span>`;
}
const PACT_COL = ['#38e1ff', '#ff5fd2', '#ffb13b', '#8cff5a', '#b58cff', '#ff6b5a'];
function pactIdx(v, a, b) { const x = Math.min(a, b), y = Math.max(a, b); return v.pacts.findIndex(p => p[0] === x && p[1] === y); }
function drawOnes(v) {
  const tb = document.querySelector('.table'); if (!tb) return;
  const W = tb.clientWidth, H = tb.clientHeight, n = v.n, me = v.me, P = POS[n], rel = i => (i - me + n) % n;
  const pos = i => i === me ? [W * .5, H * .9] : [W * P.opp[rel(i)][0] / 100, H * P.opp[rel(i)][1] / 100];
  const cx = W / 2, cy = H * .5; let html = '';
  v.players.forEach((p, i) => {
    const list = p.onesTo || []; const [x, y] = pos(i);
    list.forEach((o, k) => {
      const [tx, ty] = pos(o.to);
      let dx = cx - x, dy = cy - y; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
      const dist = i === me ? 58 : Math.min(96, W * .15), sd = k * 20 - (list.length - 1) * 10;
      const px = x + dx * dist - dy * sd, py = y + dy * dist + dx * sd;
      const ang = Math.atan2(tx - x, -(ty - y)) * 180 / Math.PI;
      html += `<img class="onecard" src="img/cartes/${o.card}.webp" alt="1 → ${esc(v.players[o.to].name)}" title="Pacte vers ${esc(v.players[o.to].name)}" style="left:${px}px;top:${py}px;transform:translate(-50%,-50%) rotate(${ang}deg)">`;
    });
  });
  tb.insertAdjacentHTML('beforeend', html);
}
function flyTrick(v, ev, trick) {
  const tb = document.querySelector('.table'); if (!tb || !trick || !trick.length) return;
  const r = tb.getBoundingClientRect(), n = v.n, me = v.me, P = POS[n], rel = i => (i - me + n) % n;
  const tg = ev.recipient === me ? [50, 96] : P.opp[rel(ev.recipient)];
  const layer = document.createElement('div'); layer.className = 'flylayer'; document.body.appendChild(layer);
  const px = (x, y) => [r.left + r.width * x / 100, r.top + r.height * y / 100];
  const nm = i => i === me ? 'toi' : v.players[i].name;
  trick.forEach(t => {
    const [x, y] = px(...P.slot[rel(t.seat)]);
    const im = document.createElement('img'); im.src = 'img/cartes/' + t.card + '.webp'; im.className = 'fly' + (ev.gift ? ' glow' : '');
    im.style.left = x + 'px'; im.style.top = y + 'px'; layer.appendChild(im);
  });
  const go = () => { const [x, y] = px(...tg); layer.querySelectorAll('.fly').forEach((im, i) => { im.classList.remove('glow'); im.style.transitionDuration = ev.gift ? '1.4s' : '.7s'; im.style.left = (x + i * 4) + 'px'; im.style.top = y + 'px'; im.style.transform = 'translate(-50%,-50%) scale(.25) rotate(' + (i * 15 - 20) + 'deg)'; im.style.opacity = '.1'; }); };
  if (ev.gift) {
    const who = ev.winner === me ? 'Tu donnes' : esc(v.players[ev.winner].name) + ' donne';
    const to = ev.recipient === me ? 'à toi' : 'à ' + esc(v.players[ev.recipient].name);
    const t = document.createElement('div'); t.className = 'toast';
    t.innerHTML = '🤝 ' + who + ' le pli ' + to + ' !<br><small>(pacte des 1)' + (ev.sum ? ' · ' + ev.sum + ' 🔍' : '') + '</small>';
    document.body.appendChild(t); setTimeout(() => t.remove(), 4200);
    setTimeout(go, 1500); setTimeout(() => layer.remove(), 3200);
  } else { setTimeout(go, 150); setTimeout(() => layer.remove(), 1100); }
}
function gameHTML() {
  const v = S.view; if (!v) return '';
  const n = v.n, me = v.me, P = POS[n];
  const rel = i => (i - me + n) % n;
  const nm = i => esc(v.players[i].name);
  let opps = '';
  for (let i = 0; i < n; i++) {
    if (i === me) continue;
    const p = v.players[i], r = rel(i), [x, y] = P.opp[r];
    const cls = (v.phase === 'play' && v.turn === i) || (v.promptSeat === i) ? 'turn' : '';
    opps += `<div class="opp ${cls} ${v.winner === i && v.phase !== 'play' ? 'win' : ''}" style="left:${x}%;top:${y}%"><div class="nm">${esc(p.name)}${p.human ? '' : ' 🤖'}${p.conn ? '' : ' ⚠'}</div>
    <div>🂠 ${p.handCount} en main${p.loup != null ? ' · 🔍 ' + p.loup : ''}</div>${p.tricks != null ? pileHTML(p.tricks) : ''}
    <div>${p.muted ? '<span class="badge">🤐 muet</span>' : ''}${p.partners.map(q => `<span class="badge" style="background:${PACT_COL[Math.max(0, pactIdx(v, i, q)) % PACT_COL.length]};color:#111">⇄ ${nm(q)}</span>`).join('')}</div></div>`;
  }
  let slots = '';
  v.trick.forEach(t => { const [x, y] = P.slot[rel(t.seat)]; slots += `<div class="slot" style="left:${x}%;top:${y}%">${cardImg(t.card)}</div>`; });
  const mp = v.players[me];
  let status;
  if (v.phase === 'play') status = v.turn === me ? '<b style="color:#ffd24d">À toi de jouer !</b>' : `Au tour de ${nm(v.turn)}…`;
  else if (v.phase === 'trickEnd') status = `${nm(v.winner)} remporte le pli…`;
  else if (v.phase === 'prompt') status = v.prompt ? '<b style="color:#ffd24d">Une décision t\'attend</b>' : `${nm(v.promptSeat)} décide…`;
  else status = '';
  const myPartners = mp.partners.map(q => `<span class="badge" style="background:${PACT_COL[Math.max(0, pactIdx(v, me, q)) % PACT_COL.length]};color:#111">⇄ ${nm(q)}</span>`).join('');
  const role = v.isThief ? '🕵️ <b>Tu es la voleuse</b>' : '👮 Tu es gendarme';
  const lastLog = v.log.length ? esc(v.log[v.log.length - 1]) : '';
  const hand = v.hand.map(c => {
    const ok = v.legal.includes(c), cls = v.phase === 'play' && v.turn === me ? (ok ? 'ok' : 'no') : '';
    return `<div class="c ${cls} ${S.sel === c ? 'sel' : ''}" data-act="hand" data-card="${c}">${cardImg(c)}</div>`;
  }).join('');
  const privs = v.priv.slice(-2).map(t => `<div class="priv">🔒 ${esc(t)}</div>`).join('');
  return `<div id="game"><div class="top"><span>Manche ${v.round}${v.rounds > 1 ? '/' + v.rounds : ''} · pli ${Math.min(v.trickNo + 1, 9)}/9</span><span>${role} ${myPartners}${mp.loup != null ? ' · 🔍 ' + mp.loup : ''}</span>
  <span>${v.rounds > 1 ? 'Pts : ' + v.players.map(p => p.pts).join('-') : ''} <button class="sec" data-act="log" style="padding:.2em .6em">Journal</button> <button class="sec" data-act="rules" style="padding:.2em .6em">?</button></span></div>
  <div class="mid"><div class="table">${opps}${slots}</div><div class="side log"><b>Journal</b>${v.log.slice().reverse().map(t => `<div>${esc(t)}</div>`).join('')}</div></div>
  <div><div class="actions">${mp.tricks != null ? '<span class="mypile">' + pileHTML(mp.tricks) + '</span>' : ''}<span class="status">${status}</span>${S.sel && v.turn === me && v.phase === 'play' ? `<button data-act="play">Jouer ${esc(WD.label(S.sel))}</button>` : ''}<span class="muted">${lastLog}</span></div>${privs}<div class="hand">${hand}</div></div></div>
  ${S.err ? `<div class="modal" data-act="closeerr"><div class="box err">${esc(S.err)}</div></div>` : ''}${S.showLog ? logModal(v) : ''}${S.showRules ? rulesModal() : ''}${promptHTML(v)}${endHTML(v)}${revealHTML(v)}`;
}
function logModal(v) {
  return `<div class="modal"><div class="box"><b>Journal</b><div class="log" style="font-size:.85em">${v.log.slice().reverse().map(t => `<div>${esc(t)}</div>`).join('')}</div><div class="row"><button data-act="log">Fermer</button></div></div></div>`;
}
function rulesModal() {
  return `<div class="modal"><div class="box" style="font-size:.9em"><b>Rappel express</b><ul>
  <li>Une joueuse est <b>la voleuse</b> (carte 14), les autres sont gendarmes. Les loupes 🔍 des plis comptent.</li>
  <li>Il faut fournir la couleur demandée, ou jouer une carte sans couleur (spéciales, voleuse). Sans la couleur : libre. L'atout jaune bat les couleurs.</li>
  <li>La voleuse (14) emporte toujours le pli. Elle ne peut pas être jouée au dernier pli : avec 2 cartes en main, il faut la jouer. Le gendarme en civil (7,5) perd contre 8, 9 et atouts.</li>
  <li><b>Chien renifleur</b> : le vainqueur du pli montre une carte (la voleuse s'il l'a) à celui qui l'a joué, qui doit ensuite se taire 🤐.</li>
  <li><b>Bavure</b> : celui qui la joue peut donner une carte du pli à n'importe qui.</li>
  <li><b>Les 1</b> : on le garde devant soi et on pointe un joueur : pacte, vous pouvez vous donner vos plis.</li>
  <li>Victoire : ${esc(winLabel(S.view.opts))}.</li></ul><div class="row"><button data-act="rules">Fermer</button></div></div></div>`;
}
function promptHTML(v) {
  const p = v.prompt; if (!p) return '';
  const nm = i => esc(v.players[i].name) + (i === v.me ? ' (moi)' : '');
  const btns = list => list.map(i => `<button data-act="ans" data-to="${i}">${nm(i)}</button>`).join(' ');
  let body = '';
  if (p.k === 'bav') {
    body = `<b>Bavure</b> — donne une carte du pli à un joueur (loupes comprises).<div class="cardrow">${p.options.map(c => `<div class="c ${S.bavCard === c ? 'sel' : ''}" data-act="bavcard" data-card="${c}">${cardImg(c)}</div>`).join('')}</div>
    <div class="row">${S.bavCard ? 'À qui ? ' + v.players.map((_, i) => `<button data-act="bavto" data-to="${i}">${nm(i)}</button>`).join(' ') : '<span class="muted">Choisis d\'abord une carte.</span>'}</div>
    <div class="row"><button class="sec" data-act="bavnone">Ne rien donner</button></div>`;
  } else if (p.k === 'chien') {
    body = `<b>Chien renifleur</b> — montre secrètement une de tes cartes à ${nm(p.to)}.<div class="cardrow">${p.options.map(c => `<div class="c ${S.sel === c ? 'sel' : ''}" data-act="chiencard" data-card="${c}">${cardImg(c)}</div>`).join('')}</div>
    <div class="row"><button data-act="chiensend" ${S.sel ? '' : 'disabled'}>Montrer à ${nm(p.to)}</button></div>`;
  } else if (p.k === 'give') {
    body = `<b>Pacte</b> — tu remportes le pli. Le garder ou le donner ?<div class="row"><button data-act="ans" data-to="${v.me}">Le garder</button> ${btns(p.options)}</div>`;
  } else if (p.k === 'point') {
    body = `<b>Ton ${esc(WD.label(p.card))}</b> reste devant toi. Pointe un joueur pour former un pacte :<div class="row">${btns(p.options)}</div>`;
  }
  return `<div class="modal"><div class="box">${body}</div></div>`;
}
function revealHTML(v) {
  const r = v.reveal; if (!r) return '';
  return `<div class="modal" style="z-index:70"><div class="box" style="text-align:center"><b>🐕 Chien renifleur</b><p>${esc(r.from)} te montre cette carte :</p>
  <div class="cardrow big"><div>${cardImg(r.card)}</div></div>
  <p class="muted">Retiens-la bien : ensuite tu dois garder le silence 🤐</p>
  <button data-act="ack" style="font-size:1.1em">✔ J'ai bien vu la carte</button></div></div>`;
}
function endHTML(v) {
  if (v.phase !== 'roundEnd' && v.phase !== 'gameEnd') return '';
  const r = v.result, t = r.thief, nm = i => esc(v.players[i].name) + (i === v.me ? ' (toi)' : '');
  const gen = v.players.map((_, i) => i).filter(i => i !== t).sort((x, y) => r.loups[x] - r.loups[y] || x - y);
  const two = r.rule === 'two', poor = gen.slice(0, two ? 2 : 1), need = r.ref + r.margin;
  const max = Math.max(need, ...r.loups, 1);
  const bar = (i, cls, mark) => `<div class="br"><span class="bn">${nm(i)}</span><span class="bt"><span class="bf ${cls}" style="width:${100 * r.loups[i] / max}%"></span>${mark ? `<span class="mk" style="left:${100 * need / max}%"><em>il fallait ${need}</em></span>` : ''}</span><b>${r.loups[i]}</b></div>`;
  const sumTxt = poor.map(i => `${esc(v.players[i].name)} <b>${r.loups[i]}</b>`).join(' + ');
  const win = r.thiefWins;
  let h = `<div class="modal"><div class="box"><h2 style="margin-top:0">${win ? '🕵️ La voleuse s\'échappe !' : '👮 Les gendarmes l\'arrêtent !'}</h2>
  <div class="endblock"><div class="endtitle">🕵️ La voleuse : ${nm(t)}</div>${bar(t, 'th', true)}</div>
  <div class="endblock"><div class="endtitle">👮 Les gendarmes, du plus pauvre au plus riche</div>
  ${gen.map(i => bar(i, poor.includes(i) ? 'poor' : 'g', false)).join('')}
  <div class="muted" style="margin-top:4px">${two ? 'En rouge : les deux plus pauvres, comptés ensemble.' : 'En rouge : le gendarme le plus pauvre.'}</div></div>
  <div class="calc ${win ? 'win' : 'lose'}">${sumTxt}${two ? ' = <b>' + r.ref + '</b>' : ''} <span class="muted">(référence)</span> + écart ${r.margin} = <b>${need}</b> requis<br>
  La voleuse a <b>${r.loups[t]}</b> ${win ? '≥' : '<'} ${need} → <b>${win ? 'la voleuse gagne' : 'les gendarmes gagnent'}</b></div>`;
  if (v.rounds > 1) h += `<table class="sc"><tr><th></th><th>Pts</th><th>Total loupes</th></tr>${v.players.map((p, i) => `<tr><td>${nm(i)}</td><td>${p.pts}</td><td>${p.totLoup}</td></tr>`).join('')}</table>`;
  if (v.phase === 'gameEnd') {
    h += `<h3>🏆 ${v.rounds > 1 ? 'Vainqueur' : 'Résultat'} : ${v.winners.map(i => esc(v.players[i].name)).join(' et ')}</h3>`;
    h += S.isHost ? '<div class="row"><button data-act="again">Rejouer (retour salle d\'attente)</button></div>' : '<p class="muted">L\'hôte peut relancer une partie.</p>';
  } else h += S.isHost ? '<div class="row"><button data-act="next">Manche suivante</button></div>' : '<p class="muted">En attente de l\'hôte…</p>';
  return h + '</div></div>';
}

/* ================= ÉVÉNEMENTS ================= */
$app.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, v = S.view;
  const name = () => { const x = document.getElementById('name'); S.name = (x && x.value.trim()) || S.name || 'Joueur'; store.wdName = S.name; return S.name; };
  if (a === 'create' || a === 'solo') { e.preventDefault(); startHost(name(), a === 'solo'); return; }
  if (a === 'join') { const c = document.getElementById('code').value.trim().toUpperCase(); if (c.length < 4) { S.err = 'Entre le code de la partie.'; return render(); } S.joinCode = c; joinGame(c, name()); return; }
  if (a === 'copy') { const L = S.lobby; try { navigator.clipboard.writeText(location.origin + location.pathname + '?join=' + L.code); S.err = ''; el.textContent = 'Copié ✓'; } catch (x) {} return; }
  if (a === 'kick') { e.preventDefault(); act({ t: 'kick', i: +el.dataset.i }); return; }
  if (a === 'start') return act({ t: 'start' });
  if (a === 'stats') { e.preventDefault(); S.showStats = !S.showStats; S.stReset = false; return render(); }
  if (a === 'statsreset') { if (!S.stReset) { S.stReset = true; return render(); } store.wdStats = '[]'; S.stReset = false; return render(); }
  if (a === 'log') { S.showLog = !S.showLog; return render(); }
  if (a === 'rules') { S.showRules = !S.showRules; return render(); }
  if (a === 'closeerr') { S.err = ''; return render(); }
  if (!v) return;
  if (a === 'hand') {
    if (v.phase !== 'play' || v.turn !== v.me) return;
    const c = el.dataset.card; if (!v.legal.includes(c)) { S.err = 'Tu dois fournir la couleur demandée (ou jouer une carte sans couleur).'; render(); setTimeout(() => { S.err = ''; render(); }, 1800); return; }
    if (S.sel === c) { S.sel = null; return act({ t: 'play', card: c }); }
    S.sel = c; return render();
  }
  if (a === 'play') { const c = S.sel; S.sel = null; return act({ t: 'play', card: c }); }
  if (a === 'ack') return act({ t: 'ack' });
  if (a === 'next') return act({ t: 'next' });
  if (a === 'again') return act({ t: 'again' });
  if (a === 'ans') return act({ t: 'ans', d: { to: +el.dataset.to } });
  if (a === 'bavcard') { S.bavCard = el.dataset.card; return render(); }
  if (a === 'bavto') { const c = S.bavCard; S.bavCard = null; return act({ t: 'ans', d: { card: c, to: +el.dataset.to } }); }
  if (a === 'bavnone') { S.bavCard = null; return act({ t: 'ans', d: { card: null } }); }
  if (a === 'chiencard') { S.sel = el.dataset.card; return render(); }
  if (a === 'chiensend') { const c = S.sel; S.sel = null; return act({ t: 'ans', d: { card: c } }); }
});
$app.addEventListener('change', e => {
  const st = e.target.closest('[data-stat]'); if (st) { S.stF = S.stF || { n: 0, h: 2 }; S.stF[st.dataset.stat] = +st.value; return render(); }
  const el = e.target.closest('[data-opt]'); if (!el || !S.isHost) return;
  const k = el.dataset.opt; let val = el.type === 'checkbox' ? el.checked : el.value;
  const o = { [k]: (k === 'win' || k === 'show') ? val : +val };
  if (k === 'win') o.margin = val === 'two' ? 5 : 4;
  act({ t: 'opts', opts: o });
});
$app.addEventListener('mouseover', e => {
  const im = e.target.closest('[data-card]'); if (!im || !im.dataset.card || im.tagName !== 'IMG') return;
  $zimg.src = 'img/cartes/' + im.dataset.card + '.webp'; $zoom.classList.add('on');
});
$app.addEventListener('mouseout', e => { if (e.target.closest('[data-card]')) $zoom.classList.remove('on'); });

let rsz; window.addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(() => { if (S.screen === 'game') render(); }, 150); });
window.WDApp = { S, get H() { return H; }, push: () => pushState() };
render();
if (S.joinCode && sstore.wdAuto === S.joinCode && S.name) { joinGame(S.joinCode, S.name); }
window.addEventListener('beforeunload', () => { if (C && S.screen !== 'home') sstore.wdAuto = C.code; });
})();
