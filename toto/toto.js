/* POOL LIVE TOTO: separate feature layer; the existing Vue/Karroesel engine is untouched. */
const TOTO_SDK = 'https://www.gstatic.com/firebasejs/13.1.0/';
const TOTO_PUBLIC = /kijken/i.test(location.pathname);
const totoScriptOptions = document.querySelector?.('script[data-pool-toto]')?.dataset || {};
const privateTestId = TOTO_PUBLIC ? new URLSearchParams(location.search).get('totoProef') : null;
let totoFirebase = null;
let totoConfigCache = null;
let totoNavId = '';
let totoNavCheck = 0;
let totoNavVisible = false;
let totoTournamentCache = null;
let totoParticipantCache = null;
let totoSubmitted = {};
let totoDayFocus = null;
let totoDraft = {};
let totoTab = 'openstaand';
let totoRankMode = 'algemeen';
let unsubscribeLeaderboard = null;
let stopWatchingToto = null;
let totoOpener = null;
const closedTotoPredictions = new Map();
let totoPopularity = {};
const totoDraftTimers = {};
const totoDraftWrites = {};
const totoReminded = new Set();
const totoJoinNoticesSeen = new Set();
const totoJoinedTournaments = new Set();
let totoJoinNotice = null;
let totoJoinChecking = false;
const totoRunStages = [
  { key: 'semifinalists', count: 10, label: 'Halvefinalisten', singular: 'halvefinalist', points: 5 },
  { key: 'finalists', count: 5, label: 'Finalisten', singular: 'finalist', points: 5 },
  { key: 'winner', count: 1, label: 'Winnaar', singular: 'winnaar', points: 10 }
];

const $t = (selector, root = document) => root.querySelector(selector);
const escToto = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const textToto = value => String(value ?? '').trim();
const isValidTotoId = value => /^[A-Za-z0-9_-]{1,120}$/.test(textToto(value));

function totoId() {
  if (privateTestId !== null) return privateTestId;
  return textToto(window.__pool?.T?.id || window.POOL_ONLINE?.state?.remoteId || new URLSearchParams(location.search).get('toernooi') || '');
}
function onlineConfig() { return window.POOL_ONLINE_CONFIG || {}; }
async function firebaseToto() {
  if (totoFirebase) return totoFirebase;
  const cfg = onlineConfig().firebase || {};
  const [{ initializeApp, getApps }, authSdk, firestoreSdk, functionsSdk] = await Promise.all([
    import(TOTO_SDK + 'firebase-app.js'), import(TOTO_SDK + 'firebase-auth.js'),
    import(TOTO_SDK + 'firebase-firestore.js'), import(TOTO_SDK + 'firebase-functions.js')
  ]);
  const app = getApps().find(item => item.options?.projectId === cfg.projectId) || initializeApp(cfg, 'pool-live-toto');
  const auth = authSdk.getAuth(app);
  const db = firestoreSdk.getFirestore(app);
  const functions = functionsSdk.getFunctions(app, onlineConfig().messaging?.region || 'europe-west1');
  totoFirebase = { app, auth, db, functions, ...authSdk, ...firestoreSdk, ...functionsSdk };
  return totoFirebase;
}
async function callable(name, data) {
  const expectedResetEpoch = totoConfigCache?.resetEpoch ?? 0;
  const fb = await firebaseToto();
  const options = name === 'totoResetTournament' ? { timeout: 125000 } : undefined;
  return (await fb.httpsCallable(fb.functions, name, options)({
    expectedResetEpoch, ...data
  })).data;
}
async function ensureAnonymous() {
  const fb = await firebaseToto();
  if (!fb.auth.currentUser) await fb.signInAnonymously(fb.auth);
  return fb.auth.currentUser;
}
function isAdminPage() { return !TOTO_PUBLIC; }
function defaultPoints() { return { winner: 2, exactScore: 1, breakRun: 2, advancer: 4, poolWinner: 6, tournamentWinner: 25 }; }
function defaultSettings() {
  return {
    prediction: { winner: true, exactScore: false, breakRun: false },
    pool: { winner: true, advancers: true },
    points: defaultPoints(),
    visibility: { predictions: 'after-day-close', bonus: 'after-tournament' },
    lock: { match: 'day-start', pool: 'first-pool-match' },
    noWinPercentage: true, noTv: true, allowOwnMatches: true,
    incompleteAllowed: true, draftAutoSubmit: true, liveLeaderboard: true
  };
}
const TOTO_BONUS_LIBRARY = [
  { id: 'most-break-run', text: 'Wie maakt de meeste Break & Runs?', metric: 'breakRuns', options: ['Niemand'] },
  { id: 'most-match-wins', text: 'Wie wint de meeste wedstrijden?', metric: 'matchWins', options: ['Niemand'] }
];
function newConfig(tournament) {
  const days = [];
  const rounds = tournament?.rondes || {};
  Object.entries(rounds).forEach(([roundKey, round]) => {
    (round?.poules || []).forEach(pool => {
      const day = { id: `${roundKey}-${pool.nr}`, label: `${roundKey} · Poule ${pool.nr}`, roundKey, pool: pool.nr, locked: false, started: false, players: (pool.spelers || []).map(String), matches: [] };
      (pool.schema || []).forEach((game, index) => {
        if (!game?.a || !game?.b) return;
        day.matches.push({ id: `${roundKey}-${pool.nr}-${game.nr || index + 1}`, a: String(game.a), b: String(game.b), pool: pool.nr, round: roundKey, result: game.w ? { winner: String(game.w), frame: Number(game.t || 0) } : null });
      });
      day.locked = day.matches.some(match => match.result?.winner);
      day.started = day.locked;
      if (day.matches.length) days.push(day);
    });
  });
  return {
    tournamentId: String(tournament?.id || totoId()),
    locatieId: String(tournament?.locatieId || ''), active: false, published: false,
    prizesEnabled: true,
    showJoinNotice: false,
    predictionMode: 'matches',
    title: 'POOL LIVE TOTO', version: 1, settings: defaultSettings(),
    days, bonusQuestions: [], rulesText: 'De TOTO-regels staan in deze informatieknop en zijn gebaseerd op de instellingen van dit toernooi.'
  };
}
async function loadTournamentForToto() {
  const id = totoId();
  if (!id) return null;
  if (totoTournamentCache?.id === id) return totoTournamentCache;
  if (window.__pool?.T?.id === id) return (totoTournamentCache = window.__pool.T);
  if (window.POOL_ONLINE?.loadTournament) {
    try { return (totoTournamentCache = await window.POOL_ONLINE.loadTournament(id, { public: TOTO_PUBLIC })); } catch (_) {}
  }
  return null;
}
async function loadTotoConfig() {
  const id = totoId();
  if (!isValidTotoId(id)) return null;
  const fb = await firebaseToto();
  const snap = await fb.getDoc(fb.doc(fb.db, 'totoConfigs', id));
  if (id !== totoId()) return null;
  totoConfigCache = snap.exists() ? snap.data() : null;
  return totoConfigCache;
}
async function loadParticipant() {
  const id = totoId();
  const fb = await firebaseToto();
  const user = fb.auth.currentUser;
  if (!user || user.isAnonymous) return null;
  const { participant, predictions = [] } = await callable('totoGetParticipant', { tournamentId: id, includePredictions: true });
  if (id !== totoId() || user.uid !== fb.auth.currentUser?.uid) return null;
  totoParticipantCache = participant;
  totoSubmitted = Object.fromEntries(predictions.map(item => [item.dayKey, item]));
  return totoParticipantCache;
}
async function loadUnreadNotifications() {
  const fb = await firebaseToto(), user = fb.auth.currentUser;
  if (!user || user.isAnonymous) return [];
  const snap = await fb.getDocs(fb.query(fb.collection(fb.db, 'totoNotifications'), fb.where('tournamentId', '==', totoId()), fb.where('uid', '==', user.uid), fb.where('unread', '==', true)));
  return snap.docs.map(doc => doc.data());
}
async function loadPopularity() {
  const fb = await firebaseToto();
  const snap = await fb.getDocs(fb.query(fb.collection(fb.db, 'totoPublicPredictionStats'), fb.where('tournamentId', '==', totoId())));
  totoPopularity = Object.fromEntries(snap.docs.map(doc => { const data = doc.data(); return [`${data.dayKey}_${data.matchId}`, data]; }));
}
function addTotoStyles() {
  if ($t('#pool-live-toto-styles')) return;
  const style = document.createElement('style'); style.id = 'pool-live-toto-styles';
  style.textContent = `
    #pool-live-toto-modal{position:fixed;inset:0;z-index:2147482500;background:#100b18cc;display:flex;align-items:center;justify-content:center;padding:12px;font-family:system-ui,sans-serif;color:#f8f2ff}
    .toto-card{width:min(980px,100%);max-height:min(94vh,900px);overflow:auto;background:linear-gradient(145deg,#21172c,#14111d);border:1px solid #d5a84c;border-radius:20px;box-shadow:0 20px 70px #000a}.toto-head{padding:18px 20px;border-bottom:1px solid #ffffff20;display:flex;gap:14px;align-items:center;justify-content:space-between}.toto-head h2{margin:0;color:#ffe4a0}.toto-close{border:0;background:#ffffff16;color:#fff;border-radius:9px;padding:8px 12px;font-size:18px;cursor:pointer}.toto-body{padding:18px 20px}.toto-tabs{display:flex;gap:7px;overflow:auto;margin-bottom:16px}.toto-tab,.toto-btn{border:1px solid #d5a84c66;background:#ffffff10;color:#fff;border-radius:9px;padding:9px 12px;cursor:pointer;font-weight:700}.toto-tab.active,.toto-btn.primary{background:#a86f1d;color:#fff2c7;border-color:#e5c16b}.toto-btn:disabled{opacity:.5;cursor:not-allowed}.toto-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px}.toto-section{border:1px solid #ffffff1e;border-radius:13px;padding:14px;background:#ffffff08;margin-bottom:13px}.toto-section h3{margin:0 0 10px;color:#ffe1a0}.toto-match{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center;border-top:1px solid #ffffff16;padding:10px 0}.toto-match:first-child{border-top:0}.toto-team{border:1px solid #ffffff25;background:#fff1;border-radius:8px;padding:9px;text-align:left;color:#fff;cursor:pointer}.toto-team.selected{border-color:#e5c16b;background:#a86f1d;color:#fff6d5}.toto-small{font-size:12px;color:#cfc5d7}.toto-input,.toto-select{width:100%;box-sizing:border-box;background:#0e0b14;color:#fff;border:1px solid #ffffff35;border-radius:8px;padding:9px}.toto-label{display:block;font-size:13px;color:#e5d7bc;margin:8px 0 4px}.toto-status{padding:9px 11px;border-radius:8px;background:#ffffff0d;color:#dfd4e5;margin:8px 0}.toto-good{color:#8ee2a5}.toto-warn{color:#ffd27a}.toto-bad{color:#ff9b9b}.toto-rank{display:grid;grid-template-columns:42px 1fr auto auto;gap:10px;padding:9px;border-bottom:1px solid #ffffff16}.toto-float-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.toto-admin-step{border-left:3px solid #d5a84c;padding-left:13px;margin:14px 0}.toto-check{display:flex;gap:8px;align-items:center;margin:8px 0}.toto-check input{accent-color:#d5a84c}@media(max-width:600px){#pool-live-toto-button{right:10px;bottom:54px}.toto-body{padding:13px}.toto-match{grid-template-columns:1fr}.toto-match>span{display:none}}
    #pool-live-toto-modal .toto-input,#pool-live-toto-modal .toto-select{background:#0e0b14 !important;color:#fff !important;border-color:#ffffff55 !important;opacity:1}.toto-input::selection,.toto-select::selection{background:#a86f1d;color:#fff}
    #pool-live-toto-modal .toto-rank{grid-template-columns:32px minmax(0,1fr) auto}
    #pool-live-toto-modal .toto-day-fields{border:0;padding:0;margin:0;min-inline-size:0}
    #pool-live-toto-modal .toto-day-fields:disabled :is(button,input,select){cursor:default}
    #pool-live-toto-modal [hidden]{display:none!important}
    #pool-live-toto-modal .toto-match{display:block;padding:6px 0}
    .toto-match-line{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:6px}
    .toto-match-line.scored{grid-template-columns:minmax(0,1fr) auto minmax(0,1fr) auto}
    #pool-live-toto-modal .toto-match-line .toto-team{box-sizing:border-box;min-width:0;padding:6px 7px;line-height:1.2;font-size:13px;overflow-wrap:anywhere}
    #pool-live-toto-modal .toto-match-line .toto-team[disabled]{opacity:1}
    .toto-match-points{min-width:3.1em;text-align:right;font-size:13px;font-weight:800;white-space:nowrap;font-variant-numeric:tabular-nums}
    .toto-match-extras{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;padding:4px 0 0;font-size:12px}
    #pool-live-toto-modal .toto-match-extras input[type=number]{width:3.5em;padding:3px 4px}
    .toto-exact-score{display:inline-flex;align-items:center;gap:4px}
    .toto-reminder{width:min(360px,calc(100% - 32px));box-sizing:border-box;border:1px solid #d5a84c;border-radius:12px;padding:18px;background:#21172c;color:#f8f2ff}
    .toto-reminder::backdrop{background:#100b18b3}
    .toto-reminder h3{margin:0;color:#ffe1a0}
    #pool-live-toto-modal .toto-match-extras .toto-check{margin:0}
    #pool-live-toto-modal .toto-day-heading{margin-bottom:5px}
    #pool-live-toto-modal .toto-day-info{margin:5px 0}
  `; document.head.appendChild(style);
}
function showModal(html) {
  const previous = $t('#pool-live-toto-modal');
  const opener = previous ? totoOpener : document.activeElement;
  closeToto();
  totoOpener = opener;
  const el = document.createElement('div');
  el.id = 'pool-live-toto-modal';
  el.innerHTML = `<div class="toto-card" role="dialog" aria-modal="true" aria-labelledby="toto-modal-title">${html}</div>`;
  el.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeToto();
    } else if (event.key === 'Tab') {
      const focusable = [...el.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')]
        .filter(control => control.getClientRects().length);
      const first = focusable[0], last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  });
  document.body.appendChild(el);
  $t('[data-toto-close]', el)?.focus();
  return el;
}
function stopLeaderboard() {
  unsubscribeLeaderboard?.();
  unsubscribeLeaderboard = null;
}
function closeToto() {
  stopLeaderboard();
  stopWatchingToto?.();
  stopWatchingToto = null;
  const modal = $t('#pool-live-toto-modal');
  if (!modal) return;
  modal.remove();
  if (totoOpener?.isConnected) totoOpener.focus();
  totoOpener = null;
}
function modalShell(title, body) { return `<div class="toto-head"><h2 id="toto-modal-title">🎱 ${escToto(title)}</h2><button type="button" class="toto-close" data-toto-close aria-label="TOTO sluiten">×</button></div><div class="toto-body">${body}</div>`; }
function authBody() {
  return `<div class="toto-section"><h3>Meedoen met POOL LIVE TOTO</h3><p>Log in met Google of ontvang een eenmalige inloglink per e-mail. Er is geen wachtwoord nodig.</p><div class="toto-float-actions"><button class="toto-btn primary" data-toto-google>Inloggen met Google</button></div><label class="toto-label">E-mailadres</label><input class="toto-input" type="email" id="toto-email" placeholder="naam@voorbeeld.nl"><div class="toto-float-actions"><button class="toto-btn" data-toto-email>Stuur inloglink</button></div><p class="toto-small">Je voorspellingen worden aan je account gekoppeld en synchroniseren op meerdere apparaten.</p></div>`;
}
function nicknameBody() {
  return `<div class="toto-section"><h3>Kies je nickname</h3><p>De nickname is uniek en blijft wijzigbaar tot aanvang van de eerste wedstrijd.</p><label class="toto-label">Nickname</label><input class="toto-input" id="toto-nickname" maxlength="32" placeholder="Bijvoorbeeld: De Bandstoot">${renderRules()}<label class="toto-check"><input type="checkbox" id="toto-rules-ok"> Ik heb de TOTO-spelregels gelezen en ga ermee akkoord.</label><div class="toto-float-actions"><button class="toto-btn primary" data-toto-register>Deelnemen</button></div></div>`;
}
function tabsBody() {
  return `<div class="toto-tabs">${[['openstaand','Openstaand'],['voorspellen','Voorspellen'],...(usesTotoRun() ? [['toernooi','Toernooi']] : (totoConfigCache?.bonusQuestions?.length ? [['bonus','Bonus']] : [])),['klassement','Klassement'],['regels','Spelregels']].map(([key,label]) => `<button class="toto-tab ${totoTab === key ? 'active' : ''}" data-toto-tab="${key}">${label}</button>`).join('')}</div>`;
}
function participantName(uid) { return `Speler ${String(uid || '').slice(-5)}`; }
function dayLocked(day) { return day?.locked || (day?.lockAt && Date.parse(day.lockAt) <= Date.now()); }
function usesPoolOrder() { return totoConfigCache?.predictionMode === 'poolOrder'; }
function usesTotoRun() { return totoConfigCache?.predictionMode === 'tournamentRun'; }
function totoRunClosed(config = totoConfigCache) {
  return !!(config?.run?.locked || Date.parse(config?.run?.lockAt) <= Date.now());
}
function totoRunPoints(config, stage) { return config?.runPoints?.[stage.key] ?? stage.points; }
function bonusClosed() {
  const config = totoConfigCache;
  return !!(config?.bonusLocked || (config?.bonusLockAt
    ? Date.parse(config.bonusLockAt) <= Date.now()
    : (config?.days || []).some(dayLocked)));
}
function matchName(id, tournament) {
  const player = tournament?.spelers?.find(item => String(item.id) === String(id));
  return player?.naam || String(id || 'Onbekend');
}
function getDayDraft(day) {
  if (!totoDraft[day.id]) totoDraft[day.id] = { predictions: {}, poolPredictions: {}, bonusAnswers: {}, confirmed: false };
  return totoDraft[day.id];
}
function shownDayPrediction(day) {
  if (!dayLocked(day)) return getDayDraft(day);
  const saved = closedTotoPredictions.get(day.id);
  return { predictions: saved?.predictions || {}, poolPredictions: saved?.poolPredictions || {}, poolOrder: saved?.poolOrder || [] };
}
function canEditTotoDay(day) {
  return !!day && !dayLocked(day);
}
function totoLocalDraftKey(uid) {
  const epoch = totoConfigCache?.resetEpoch ?? 0;
  return `pool-live-toto-draft:${totoId()}:${uid}${epoch > 0 ? ':' + epoch : ''}`;
}
function saveLocalDraft() {
  const fb = totoFirebase; const user = fb?.auth?.currentUser; if (!user) return;
  localStorage.setItem(totoLocalDraftKey(user.uid), JSON.stringify({ savedAt: new Date().toISOString(), data: totoDraft }));
}
function queueServerDraft(day) {
  if (!canEditTotoDay(day)) return;
  const tournamentId = totoId();
  const expectedResetEpoch = totoConfigCache?.resetEpoch ?? 0;
  clearTimeout(totoDraftTimers[day.id]);
  totoDraftTimers[day.id] = setTimeout(async () => {
    if (tournamentId !== totoId() || expectedResetEpoch !== (totoConfigCache?.resetEpoch ?? 0)
      || !canEditTotoDay(totoConfigCache?.days?.find(item => item.id === day.id))) return;
    const draft = getDayDraft(day);
    const entry = structuredClone({ tournamentId, expectedResetEpoch, dayKey: day.id, predictions: draft.predictions,
      poolPredictions: draft.poolPredictions, bonusAnswers: draft.bonusAnswers,
      confirmed: false, clientSavedAt: new Date().toISOString() });
    const write = Promise.allSettled([totoDraftWrites[day.id]]).then(() => callable('totoSavePrediction', entry));
    totoDraftWrites[day.id] = write;
    try { await write; }
    catch (_) {
      if (tournamentId === totoId() && expectedResetEpoch === (totoConfigCache?.resetEpoch ?? 0)) saveLocalDraft();
    }
    finally { if (totoDraftWrites[day.id] === write) delete totoDraftWrites[day.id]; }
  }, 700);
}
function loadLocalDraft() {
  const fb = totoFirebase; const user = fb?.auth?.currentUser; if (!user) return;
  try { const raw = JSON.parse(localStorage.getItem(totoLocalDraftKey(user.uid)) || '{}'); totoDraft = raw.data || {}; } catch (_) { totoDraft = {}; }
  for (const [id, saved] of Object.entries(totoSubmitted)) {
    if (!totoDraft[id] || totoDraft[id].confirmed) {
      totoDraft[id] = {
        predictions: saved.predictions || {}, poolPredictions: saved.poolPredictions || {},
        bonusAnswers: saved.bonusAnswers || {}, poolOrder: saved.poolOrder || [], runChoices: saved.runChoices, confirmed: !!saved.confirmed
      };
    }
  }
}
function earnedMatchPoints(prediction, result, settings) {
  if (!result?.winner || result.walkover) return 0;
  const points = { ...defaultPoints(), ...settings?.points };
  let earned = 0;
  if (prediction.winner === result.winner) earned += Number(points.winner) || 0;
  if (settings?.prediction?.exactScore && Number.isInteger(prediction.scoreA) && Number.isInteger(prediction.scoreB)
    && prediction.scoreA === result.scoreA && prediction.scoreB === result.scoreB) earned += Number(points.exactScore) || 0;
  if (settings?.prediction?.breakRun && typeof prediction.breakRun === 'boolean'
    && prediction.breakRun === result.breakRun) earned += Number(points.breakRun) || 0;
  return earned;
}
function renderMatch(day, match, tournament) {
  const draft = shownDayPrediction(day);
  const pred = draft.predictions[match.id] || {};
  const settings = totoConfigCache?.settings;
  const locked = dayLocked(day);
  const result = match.result;
  const scored = locked && !!result?.winner;
  const matchId = escToto(match.id);
  const a = matchName(match.a, tournament), b = matchName(match.b, tournament);
  const team = (id, name) => {
    const chosen = pred.winner === String(id);
    return `<button type="button" class="toto-team ${chosen ? 'selected' : ''}" aria-pressed="${chosen}"
      data-pick-winner="${matchId}" data-value="${escToto(id)}">${escToto(name)}</button>`;
  };
  const earned = scored ? earnedMatchPoints(pred, result, settings) : 0;
  const scoreLabel = result?.walkover ? 'Geen punten bij walk-over' : `${earned} verdiende TOTO-punten`;
  const badge = scored ? `<span class="toto-match-points ${earned > 0 ? 'toto-good' : 'toto-small'}"
    aria-label="${scoreLabel}" title="${scoreLabel}">${earned > 0 ? '+' : ''}${earned} pt</span>` : '';
  const exact = settings?.prediction?.exactScore
    ? `<span class="toto-exact-score"><span>Exacte score</span>
      <input class="toto-input" aria-label="Score voor ${escToto(a)}" data-score="${matchId}" data-side="a"
        type="number" min="0" max="99" inputmode="numeric" value="${Number.isInteger(pred.scoreA) ? pred.scoreA : ''}">
      <span>–</span>
      <input class="toto-input" aria-label="Score voor ${escToto(b)}" data-score="${matchId}" data-side="b"
        type="number" min="0" max="99" inputmode="numeric" value="${Number.isInteger(pred.scoreB) ? pred.scoreB : ''}"></span>` : '';
  const breaks = settings?.prediction?.breakRun
    ? `<label class="toto-check"><input type="checkbox" data-break="${matchId}" ${pred.breakRun ? 'checked' : ''}> Break &amp; Run</label>` : '';
  const popularity = locked ? totoPopularity[`${day.id}_${match.id}`] : null;
  const popularText = popularity?.total ? `<span class="toto-small">Publieksfavoriet: ${Object.entries(popularity.percentages || {})
    .map(([id, percent]) => `${escToto(matchName(id, tournament))} ${Number(percent) || 0}% (${Number(popularity.choices?.[id]) || 0})`).join(' · ')}</span>` : '';
  return `<div class="toto-match" data-match="${matchId}">
    <div class="toto-match-line ${scored ? 'scored' : ''}">${team(match.a, a)}<span class="toto-small">VS</span>${team(match.b, b)}${badge}</div>
    ${exact || breaks || popularText ? `<div class="toto-match-extras">${exact}${breaks}${popularText}</div>` : ''}
  </div>`;
}
function renderPoolOrder(day, tournament, guess) {
  const actual = day.poolOrderResult || [];
  const picked = guess.poolOrder || [];
  const points = totoConfigCache.settings?.points?.poolPosition ?? 1;
  return (day.players || []).map((_, index) => {
    const options = day.players.map(id => {
      const selected = id === picked[index];
      const taken = picked.some((choice, other) => other !== index && choice === id);
      return `<option value="${escToto(id)}" ${selected ? 'selected' : ''} ${!selected && taken ? 'disabled' : ''}>${escToto(matchName(id, tournament))}</option>`;
    }).join('');
    const outcome = actual[index] ? `<span class="toto-small">Eindstand: ${escToto(matchName(actual[index], tournament))}${picked[index] === actual[index] ? ` · +${Number(points)} pt` : ''}</span>` : '';
    return `<label class="toto-label">Plaats ${index + 1}<select class="toto-select" data-pool-place="${index}"><option value="">— kies —</option>${options}</select>${outcome}</label>`;
  }).join('');
}
function renderPredictions(tournament, onlyOpen = false, focus = null) {
  const filter = focus ? '<button type="button" class="toto-btn" data-toto-all-days>Alle gelote speeldagen</button>' : '';
  const days = (totoConfigCache?.days || []).filter(day => (!onlyOpen || !dayLocked(day)) && (!focus || day.id === focus));
  const plan = tournament?.plan?.dagen || [];
  const positions = new Map(plan.map((day, index) => [`${day.ronde}-${day.poule}`, index]));
  days.sort((a, b) => (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity));
  if (!days.length) return `<div class="toto-status">Er zijn nog geen openstaande voorspellingen.</div>`;
  return filter + days.map(day => {
    const draft = shownDayPrediction(day), players = day.players || [];
    const locked = dayLocked(day);
    const saved = closedTotoPredictions.get(day.id);
    const lockedText = saved ? 'Voorspellen is gesloten. Dit zijn je opgeslagen voorspellingen.'
      : closedTotoPredictions.has(day.id) ? 'Gesloten. Geen opgeslagen voorspelling beschikbaar.'
      : 'Gesloten. Opgeslagen voorspelling laden…';
    const poolBlock = usesTotoRun() ? renderTotoRunAdvancers(day, tournament, draft) : (totoConfigCache.settings?.pool?.winner !== false || totoConfigCache.settings?.pool?.advancers !== false) && players.length ? `<div class="toto-section"><h3>Poulevoorspellingen</h3>${totoConfigCache.settings?.pool?.winner !== false ? `<label class="toto-label">Poulewinnaar<select class="toto-select" data-pool="${escToto(day.id)}:winner"><option value="">— kies —</option>${players.map(id => `<option value="${escToto(id)}" ${draft.poolPredictions[`${day.id}:winner`] === id ? 'selected' : ''}>${escToto(matchName(id, tournament))}</option>`).join('')}</select></label>` : ''}${totoConfigCache.settings?.pool?.advancers !== false ? ['1','2'].map(slot => `<label class="toto-label">Doorganger ${slot}<select class="toto-select" data-pool="${escToto(day.id)}:advancer${slot}"><option value="">— kies —</option>${players.map(id => `<option value="${escToto(id)}" ${draft.poolPredictions[`${day.id}:advancer${slot}`] === id ? 'selected' : ''}>${escToto(matchName(id, tournament))}</option>`).join('')}</select></label>`).join('') : ''}</div>` : '';
    const poolOrder = usesPoolOrder();
    const fields = poolOrder ? renderPoolOrder(day, tournament, draft)
      : (day.matches || []).map(match => renderMatch(day, match, tournament)).join('') + poolBlock;
    const openText = poolOrder ? 'Voorspel de volledige eindstand. Kies iedere speler of elk koppel één keer.'
      : 'Je kunt bevestigen met ontbrekende voorspellingen; niet ingevulde wedstrijden leveren geen punten op.';
    return `<div class="toto-section"><h3 class="toto-day-heading" id="toto-day-${escToto(day.id)}">${escToto(day.label || day.id)} ${locked ? '🔒' : ''}</h3><p class="toto-day-info ${locked ? 'toto-status toto-warn' : 'toto-small'}">${locked ? lockedText : openText}</p><fieldset class="toto-day-fields" aria-labelledby="toto-day-${escToto(day.id)}" data-toto-day="${escToto(day.id)}" ${locked ? 'disabled' : ''}>${fields}${locked || onlyOpen ? '' : `<div class="toto-float-actions"><button class="toto-btn primary" data-toto-save-day="${escToto(day.id)}">${poolOrder ? 'Poulevoorspelling bevestigen' : 'Concept opslaan en speeldag bevestigen'}</button></div>`}</fieldset></div>`;
  }).join('');
}
function renderTotoRunAdvancers(day, tournament, draft) {
  const values = draft.poolPredictions;
  const keys = Array.from({ length: day.advancerSlots || 2 }, (_, index) => `${day.id}:advancer${index + 1}`);
  const official = totoConfigCache.run?.results?.pools?.[day.id] || [];
  const count = new Set(keys.map(key => values[key]).filter(id => official.includes(id))).size;
  const points = count * (totoConfigCache.settings?.points?.advancer ?? 1);
  return `<div class="toto-section"><h3>Doorgangers</h3><p class="toto-small">De volgorde maakt niet uit.${keys.length === 3 ? ' Je mag een derde mogelijke doorganger kiezen.' : ''}</p>
    ${keys.map((key, index) => `<label class="toto-label">Doorganger ${index + 1}<select class="toto-select" data-pool="${escToto(key)}"><option value="">— kies —</option>${(day.players || []).map(id => `<option value="${escToto(id)}" ${values[key] === id ? 'selected' : ''} ${keys.some(other => other !== key && values[other] === id) ? 'disabled' : ''}>${escToto(matchName(id, tournament))}</option>`).join('')}</select></label>`).join('')}
    ${official.length ? `<p class="toto-small">Door: ${official.map(id => escToto(matchName(id, tournament))).join(', ')} · ${points} pt</p>` : ''}</div>`;
}
function pendingTotoItems(config, submitted) {
  const pending = [];
  if (config.predictionMode === 'tournamentRun' && !totoRunClosed(config) && !submitted['tournament-run']?.confirmed) pending.push('tournament-run');
  for (const day of (config.days || []).filter(canEditTotoDay)) {
    const saved = submitted[day.id];
    if (config.predictionMode === 'poolOrder') {
      if (!saved?.confirmed || saved.poolOrder?.length !== day.players?.length) pending.push(day.id);
      continue;
    }
    const predictions = config.settings?.prediction || {};
    for (const match of day.matches || []) {
      const guess = saved?.predictions?.[match.id];
      if (!saved?.confirmed || (predictions.winner !== false && !guess?.winner)
        || (predictions.exactScore && (!Number.isInteger(guess?.scoreA) || !Number.isInteger(guess?.scoreB)))
        || (predictions.breakRun && typeof guess?.breakRun !== 'boolean')) pending.push(match.id);
    }
    const pool = config.settings?.pool || {};
    if (day.players?.length && ((pool.winner !== false && !saved?.poolPredictions?.[`${day.id}:winner`])
      || (pool.advancers !== false && ['advancer1', 'advancer2'].some(key => !saved?.poolPredictions?.[`${day.id}:${key}`])))) pending.push(`pool:${day.id}`);
  }
  if (!bonusClosed()) {
    for (const question of config.bonusQuestions || []) {
      if (!submitted.bonus?.confirmed || !submitted.bonus?.bonusAnswers?.[question.id]) pending.push(`bonus:${question.id}`);
    }
  }
  return pending;
}
function renderOpenstaand() {
  const count = pendingTotoItems(totoConfigCache || {}, totoSubmitted).length;
  const runLink = usesTotoRun() && !totoRunClosed() && !totoSubmitted['tournament-run']?.confirmed
    ? '<button type="button" class="toto-btn primary" data-toto-tab="toernooi">Voorspel halvefinalisten, finalisten en winnaar</button>' : '';
  const hasDays = (totoConfigCache?.days || []).some(canEditTotoDay);
  const hasBonus = (totoConfigCache?.bonusQuestions || []).length && !bonusClosed();
  return `<div class="toto-section"><h3>Alle gelote rondes en bonusvragen</h3>
    <p>${count ? `Je hebt nog ${count} openstaande voorspelling(en).` : 'Je hebt geen openstaande voorspellingen.'}</p>
    ${runLink}${hasDays ? renderPredictions(totoTournamentCache, true) : ''}${hasBonus ? renderBonus(true) : ''}
    ${hasDays || hasBonus ? '<button type="button" class="toto-btn primary" data-toto-save-all>Alles bevestigen</button><p class="toto-small" role="status" data-toto-bulk-status></p>' : ''}
  </div>`;
}
function renderBonus(combined = false) {
  const questions = totoConfigCache?.bonusQuestions || [];
  if (!questions.length) return '<div class="toto-status">Er zijn voor dit toernooi geen bonusvragen geactiveerd.</div>';
  const locked = bonusClosed();
  const answers = locked ? closedTotoPredictions.get('bonus')?.bonusAnswers || {} : getDayDraft({ id: 'bonus' }).bonusAnswers;
  const players = (totoTournamentCache?.spelers || []).map(item => ({ id: String(item.id), label: item.naam || item.id }));
  const fields = questions.map(question => {
    const options = question.options?.some(option => option !== 'Niemand')
      ? question.options.map(option => ({ id: String(option), label: String(option) }))
      : [...players, { id: 'Niemand', label: 'Niemand' }];
    return `<label class="toto-label">${escToto(question.text)}<select class="toto-select" data-bonus="${escToto(question.id)}">
      <option value="">— kies —</option>${options.map(option => `<option value="${escToto(option.id)}" ${answers[question.id] === option.id ? 'selected' : ''}>${escToto(option.label)}</option>`).join('')}
    </select></label>`;
  }).join('');
  return `<div class="toto-section"><h3>Bonusvragen</h3>
    <p class="${locked ? 'toto-status toto-warn' : 'toto-small'}">${locked ? 'Bonusvoorspellingen zijn gesloten.' : 'De juiste antwoorden worden pas na afloop van het toernooi bekend.'}</p>
    <fieldset class="toto-day-fields" aria-label="Bonusvragen" ${locked ? 'disabled' : ''}>${fields}</fieldset>
    ${locked || combined ? '' : '<div class="toto-float-actions"><button class="toto-btn primary" data-toto-save-bonus>Bonusantwoorden opslaan</button></div>'}
  </div>`;
}
function totoConfirmedEntry(dayKey, draft) {
  return {
    dayKey, predictions: draft.predictions || {}, poolPredictions: draft.poolPredictions || {},
    bonusAnswers: draft.bonusAnswers || {}, poolOrder: draft.poolOrder || [], ...(draft.runChoices ? { runChoices: draft.runChoices } : {}),
    confirmed: true, clientSavedAt: new Date().toISOString()
  };
}
function combinedTotoEntries(config, drafts) {
  const entries = [];
  for (const day of (config.days || []).filter(canEditTotoDay)) {
    const draft = drafts[day.id];
    if (!draft || draft.confirmed) continue;
    if (config.predictionMode === 'poolOrder') {
      const order = draft.poolOrder || [];
      if (!order.some(Boolean)) continue;
      if (order.length !== day.players.length || new Set(order).size !== day.players.length
        || !order.every(id => day.players.includes(id))) {
        throw new Error(`Maak de eindstand van ${day.label || day.id} compleet.`);
      }
    } else {
      const matches = Object.values(draft.predictions || {}).some(guess => guess.winner
        || Number.isInteger(guess.scoreA) || Number.isInteger(guess.scoreB) || typeof guess.breakRun === 'boolean');
      if (!matches && !Object.values(draft.poolPredictions || {}).some(Boolean)) continue;
    }
    entries.push(totoConfirmedEntry(day.id, draft));
  }
  const bonus = drafts.bonus;
  if (!bonusClosed() && !bonus?.confirmed && (config.bonusQuestions || []).some(question => bonus?.bonusAnswers?.[question.id])) {
    entries.push(totoConfirmedEntry('bonus', bonus));
  }
  return entries;
}
function renderLeaderboard(entries) {
  const prizesEnabled = totoConfigCache?.prizesEnabled !== false;
  const prizes = prizesEnabled && totoRankMode === 'prijzen';
  const columns = [prizes ? 'prizePoints' : 'totalPoints', 'correctWinners', 'correctBonus'];
  const score = (row, key) => Number(row[key]) || 0;
  const rows = entries.filter(row => !prizes || row.prizeEligible === true);
  rows.sort((a, b) => {
    for (const column of columns) {
      const difference = score(b, column) - score(a, column);
      if (difference) return difference;
    }
    return String(a.nickname || '').localeCompare(String(b.nickname || ''), 'nl');
  });
  let position = 0;
  const ranking = rows.map((row, index) => {
    if (index === 0 || columns.some(column => score(row, column) !== score(rows[index - 1], column))) position = index + 1;
    return `<div class="toto-rank"><b>${position}</b><span>${escToto(row.nickname || participantName(row.uid))}</span><b>${score(row, columns[0])} pt</b></div>`;
  }).join('');
  const tabs = [['algemeen', 'Algemeen'], ['prijzen', 'Prijzen']].map(([key, label]) =>
    `<button type="button" class="toto-tab ${key === totoRankMode ? 'active' : ''}" aria-pressed="${key === totoRankMode}" data-toto-rank-mode="${key}">${label}</button>`
  ).join('');
  const info = prizes
    ? 'Zodra je betaling en leeftijdscontrole zijn bevestigd, tellen al je TOTO-punten van dit toernooi mee voor de prijzen.'
    : 'Alle punten uit geldige voorspellingen.';
  const empty = prizes ? 'Er zijn nog geen deelnemers met bevestigde betaling en leeftijdscontrole.' : 'Het klassement verschijnt zodra er deelnemers en resultaten zijn.';
  const heading = prizesEnabled
    ? `<div class="toto-tabs" aria-label="Kies klassement">${tabs}</div>`
    : '<h3>Algemeen klassement</h3>';
  return `<div class="toto-section">${heading}<p class="toto-small">${info}</p>${ranking || `<p>${empty}</p>`}</div>`;
}
function renderRules() {
  const config = totoConfigCache || {};
  const settings = config.settings || defaultSettings();
  const points = { ...defaultPoints(), ...settings.points };
  const enabled = [];
  let explanation = '';
  if (usesPoolOrder()) {
    enabled.push([`Elke juiste poulepositie`, points.poolPosition ?? 1]);
    explanation = 'Voorspel de volledige volgorde per poule. Punten tellen zodra de poule definitief is, inclusief eventuele play-offs.';
  } else {
    if (settings.prediction?.winner !== false) enabled.push(['Juiste wedstrijdwinnaar', points.winner]);
    if (settings.prediction?.exactScore && !usesTotoRun()) enabled.push(['Exacte eindscore', points.exactScore]);
    if (settings.prediction?.breakRun && !usesTotoRun()) enabled.push(['Juiste Break & Run-voorspelling', points.breakRun]);
    if (settings.pool?.winner !== false && !usesTotoRun()) enabled.push(['Juiste poulewinnaar', points.poolWinner]);
    if (settings.pool?.advancers !== false) enabled.push(['Juiste doorganger', points.advancer]);
  }
  if (usesTotoRun()) {
    const maximum = totoRunStages.reduce((sum, stage) => sum + stage.count * totoRunPoints(config, stage), 0);
    enabled.push(...totoRunStages.map(stage => [`${stage.label} · per juiste naam`, totoRunPoints(config, stage)]));
    explanation = `Voorspel wedstrijdwinnaars en doorgangers in de eerste ronde en kwartfinale. De volgorde van de doorgangers maakt niet uit. Kies vóór de toernooistart 10 halvefinalisten, 5 finalisten en 1 winnaar. Die keuzes worden per fase zelfstandig beoordeeld. De toernooivoorspelling levert maximaal ${maximum} punten op, bovenop de wedstrijd- en doorgangerspunten.`;
  }
  const questions = (config.bonusQuestions || []).map(question => [question.text, question.points || 10]);
  return `<div class="toto-section"><h3>Spelregels en puntentelling</h3>
    ${config.rulesText ? `<p>${escToto(config.rulesText)}</p>` : ''}
    ${explanation ? `<p>${escToto(explanation)}</p>` : ''}
    <ul>${enabled.concat(questions).map(([label, value]) => `<li>${escToto(label)} · ${escToto(value)} pt</li>`).join('')}</ul>
    <p class="toto-small">Bevestig je wedstrijdvoorspellingen vóór de sluiting van de speeldag.</p></div>`;
}
function renderTotoRun(step, swapOut, status) {
  const config = totoConfigCache;
  const draft = getDayDraft({ id: 'tournament-run' });
  const locked = totoRunClosed();
  const choices = (locked ? totoSubmitted['tournament-run']?.runChoices : draft.runChoices) || {};
  const players = config.run?.players || [];
  const name = id => escToto(matchName(id, totoTournamentCache));
  if (step === totoRunStages.length || locked) {
    return `<div class="toto-section"><h3>Toernooivoorspelling</h3>
      <p role="status">${escToto(status || (locked ? 'De toernooivoorspelling is gesloten.' : 'Controleer je keuzes.'))}</p>
      ${totoRunStages.map(stage => {
        const picks = choices[stage.key] || [];
        const official = config.run?.results?.[stage.key] || [];
        return `<h4>${stage.label}</h4><ul>${picks.map(id => `<li>${name(id)}${official.includes(id) ? ` · +${totoRunPoints(config, stage)} pt` : ''}</li>`).join('') || '<li>Geen voorspelling ingediend</li>'}</ul>`;
      }).join('')}
      ${locked ? '' : '<button type="button" class="toto-btn" data-run-step="2">Terug</button> <button type="button" class="toto-btn primary" data-run-save>Toernooivoorspelling bevestigen</button>'}</div>`;
  }
  const stage = totoRunStages[step];
  const picked = choices[stage.key] || [];
  const shortlist = (choices.semifinalists || []).map(id => draft.finalistSwaps?.[id] || id);
  const finalistList = [...new Set([...shortlist, ...picked])];
  const visible = stage.key === 'finalists' && !swapOut ? finalistList : players;
  const candidates = swapOut ? visible.filter(id => !finalistList.includes(id)) : visible;
  const next = ['Verder naar finale', 'Verder naar winnaar', 'Controleer je keuzes'][step];
  return `<div class="toto-section"><h3>${stage.label}</h3>
    <p role="status" tabindex="-1">${escToto(status || `${picked.length} van ${stage.count} gekozen`)}</p>
    ${swapOut ? `<p>Kies een vervanger voor ${name(swapOut)}.</p><button class="toto-btn" type="button" data-run-cancel>Annuleren</button>` : ''}
    <div class="toto-grid">${candidates.map(id => {
      const selected = picked.includes(id);
      return `<div class="toto-float-actions"><button type="button" class="toto-btn${selected ? ' primary' : ''}" aria-pressed="${selected}" data-run-pick="${escToto(id)}">${name(id)}</button>
        ${!swapOut && stage.key === 'finalists' ? `<button type="button" class="toto-btn" data-run-swap="${escToto(id)}" aria-label="Wissel ${name(id)}">Wisselen</button>` : ''}</div>`;
    }).join('')}</div>
    ${swapOut ? '' : `<div class="toto-float-actions">${step ? `<button type="button" class="toto-btn" data-run-step="${step - 1}">Terug</button>` : ''}
      <button type="button" class="toto-btn primary" data-run-step="${step + 1}" ${picked.length === stage.count ? '' : 'disabled'}>${next}</button></div>`}</div>`;
}
async function renderParticipantApp() {
  loadLocalDraft();
  let unread = []; try { unread = await loadUnreadNotifications(); } catch (_) {}
  try { await loadPopularity(); } catch (_) {}
  const paymentText = paid => paid ? 'Prijzenklassement: betaling en leeftijdscontrole bevestigd.' : 'Prijzenklassement: betaling of leeftijdscontrole nog niet bevestigd.';
  const body = `${tabsBody()}<div class="toto-status" data-toto-payment-status>${paymentText(totoParticipantCache?.paid && totoParticipantCache?.ageConfirmed)}</div>${unread.length ? `<div class="toto-status toto-warn">🔴 ${unread.length} nieuwe TOTO-melding(en). Controleer je openstaande voorspellingen.</div>` : ''}<div id="toto-content"><div class="toto-status">Laden…</div></div>`;
  const modal = showModal(modalShell(totoConfigCache?.title || 'POOL LIVE TOTO', body));
  const content = $t('#toto-content', modal);
  const paymentStatus = $t('[data-toto-payment-status]', modal);
  paymentStatus.hidden = totoConfigCache?.prizesEnabled === false;
  const tournamentId = totoId();
  const started = (totoConfigCache?.days || []).filter(day => day.started).map(day => day.id);
  const currentDay = window.__pool?.totoActieveSpeeldag?.(started);
  totoDayFocus = (totoConfigCache?.days || []).some(day => day.id === currentDay) ? currentDay : null;
  totoTab = totoDayFocus ? 'voorspellen' : 'klassement';
  totoRankMode = 'algemeen';
  const pending = pendingTotoItems(totoConfigCache || {}, totoSubmitted);
  const reminderKey = JSON.stringify([tournamentId, totoConfigCache?.resetEpoch ?? 0, totoFirebase?.auth.currentUser?.uid, pending]);
  if (pending.length && !totoReminded.has(reminderKey)) {
    const reminder = document.createElement('dialog');
    reminder.className = 'toto-reminder';
    reminder.setAttribute('aria-labelledby', 'toto-reminder-title');
    reminder.innerHTML = `<h3 id="toto-reminder-title">Voorspellingen staan open</h3>
      <p>Je hebt nog ${pending.length} openstaande voorspelling(en) in dit toernooi.</p>
      <div class="toto-float-actions"><button type="button" class="toto-btn primary" data-toto-now>Nu voorspellen</button>
      <button type="button" class="toto-btn" data-toto-later>Later</button></div>`;
    modal.appendChild(reminder);
    reminder.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
    reminder.addEventListener('cancel', event => { event.preventDefault(); reminder.close(); });
    if (typeof reminder.showModal === 'function') reminder.showModal();
    else reminder.setAttribute('open', '');
    totoReminded.add(reminderKey);
  }
  closedTotoPredictions.clear();
  const runProgress = { step: 0, swapOut: '', status: '' };
  let bulkBusy = false;
  let bulkMessage = '';
  let leaderboard = [];
  function drawLeaderboard() {
    content.innerHTML = renderLeaderboard(leaderboard);
    const mine = leaderboard.find(row => row.uid === totoFirebase?.auth.currentUser?.uid);
    if (mine) paymentStatus.textContent = paymentText(mine.prizeEligible);
  }
  const draw = async () => {
    if (!modal.isConnected) return;
    stopLeaderboard();
    if (totoTab === 'klassement') {
      const fb = await firebaseToto();
      if (!modal.isConnected || totoTab !== 'klassement') return;
      content.innerHTML = '<div class="toto-status">Klassement laden…</div>';
      const query = fb.query(fb.collection(fb.db, 'totoLeaderboards'), fb.where('tournamentId', '==', tournamentId));
      unsubscribeLeaderboard = fb.onSnapshot(query, snapshot => {
        leaderboard = snapshot.docs.map(doc => doc.data());
        drawLeaderboard();
      }, error => {
        content.innerHTML = `<div class="toto-status toto-warn">Klassement tijdelijk niet beschikbaar: ${escToto(error.message)}</div>`;
      });
    }
    else if (totoTab === 'toernooi') content.innerHTML = renderTotoRun(runProgress.step, runProgress.swapOut, runProgress.status);
    else if (totoTab === 'bonus') content.innerHTML = renderBonus();
    else if (totoTab === 'regels') content.innerHTML = renderRules();
    else if (totoTab === 'voorspellen') content.innerHTML = renderPredictions(totoTournamentCache, false, totoDayFocus);
    else {
      content.innerHTML = renderOpenstaand();
      const bulk = $t('[data-toto-save-all]', modal);
      if (bulk) {
        bulk.disabled = bulkBusy;
        $t('[data-toto-bulk-status]', modal).textContent = bulkMessage;
      }
    }
    modal.querySelectorAll('[data-toto-tab]').forEach(button => button.classList.toggle('active', button.dataset.totoTab === totoTab));
  };
  await draw();
  const fb = await firebaseToto();
  if (!modal.isConnected) return;
  const reading = new Set();
  let deadlineTimer;
  const showingDays = () => totoTab === 'openstaand' || totoTab === 'voorspellen';
  async function refreshClosedPredictions() {
    const uid = fb.auth.currentUser?.uid;
    if (!uid) return;
    const closed = (totoConfigCache?.days || []).filter(dayLocked);
    if (bonusClosed()) closed.push({ id: 'bonus' });
    const days = closed.filter(day =>
      !reading.has(day.id) && !closedTotoPredictions.has(day.id));
    await Promise.all(days.map(async day => {
      reading.add(day.id);
      clearTimeout(totoDraftTimers[day.id]);
      try {
        const ref = fb.doc(fb.db, 'totoPredictions', `${tournamentId}_${uid}_${day.id}`);
        const snap = await fb.getDocFromServer(ref);
        if (modal.isConnected) closedTotoPredictions.set(day.id, snap.exists() ? snap.data() : null);
      } catch (_) {
        if (modal.isConnected) closedTotoPredictions.set(day.id, null);
      } finally {
        reading.delete(day.id);
      }
    }));
    if (days.length && modal.isConnected && (showingDays() || totoTab === 'bonus')) await draw();
  }
  function watchDeadline() {
    clearTimeout(deadlineTimer);
    const upcoming = [...(totoConfigCache?.days || []).filter(canEditTotoDay).map(day => day.lockAt), totoConfigCache?.bonusLockAt, totoConfigCache?.run?.lockAt]
      .map(value => Date.parse(value))
      .filter(time => time > Date.now());
    if (!upcoming.length) return;
    deadlineTimer = setTimeout(() => {
      if (showingDays() || totoTab === 'bonus' || totoTab === 'toernooi') void draw();
      void refreshClosedPredictions();
      watchDeadline();
    }, Math.min(2147483647, Math.min(...upcoming) - Date.now() + 10));
  }
  const stopConfig = fb.onSnapshot(fb.doc(fb.db, 'totoConfigs', tournamentId), snapshot => {
    if (!modal.isConnected || snapshot.metadata.fromCache) return;
    const next = snapshot.data();
    if (!next?.active || (next.resetEpoch ?? 0) !== (totoConfigCache?.resetEpoch ?? 0)
      || (privateTestId !== null ? next.privateTest !== true : next.published !== true)) {
      closeToto();
      return;
    }
    const changed = JSON.stringify(totoConfigCache?.days) !== JSON.stringify(next.days);
    const runChanged = JSON.stringify(totoConfigCache?.run) !== JSON.stringify(next.run);
    const wasBonusClosed = bonusClosed();
    const prizesChanged = totoConfigCache?.prizesEnabled !== next.prizesEnabled;
    totoConfigCache = next;
    paymentStatus.hidden = next.prizesEnabled === false;
    if ((runChanged && (totoTab === 'toernooi' || totoTab === 'openstaand')) || (changed && showingDays()) || (prizesChanged && totoTab === 'klassement')
      || (totoTab === 'bonus' && wasBonusClosed !== bonusClosed())) void draw();
    void refreshClosedPredictions();
    watchDeadline();
  }, error => {
    if (modal.isConnected && error.code === 'permission-denied') {
      totoNavVisible = false;
      updateTotoMenu();
      closeToto();
    }
  });
  stopWatchingToto = () => { stopConfig(); clearTimeout(deadlineTimer); };
  void refreshClosedPredictions();
  watchDeadline();
  modal.addEventListener('change', async event => {
    if (bulkBusy) return;
    const field = event.target.closest('[data-pool-place]');
    const regular = event.target.closest('[data-score], [data-break], [data-pool]');
    const bonus = event.target.closest('[data-bonus]');
    if (bonus && !bonusClosed()) {
      const draft = getDayDraft({ id: 'bonus' });
      draft.bonusAnswers[bonus.dataset.bonus] = bonus.value;
      draft.confirmed = false;
      saveLocalDraft();
    }
    if (!field && !regular) return;
    const dayId = (field || regular).closest('[data-toto-day]')?.dataset.totoDay;
    const day = totoConfigCache.days.find(item => item.id === dayId);
    if (!canEditTotoDay(day)) { await draw(); return; }
    const draft = getDayDraft(day);
    if (regular) {
      if (regular.dataset.pool) {
        draft.poolPredictions[regular.dataset.pool] = regular.value;
      } else {
        const matchId = regular.dataset.score || regular.dataset.break;
        const prediction = draft.predictions[matchId] || {};
        if (regular.dataset.score) {
          prediction[`score${regular.dataset.side.toUpperCase()}`] =
            regular.value === '' || !regular.checkValidity() ? null : regular.valueAsNumber;
        } else {
          prediction.breakRun = regular.checked;
        }
        draft.predictions[matchId] = prediction;
      }
      draft.confirmed = false;
      saveLocalDraft();
      queueServerDraft(day);
      if (usesTotoRun() && regular.dataset.pool) await draw();
      return;
    }
    const index = Number(field.dataset.poolPlace);
    const order = Array.from({ length: day.players.length }, (_, place) => draft.poolOrder?.[place] || '');
    if (field.value && order.some((value, place) => place !== index && value === field.value)) return;
    order[index] = field.value;
    draft.poolOrder = order;
    draft.confirmed = false;
    saveLocalDraft();
    await draw();
    $t(`[data-toto-day="${CSS.escape(dayId)}"] [data-pool-place="${index}"]`, modal)?.focus();
  });
  modal.addEventListener('click', async event => {
    const reminderButton = event.target.closest('[data-toto-now],[data-toto-later]');
    if (reminderButton) {
      const reminder = reminderButton.closest('dialog');
      if (typeof reminder.close === 'function') reminder.close();
      else reminder.removeAttribute('open');
      if (reminderButton.matches('[data-toto-now]')) { totoTab = 'openstaand'; totoDayFocus = null; await draw(); }
      return;
    }
    if (event.target.closest('[data-toto-all-days]')) {
      totoDayFocus = null;
      await draw();
      return;
    }
    const rankMode = event.target.closest('[data-toto-rank-mode]');
    if (rankMode) {
      totoRankMode = rankMode.dataset.totoRankMode;
      drawLeaderboard();
      $t(`[data-toto-rank-mode="${totoRankMode}"]`, modal)?.focus();
      return;
    }
    const tab = event.target.closest('[data-toto-tab]'); if (tab) { totoTab = tab.dataset.totoTab; totoDayFocus = null; await draw(); return; }
    if (event.target.closest('[data-toto-close]')) { closeToto(); return; }
    if (bulkBusy) return;
    const runAction = event.target.closest('[data-run-step], [data-run-pick], [data-run-swap], [data-run-cancel], [data-run-save]');
    if (runAction) {
      if (!usesTotoRun() || totoRunClosed()) { await draw(); return; }
      const draft = getDayDraft({ id: 'tournament-run' });
      const choices = draft.runChoices ||= {};
      const stage = totoRunStages[runProgress.step];
      const picked = stage ? (choices[stage.key] || []) : [];
      const { runStep, runPick, runSwap } = runAction.dataset;
      if (runStep !== undefined) {
        const complete = stage && picked.length === stage.count;
        if (Number(runStep) > runProgress.step && !complete) return;
        runProgress.status = complete && Number(runStep) > runProgress.step
          ? `${picked.length} ${picked.length === 1 ? stage.singular : stage.label.toLowerCase()} gekozen.` : '';
        runProgress.step = Number(runStep);
        runProgress.swapOut = '';
      } else if (runSwap) {
        runProgress.swapOut = runSwap;
        runProgress.status = '';
      } else if (runAction.hasAttribute('data-run-cancel')) {
        runProgress.swapOut = '';
      } else if (runPick && stage) {
        const swapOut = runProgress.swapOut;
        if (swapOut) {
          if (picked.includes(swapOut)) choices[stage.key] = picked.map(id => id === swapOut ? runPick : id);
          const swaps = draft.finalistSwaps ||= {};
          const source = (choices.semifinalists || []).find(id => (swaps[id] || id) === swapOut);
          if (source) swaps[source] = runPick;
        } else if (picked.includes(runPick)) choices[stage.key] = picked.filter(id => id !== runPick);
        else if (picked.length < stage.count) choices[stage.key] = [...picked, runPick];
        else { runProgress.status = `Kies maximaal ${stage.count} namen. Haal eerst een keuze weg of wissel een naam.`; await draw(); return; }
        runProgress.swapOut = '';
        draft.confirmed = false;
        runProgress.status = '';
        saveLocalDraft();
      } else if (runAction.hasAttribute('data-run-save')) {
        if (!totoRunStages.every(item => choices[item.key]?.length === item.count)) return;
        bulkBusy = true;
        runAction.disabled = true;
        try {
          const entry = structuredClone(totoConfirmedEntry('tournament-run', draft));
          await callable('totoSavePrediction', { tournamentId, ...entry });
          if (tournamentId !== totoId()) return;
          totoSubmitted['tournament-run'] = entry;
          draft.confirmed = true;
          saveLocalDraft();
          runProgress.status = 'Toernooivoorspelling opgeslagen.';
        } catch (error) { runProgress.status = `Opslaan niet gelukt: ${error.message}`; }
        finally { bulkBusy = false; }
      }
      await draw();
      if (runPick && !runProgress.swapOut) {
        ($t(`[data-run-pick="${CSS.escape(runPick)}"]`, content) || $t('[role="status"]', content))?.focus();
      } else if (runStep !== undefined || runSwap) {
        $t('[role="status"]', content)?.focus();
      }
      return;
    }
    const bulk = event.target.closest('[data-toto-save-all]');
    if (bulk) {
      try {
        const entries = structuredClone(combinedTotoEntries(totoConfigCache, totoDraft));
        if (!entries.length) {
          bulkMessage = 'Vul eerst een voorspelling of bonusantwoord in.';
          await draw();
          return;
        }
        bulkBusy = true;
        bulkMessage = 'Voorspellingen opslaan…';
        await draw();
        await Promise.allSettled(entries.map(entry => {
          clearTimeout(totoDraftTimers[entry.dayKey]);
          return totoDraftWrites[entry.dayKey];
        }));
        await callable('totoSavePredictions', { tournamentId, entries });
        if (tournamentId !== totoId()) return;
        for (const entry of entries) {
          if (totoDraft[entry.dayKey]) totoDraft[entry.dayKey].confirmed = true;
          totoSubmitted[entry.dayKey] = entry;
        }
        saveLocalDraft();
        bulkMessage = '✓ Alle ingevulde voorspellingen zijn opgeslagen.';
      } catch (error) {
        bulkMessage = `Opslaan niet gelukt: ${error.message}`;
      } finally {
        bulkBusy = false;
        await draw();
      }
      return;
    }
    const dayControl = event.target.closest('[data-toto-day]');
    if (dayControl) {
      const currentDay = totoConfigCache?.days?.find(day => day.id === dayControl.dataset.totoDay);
      if (!canEditTotoDay(currentDay)) {
        await draw();
        return;
      }
    }
    const pick = event.target.closest('[data-pick-winner]');
    if (pick) { const day = totoConfigCache.days.find(item => item.matches?.some(match => match.id === pick.dataset.pickWinner)); const draft = getDayDraft(day); draft.predictions[pick.dataset.pickWinner] = { ...(draft.predictions[pick.dataset.pickWinner] || {}), winner: pick.dataset.value }; draft.confirmed = false; saveLocalDraft(); queueServerDraft(day); await draw(); return; }
    const save = event.target.closest('[data-toto-save-day]');
    if (save) {
      const dayKey = save.dataset.totoSaveDay;
      const day = totoConfigCache.days.find(item => item.id === dayKey);
      const draft = getDayDraft(day);
      const poolOrder = draft.poolOrder || [];
      if (usesPoolOrder() && (poolOrder.length !== day.players.length || new Set(poolOrder).size !== day.players.length
        || !poolOrder.every(id => day.players.includes(id)))) {
        alert('Vul iedere plaats in en kies elke speler of elk koppel één keer.');
        return;
      }
      clearTimeout(totoDraftTimers[dayKey]);
      save.disabled = true;
      try {
        const entry = totoConfirmedEntry(dayKey, draft);
        await Promise.allSettled([totoDraftWrites[dayKey]]);
        await callable('totoSavePrediction', { tournamentId, ...entry });
        totoSubmitted[dayKey] = entry;
        draft.confirmed = true;
        saveLocalDraft();
        save.textContent = '✓ Opgeslagen';
      } catch (error) {
        saveLocalDraft();
        alert(`Opslaan niet gelukt: ${error.message}`);
        save.disabled = false;
      }
      return;
    }
    const bonus = event.target.closest('[data-toto-save-bonus]');
    if (bonus) {
      if (bonusClosed()) { await draw(); return; }
      const answers = Object.fromEntries([...modal.querySelectorAll('[data-bonus]')].map(select => [select.dataset.bonus, select.value]));
      try {
        const entry = totoConfirmedEntry('bonus', { bonusAnswers: answers });
        await callable('totoSavePrediction', { tournamentId, ...entry });
        getDayDraft({ id: 'bonus' }).bonusAnswers = answers;
        getDayDraft({ id: 'bonus' }).confirmed = true;
        totoSubmitted.bonus = entry;
        saveLocalDraft();
        bonus.textContent = '✓ Opgeslagen';
      } catch (error) { alert(`Bonusantwoorden opslaan niet gelukt: ${error.message}`); }
    }
  });
}
function adminConfigForm(config) {
  const settings = config.settings || defaultSettings(), points = settings.points || defaultPoints();
  const checkbox = (key, label, checked) => `<label class="toto-check"><input type="checkbox" data-admin-check="${key}" ${checked ? 'checked' : ''}> ${label}</label>`;
  return `<div class="toto-admin-step"><h3>Stap 1 · TOTO activeren</h3>${checkbox('active','TOTO activeren',config.active)}<p class="toto-small">Publiceren gebeurt pas met de aparte publicatieknop.</p></div><div class="toto-admin-step"><h3>Stap 2 · Voorspellingen</h3>${checkbox('prediction.winner','Wedstrijdwinnaar',settings.prediction?.winner !== false)}${checkbox('prediction.exactScore','Exacte eindscore',settings.prediction?.exactScore)}${checkbox('prediction.breakRun','Break & Run',settings.prediction?.breakRun)}${checkbox('pool.winner','Poulewinnaar',settings.pool?.winner !== false)}${checkbox('pool.advancers','Doorgangers',settings.pool?.advancers !== false)}</div><div class="toto-admin-step"><h3>Stap 3 · Puntentelling</h3><div class="toto-grid">${Object.entries(points).map(([key,value]) => `<label class="toto-label">${escToto(key)}<input class="toto-input" type="number" min="0" data-admin-point="${key}" value="${Number(value) || 0}"></label>`).join('')}</div></div><div class="toto-admin-step"><h3>Stap 4 · Bonusvragen</h3><p class="toto-small">Kies vragen uit de bibliotheek of voeg eigen vragen toe. Iedere vraag moet automatisch berekenbaar zijn; winstpercentages zijn uitgesloten.</p>${TOTO_BONUS_LIBRARY.map(question => `<label class="toto-check"><input type="checkbox" data-bonus-library="${escToto(question.id)}" ${(config.bonusQuestions || []).some(item => item.id === question.id) ? 'checked' : ''}> ${escToto(question.text)}</label>`).join('')}<textarea class="toto-input" id="toto-bonus-json" rows="6" placeholder='[{"id":"custom-question","text":"...","metric":"matchWins","options":["Niemand"]}]'>${escToto(JSON.stringify((config.bonusQuestions || []).filter(item => !TOTO_BONUS_LIBRARY.some(question => question.id === item.id)), null, 2))}</textarea></div><div class="toto-admin-step"><h3>Stap 5 · Speeldagen</h3><p>${(config.days || []).length} speeldagen geladen vanuit het toernooi.</p>${(config.days || []).map(day => `<div class="toto-status"><b>${escToto(day.label || day.id)}</b> · ${(day.matches || []).length} wedstrijden ${day.locked ? '· gesloten' : ''} ${day.locked ? '' : `<button class="toto-btn" data-admin-lock="${escToto(day.id)}">Sluit nu</button>`}</div>`).join('')}</div><div class="toto-admin-step"><h3>Activiteit, deelnemers, betaling en moderatie</h3><div class="toto-float-actions"><button class="toto-btn" data-admin-activity>Activiteitsoverzicht</button><button class="toto-btn" data-admin-export>CSV export</button></div><div data-admin-payment-list></div><label class="toto-label">Moderatie-UID<input class="toto-input" id="toto-admin-target" placeholder="Firebase UID"></label><label class="toto-label">Actie<select class="toto-select" id="toto-admin-action"><option value="block">Blokkeren</option><option value="unblock">Deblokkeren</option><option value="disqualify">Diskwalificeren</option><option value="restore">Herstellen</option><option value="nickname">Nickname corrigeren</option></select></label><label class="toto-label">Nieuwe nickname (alleen bij corrigeren)<input class="toto-input" id="toto-admin-new-nickname"></label><label class="toto-label">Verplichte reden<textarea class="toto-input" id="toto-admin-reason" rows="2"></textarea></label><button class="toto-btn" data-admin-moderate>Actie vastleggen</button></div><div class="toto-float-actions"><button class="toto-btn primary" data-admin-save>Instellingen opslaan</button><button class="toto-btn" data-admin-publish>Opslaan en expliciet publiceren</button></div><div id="toto-admin-status" class="toto-status"></div>`;
}
function installPaymentList(modal, tournamentId) {
  const section = document.createElement('div');
  section.className = 'toto-section';
  section.innerHTML = `
    <h3>Betalingen aan de bar</h3>
    <label class="toto-label">Zoek op nickname
      <input class="toto-input" type="search" data-payment-search>
    </label>
    <button class="toto-btn" type="button" data-payment-load>Deelnemers laden</button>
    <div class="toto-status" role="status" data-payment-status></div>
    <div data-payment-list></div>`;
  $t('[data-admin-payment-list]', modal).replaceWith(section);
  const search = $t('[data-payment-search]', section);
  const list = $t('[data-payment-list]', section);
  const status = $t('[data-payment-status]', section);
  const loadButton = $t('[data-payment-load]', section);
  let entries = null;
  function draw() {
    if (!entries) return;
    const filter = textToto(search.value).toLocaleLowerCase('nl');
    const matches = entries.filter(row => row.nickname.toLocaleLowerCase('nl').includes(filter));
    list.innerHTML = matches.map(row => {
      const paid = row.paid && row.ageConfirmed;
      const blocked = ['blocked', 'disqualified', 'anonymized'].includes(row.status);
      const paymentDate = Date.parse(row.paidAt);
      const when = row.paid && Number.isFinite(paymentDate)
        ? ` · ${new Intl.DateTimeFormat('nl-NL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Amsterdam' }).format(paymentDate)}` : '';
      const label = paid ? 'Betaling en leeftijd bevestigd' : row.paid ? 'Leeftijd nog controleren' : 'Onbetaald';
      return `<div class="toto-section">
        <b>${escToto(row.nickname)}</b><div class="toto-small">${label}${escToto(when)}</div>
        <div class="toto-float-actions">
          ${!paid && !blocked ? `<button class="toto-btn" type="button" data-payment-action="confirm" data-uid="${escToto(row.uid)}">Bevestig betaling en leeftijdscontrole</button>` : ''}
          ${row.paid ? `<button class="toto-btn" type="button" data-payment-action="reverse" data-uid="${escToto(row.uid)}">Betaling terugdraaien</button>` : ''}
        </div></div>`;
    }).join('') || '<p>Geen deelnemers gevonden.</p>';
  }
  async function load() {
    const result = await callable('totoExportParticipants', { tournamentId });
    entries = (result.rows || []).filter(row => row.uid && row.nickname)
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'nl'));
    draw();
  }
  search.addEventListener('input', draw);
  loadButton.addEventListener('click', async () => {
    loadButton.disabled = true;
    status.textContent = 'Deelnemers laden…';
    try {
      await load();
      status.textContent = `${entries.length} deelnemer(s)`;
      loadButton.textContent = 'Lijst vernieuwen';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      loadButton.disabled = false;
    }
  });
  list.addEventListener('click', async event => {
    const button = event.target.closest('[data-payment-action]');
    if (!button || button.disabled) return;
    const row = entries.find(item => item.uid === button.dataset.uid);
    if (!row) return;
    const paid = button.dataset.paymentAction === 'confirm';
    const question = paid
      ? `Heeft ${row.nickname} betaald en is de leeftijd aan de bar gecontroleerd?`
      : `Betaling van ${row.nickname} terugdraaien?`;
    if (!window.confirm(question)) return;
    button.disabled = true;
    try {
      await callable('totoSetPaymentStatus', { tournamentId, participantUids: [row.uid], paid, ageConfirmed: paid });
      status.textContent = paid ? 'Betaling bevestigd. Prijzenklassement bijgewerkt.' : 'Betaling teruggedraaid. Prijzenklassement bijgewerkt.';
      try { await load(); }
      catch (_) { status.textContent += ' Klik op Lijst vernieuwen voor de nieuwe betaalstatus.'; }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  return section;
}
function installTotoReset(modal, tournament, resetting) {
  const tournamentId = totoId();
  const section = document.createElement('section');
  section.className = 'toto-admin-step';
  section.innerHTML = `<h3>TOTO volledig resetten</h3>
    <p>Hiermee wis je de TOTO-instellingen, deelnemers, voorspellingen, betaalregistraties en punten voor dit toernooi. De loting, wedstrijden en uitslagen blijven bewaard.</p>
    <label class="toto-label">Typ RESET om te bevestigen
      <input class="toto-input" data-reset-confirmation autocomplete="off" spellcheck="false">
    </label><button type="button" class="toto-btn" data-admin-reset disabled>${resetting ? 'Reset hervatten' : 'TOTO definitief wissen'}</button>
    <p class="toto-status" role="status" data-reset-status>${resetting ? 'De TOTO staat uit terwijl de reset wordt uitgevoerd.' : ''}</p>`;
  $t('.toto-body', modal).appendChild(section);
  const input = $t('[data-reset-confirmation]', section);
  const button = $t('[data-admin-reset]', section);
  const status = $t('[data-reset-status]', section);
  input.addEventListener('input', () => { button.disabled = input.value !== 'RESET'; });
  button.addEventListener('click', async () => {
    if (input.value !== 'RESET') return;
    button.disabled = input.disabled = true;
    status.textContent = 'TOTO wordt gewist…';
    try {
      const { resetEpoch } = await callable('totoResetTournament', { tournamentId, confirmation: input.value });
      if (tournamentId !== totoId() || !modal.isConnected) return;
      Object.values(totoDraftTimers).forEach(clearTimeout);
      totoDraft = {};
      totoSubmitted = {};
      totoConfigCache = { ...newConfig(tournament), resetEpoch, needsSetup: true };
      await renderAdmin('TOTO is gewist. Je kunt nu een nieuwe variant instellen voordat je opnieuw publiceert.');
    } catch (error) {
      status.textContent = `${error.message} Blijft de reset openstaan, open de wizard opnieuw en kies Reset hervatten.`;
      input.disabled = false;
      button.disabled = input.value !== 'RESET';
    }
  });
}
async function renderAdmin(message = '') {
  const tournament = await loadTournamentForToto();
  const source = totoConfigCache;
  if (source?.resetting) {
    const modal = showModal(modalShell('TOTO-beheer · reset', ''));
    installTotoReset(modal, tournament, true);
    return;
  }
  if (!source || source.needsSetup) {
    totoConfigCache = { ...newConfig(tournament || { id: totoId() }), ...source };
  }
  const modal = showModal(modalShell('TOTO-beheer · wizard', adminConfigForm(totoConfigCache)));
  if (source && !source.needsSetup) installTotoReset(modal, tournament, false);
  if (message) $t('#toto-admin-status', modal).textContent = message;
  const paymentList = installPaymentList(modal, totoId());
  paymentList.hidden = totoConfigCache.prizesEnabled === false;
  const prizesSetting = document.createElement('label');
  prizesSetting.className = 'toto-check';
  const prizesCheckbox = document.createElement('input');
  prizesCheckbox.type = 'checkbox';
  prizesCheckbox.checked = totoConfigCache.prizesEnabled !== false;
  prizesSetting.append(prizesCheckbox, ' Prijzenklassement gebruiken');
  $t('[data-admin-check="active"]', modal).closest('label').after(prizesSetting);
  const inviteSetting = document.createElement('label');
  inviteSetting.className = 'toto-check';
  const inviteCheckbox = document.createElement('input');
  inviteCheckbox.type = 'checkbox';
  inviteCheckbox.checked = totoConfigCache.showJoinNotice === true;
  inviteSetting.append(inviteCheckbox, ' Eenmalige uitnodiging tonen in Kijken');
  prizesSetting.after(inviteSetting);
  const modePanel = document.createElement('div');
  modePanel.className = 'toto-admin-step';
  modePanel.innerHTML = `<label class="toto-label">TOTO-variant
    <select class="toto-select" data-admin-prediction-mode>
      <option value="matches">Wedstrijden en poulevoorspellingen</option>
      <option value="poolOrder">Poule-eindstand + bonusvragen</option>
      <option value="tournamentRun">Wedstrijden, doorgangers en toernooivoorspelling</option>
    </select></label>
    <label class="toto-label" data-pool-position-setting>Punten per juiste plaats
      <input class="toto-input" type="number" min="0" max="100" step="1" data-pool-position-points>
    </label>
    <div class="toto-grid" data-run-settings>
      ${totoRunStages.map(stage => `<label class="toto-label">Punten per juiste ${stage.singular}
        <input class="toto-input" type="number" min="0" max="100" step="1" data-run-point="${stage.key}" value="${escToto(totoRunPoints(totoConfigCache, stage))}">
      </label>`).join('')}
    </div>`;
  const mode = $t('[data-admin-prediction-mode]', modePanel);
  mode.value = totoConfigCache.predictionMode || 'matches';
  const placementPoints = $t('[data-pool-position-points]', modePanel);
  placementPoints.value = totoConfigCache.settings?.points?.poolPosition ?? 1;
  const matchSettings = $t('[data-admin-check="prediction.winner"]', modal).closest('.toto-admin-step');
  const pointSettings = $t('[data-admin-point="winner"]', modal)?.closest('.toto-admin-step');
  const bonusSettings = $t('#toto-bonus-json', modal).closest('.toto-admin-step');
  const runPoints = [...modePanel.querySelectorAll('[data-run-point]')];
  $t('[data-admin-point="poolPosition"]', modal)?.closest('label')?.remove();
  matchSettings.before(modePanel);
  function showModeSettings() {
    const standingsOnly = mode.value === 'poolOrder';
    const runOnly = mode.value === 'tournamentRun';
    matchSettings.hidden = standingsOnly || runOnly;
    if (pointSettings) {
      pointSettings.hidden = standingsOnly;
      pointSettings.querySelectorAll('[data-admin-point]').forEach(input => {
        input.closest('label').hidden = runOnly && !['winner','advancer'].includes(input.dataset.adminPoint);
      });
    }
    bonusSettings.hidden = runOnly;
    $t('[data-run-settings]', modePanel).hidden = !runOnly;
    placementPoints.closest('label').hidden = !standingsOnly;
  }
  mode.addEventListener('change', () => {
    showModeSettings();
    if (mode.value === 'tournamentRun' && totoConfigCache.predictionMode !== 'tournamentRun') {
      for (const key of ['winner','advancer']) $t(`[data-admin-point="${key}"]`, modal).value = 1;
    }
    const bonusOptions = [...modal.querySelectorAll('[data-bonus-library]')];
    if (mode.value === 'poolOrder' && !bonusOptions.some(option => option.checked)) bonusOptions.forEach(option => { option.checked = true; });
  });
  showModeSettings();
  if (tournament?.naam === 'TOTO PROEF') {
    const section = document.createElement('div');
    section.className = 'toto-section';
    const preview = new URL(totoScriptOptions.totoKijken || './kijken.html', location.href);
    preview.searchParams.set('totoProef', totoId());
    const start = document.createElement('button');
    start.className = 'toto-btn primary';
    start.dataset.adminPrivateTest = '1';
    start.textContent = 'Besloten proef starten';
    const link = document.createElement('a');
    link.className = 'toto-btn';
    link.href = preview.href;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'Open proef in Kijken';
    link.hidden = !totoConfigCache.privateTest || !totoConfigCache.active;
    section.append(start, link);
    $t('.toto-body', modal).prepend(section);
    $t('[data-admin-publish]', modal).hidden = true;
  }
  modal.addEventListener('click', async event => {
    if (event.target.closest('[data-toto-close]')) { closeToto(); return; }
    const status = $t('#toto-admin-status', modal);
    const readConfig = published => {
      const next = structuredClone(totoConfigCache); next.active = !!$t('[data-admin-check="active"]', modal)?.checked; next.published = published;
      next.prizesEnabled = prizesCheckbox.checked;
      next.showJoinNotice = inviteCheckbox.checked;
      next.predictionMode = mode.value;
      next.settings = next.settings || defaultSettings(); next.settings.prediction = next.settings.prediction || {}; next.settings.pool = next.settings.pool || {}; next.settings.points = next.settings.points || defaultPoints();
      modal.querySelectorAll('[data-admin-check]').forEach(input => { const parts = input.dataset.adminCheck.split('.'); let target = next.settings; if (parts.length === 2) { target[parts[0]] = target[parts[0]] || {}; target[parts[0]][parts[1]] = input.checked; } });
      modal.querySelectorAll('[data-admin-point]').forEach(input => { next.settings.points[input.dataset.adminPoint] = Math.max(0, Number(input.value) || 0); });
      if (mode.value === 'poolOrder') {
        if (!placementPoints.checkValidity() || placementPoints.value === '') throw new Error('Vul 0 tot 100 punten per juiste plaats in.');
        next.settings.points.poolPosition = placementPoints.valueAsNumber;
      } else {
        delete next.settings.points.poolPosition;
      }
      try { const custom = JSON.parse($t('#toto-bonus-json', modal)?.value || '[]'); const library = TOTO_BONUS_LIBRARY.filter(question => $t(`[data-bonus-library="${question.id}"]`, modal)?.checked); next.bonusQuestions = [...library, ...custom.filter(item => !library.some(question => question.id === item.id))]; } catch (_) { throw new Error('Bonusvragen zijn geen geldige JSON.'); }
      if (mode.value === 'tournamentRun') {
        if (runPoints.some(input => !input.checkValidity() || input.value === '')) throw new Error('Vul per fase 0 tot 100 punten in.');
        next.runPoints = Object.fromEntries(runPoints.map(input => [input.dataset.runPoint, input.valueAsNumber]));
        next.settings.prediction = { winner: true, exactScore: false, breakRun: false };
        next.settings.pool = { winner: false, advancers: true };
        next.bonusQuestions = [];
      }
      return next;
    };
    const privateStart = event.target.closest('[data-admin-private-test]');
    if (privateStart) {
      try {
        privateStart.disabled = true;
        const next = readConfig(false);
        if (!(next.days || []).some(day => day.matches?.length)) throw new Error('Maak eerst de loting.');
        next.active = true;
        next.privateTest = true;
        const result = await callable('totoPublishConfig', { tournamentId: totoId(), config: next, reason: 'Besloten TOTO PROEF gestart' });
        totoConfigCache = next;
        paymentList.hidden = !next.prizesEnabled;
        if (result.rankingUpdated === false) alert('Instelling opgeslagen. Het klassement wordt bij de volgende verwerking opnieuw berekend.');
        $t('[data-admin-check="active"]', modal).checked = true;
        privateStart.nextElementSibling.hidden = false;
        privateStart.textContent = 'Besloten proef actief';
      } catch (error) {
        alert(error.message);
      } finally {
        privateStart.disabled = false;
      }
      return;
    }
    const publish = !!event.target.closest('[data-admin-publish]');
    if (publish || event.target.closest('[data-admin-save]')) {
      try {
        const next = readConfig(publish || totoConfigCache.published === true);
        const result = await callable('totoPublishConfig', { tournamentId: totoId(), config: next, reason: publish ? 'Expliciete TOTO-publicatie door beheer' : 'TOTO-wizard opgeslagen' });
        totoConfigCache = next;
        paymentList.hidden = !next.prizesEnabled;
        status.textContent = result.rankingUpdated === false
          ? 'Instelling opgeslagen. Het klassement wordt bij de volgende verwerking opnieuw berekend.'
          : publish ? '✓ TOTO gepubliceerd.' : '✓ Instellingen opgeslagen.';
        status.className = result.rankingUpdated === false ? 'toto-status toto-warn' : 'toto-status toto-good';
      } catch (error) {
        status.textContent = error.message;
        status.className = 'toto-status toto-bad';
      }
      return;
    }
    const lock = event.target.closest('[data-admin-lock]'); if (lock) { try { await callable('totoSetDayLock', { tournamentId: totoId(), dayKey: lock.dataset.adminLock, reason: 'Speeldag gestart door beheer' }); status.textContent = '✓ Speeldag gesloten.'; totoConfigCache = await loadTotoConfig(); renderAdmin(); } catch (error) { status.textContent = error.message; } return; }
    if (event.target.closest('[data-admin-export]')) { try { const result = await callable('totoExportParticipants', { tournamentId: totoId() }); const csv = ['nickname,status,paid,paidAt', ...(result.rows || []).map(row => [row.nickname,row.status,row.paid,row.paidAt || ''].map(value => `"${String(value).replaceAll('"','""')}"`).join(','))].join('\n'); const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `toto-betalingen-${totoId()}.csv`; a.click(); URL.revokeObjectURL(a.href); } catch (error) { status.textContent = error.message; } }
    if (event.target.closest('[data-admin-moderate]')) { try { await callable('totoModerateParticipant', { tournamentId: totoId(), targetUid: textToto($t('#toto-admin-target', modal)?.value), action: $t('#toto-admin-action', modal)?.value, nickname: textToto($t('#toto-admin-new-nickname', modal)?.value), reason: textToto($t('#toto-admin-reason', modal)?.value) }); status.textContent = '✓ Deelnemersactie gelogd.'; } catch (error) { status.textContent = error.message; } }
    if (event.target.closest('[data-admin-activity]')) { try { const result = await callable('totoActivityOverview', { tournamentId: totoId() }); status.textContent = `Actief: ${result.active}/${result.participants} · ${JSON.stringify(result.byDay)}`; } catch (error) { status.textContent = error.message; } }
  });
}
async function openToto() {
  addTotoStyles();
  closeTotoJoinNotice();
  if (privateTestId !== null) {
    if (!isValidTotoId(privateTestId)) throw new Error('Ongeldige proeflink.');
    const fb = await firebaseToto();
    await fb.auth.authStateReady();
    if (!fb.auth.currentUser || fb.auth.currentUser.isAnonymous) {
      showModal(modalShell('Besloten TOTO PROEF', authBody()));
      return;
    }
    try {
      const tournament = await fb.getDoc(fb.doc(fb.db, 'tournaments', privateTestId));
      const data = tournament.data();
      const config = await loadTotoConfig();
      if (data?.naam !== 'TOTO PROEF' || data.toegang !== 'besloten' || data.access === 'openbaar'
        || !config?.active || config.privateTest !== true || config.published !== false) {
        throw new Error('Geen besloten proef gevonden.');
      }
      totoTournamentCache = data.state;
      if (!await loadParticipant()) {
        showModal(modalShell('Besloten TOTO PROEF', nicknameBody()));
        return;
      }
      await renderParticipantApp();
    } catch (error) {
      showModal(modalShell('Besloten TOTO PROEF', `<p class="toto-status">${escToto(error.code === 'permission-denied' ? 'Open deze proef met hetzelfde beheerdersaccount als in Beheer.' : error.message)}</p>`));
    }
    return;
  }
  if (!totoId()) { alert('Open eerst een toernooi.'); return; }
  const id = totoId();
  const fb = await firebaseToto();
  await fb.auth.authStateReady();
  try { await loadTotoConfig(); } catch (error) {
    if (!isAdminPage()) { alert('TOTO kan momenteel niet worden geladen.'); return; }
    if (totoConfigCache?.tournamentId !== id) totoConfigCache = null;
  }
  if (id !== totoId()) return;
  if (isAdminPage()) { await renderAdmin(); return; }
  if (!totoConfigCache?.active || !totoConfigCache?.published) { alert('De TOTO is voor dit toernooi nog niet gepubliceerd.'); return; }
  if (!fb.auth.currentUser || fb.auth.currentUser.isAnonymous) { showModal(modalShell('POOL LIVE TOTO', authBody())); return; }
  await loadTournamentForToto();
  if (id !== totoId()) return;
  await loadParticipant();
  if (!totoParticipantCache) { showModal(modalShell('POOL LIVE TOTO', nicknameBody())); return; }
  await renderParticipantApp();
}
function canOpenCurrentToto() {
  return totoNavVisible && totoNavId === totoId();
}
function totoJoinNoticeKey(id) {
  return `pool-live-toto-join-seen:${onlineConfig().firebase?.projectId || location.host}:${id}`;
}
function canShowTotoJoinNotice(id) {
  if (!id || id !== totoId() || !canOpenCurrentToto() || totoConfigCache?.showJoinNotice !== true
    || !totoConfigCache.active || !totoConfigCache.published || totoConfigCache.privateTest
    || document.hidden || document.fullscreenElement || !$t('#main') || totoJoinNotice
    || $t('#pool-live-toto-modal, #poolLiveLotingPopup, #poolLiveUpdateNotice, #poolLiveMenu, html.tv-recap-active')) return false;
  const key = totoJoinNoticeKey(id);
  if (totoJoinNoticesSeen.has(key)) return false;
  try { return localStorage.getItem(key) !== '1'; } catch (_) { return false; }
}
function closeTotoJoinNotice() {
  const notice = totoJoinNotice;
  if (!notice) return;
  totoJoinNotice = null;
  if (notice.open) notice.close();
  notice.remove();
}
async function maybeShowTotoJoinNotice(id) {
  if (totoJoinChecking || !canShowTotoJoinNotice(id)) return;
  totoJoinChecking = true;
  try {
    const fb = await firebaseToto();
    await fb.auth.authStateReady();
    if (!canShowTotoJoinNotice(id)) return;
    const user = fb.auth.currentUser;
    if (user && !user.isAnonymous) {
      const membershipKey = JSON.stringify([id, totoConfigCache.resetEpoch ?? 0, user.uid]);
      if (totoJoinedTournaments.has(membershipKey)) return;
      const { participant } = await callable('totoGetParticipant', { tournamentId: id });
      if (participant) { totoJoinedTournaments.add(membershipKey); return; }
      if (user.uid !== fb.auth.currentUser?.uid || !canShowTotoJoinNotice(id)) return;
    }
    const notice = document.createElement('dialog');
    if (typeof notice.showModal !== 'function') return;
    notice.className = 'toto-reminder';
    notice.setAttribute('aria-labelledby', 'toto-join-title');
    notice.innerHTML = `<h3 id="toto-join-title">Doe mee met de TOTO</h3>
      <p>Voorspel de uitslagen voor ${escToto(window.__pool?.T?.naam || 'dit toernooi')}.</p>
      <div class="toto-float-actions"><button type="button" class="toto-btn" data-join-dismiss autofocus>Niet nu</button>
      <button type="button" class="toto-btn primary" data-join-open>Open TOTO</button></div>`;
    notice.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
    notice.addEventListener('close', () => { if (totoJoinNotice === notice) closeTotoJoinNotice(); });
    $t('[data-join-dismiss]', notice).addEventListener('click', closeTotoJoinNotice);
    $t('[data-join-open]', notice).addEventListener('click', () => {
      closeTotoJoinNotice();
      if (totoId() === id) openToto().catch(error => alert(error.message || error));
    });
    document.body.appendChild(notice);
    const key = totoJoinNoticeKey(id);
    try {
      if (localStorage.getItem(key) === '1') { notice.remove(); return; }
      localStorage.setItem(key, '1');
      notice.showModal();
    } catch (_) {
      notice.remove();
      return;
    }
    totoJoinNotice = notice;
    totoJoinNoticesSeen.add(key);
  } catch (_) {
    // Een tijdelijke storing mag Kijken niet onderbreken.
  } finally { totoJoinChecking = false; }
}
function updateTotoMenu() {
  const visible = canOpenCurrentToto();
  document.querySelectorAll('[data-toto-public-entry], [data-toto-menu-favorite]').forEach(entry => {
    entry.hidden = !visible;
  });
  const favorite = $t('[data-toto-favorite]');
  if (favorite) favorite.hidden = visible;
}
async function syncTotoEntry() {
  if (!TOTO_PUBLIC || privateTestId !== null) return;
  const id = totoId();
  if (totoNavId !== id) {
    closeTotoJoinNotice();
    totoNavId = id;
    totoNavVisible = false;
    closeToto();
    totoParticipantCache = null;
    updateTotoMenu();
    const check = ++totoNavCheck;
    if (!id) return;
    let config;
    try { config = await loadTotoConfig(); } catch (_) { return; }
    if (check !== totoNavCheck || id !== totoId()) return;
    totoNavVisible = config?.active === true && config?.published === true && config?.privateTest !== true;
  }
  updateTotoMenu();
  await maybeShowTotoJoinNotice(id);
}
function installToto() {
  addTotoStyles();
  window.POOL_LIVE_TOTO = { canOpenCurrent: canOpenCurrentToto };
  const refresh = () => { void syncTotoEntry().catch(error => console.warn('TOTO niet beschikbaar', error)); };
  refresh();
  window.addEventListener('pool-online-status', refresh);
  window.addEventListener('pool-online-ready', refresh);
  window.addEventListener('pool-live-analytics-tournament', refresh);
  setTimeout(refresh, 1200);
  setInterval(refresh, 2500);
  document.addEventListener('click', async event => {
    const entry = event.target.closest('[data-toto-open]');
    if (entry && !entry.hidden && (!entry.hasAttribute('data-toto-public-entry') || canOpenCurrentToto())) {
      try { await openToto(); } catch (error) { alert(error.message || error); }
      return;
    }
    if (event.target.closest('[data-toto-close]')) closeToto();
    if (event.target.closest('[data-toto-google]')) { try { const fb = await firebaseToto(); await fb.signInWithPopup(fb.auth, new fb.GoogleAuthProvider()); closeToto(); await openToto(); } catch (error) { alert(`Google-inloggen mislukt: ${error.message}`); } }
    if (event.target.closest('[data-toto-email]')) { try { const fb = await firebaseToto(); const email = textToto($t('#toto-email')?.value); if (!email) throw new Error('Vul een e-mailadres in.'); await fb.sendSignInLinkToEmail(fb.auth, email, { url: location.href, handleCodeInApp: true }); localStorage.setItem('pool-live-toto-email', email); alert('De inloglink is verstuurd.'); } catch (error) { alert(`Inloglink versturen mislukt: ${error.message}`); } }
    if (event.target.closest('[data-toto-register]')) { try { const nickname = textToto($t('#toto-nickname')?.value); if (!$t('#toto-rules-ok')?.checked) throw new Error('Akkoord met de spelregels is vereist.'); await callable('totoSaveParticipant', { tournamentId: totoId(), nickname, acceptedRules: true }); totoParticipantCache = await loadParticipant(); closeToto(); await openToto(); } catch (error) { alert(`Registreren mislukt: ${error.message}`); } }
  });
  firebaseToto().then(async fb => { if (fb.isSignInWithEmailLink(fb.auth, location.href)) { const email = localStorage.getItem('pool-live-toto-email') || window.prompt('Vul je e-mailadres opnieuw in.'); if (email) await fb.signInWithEmailLink(fb.auth, email, location.href); } }).catch(() => {});
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installToto); else installToto();
