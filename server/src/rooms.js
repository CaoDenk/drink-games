import crypto from 'node:crypto';

const SUITS = [
  { s: '\u2660', c: 'black' },
  { s: '\u2665', c: 'red' },
  { s: '\u2666', c: 'red' },
  { s: '\u2663', c: 'black' }
];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export const MAX_PLAYERS = 8;
const HOST_GRACE_MS = 30 * 1000;
const ROOM_IDLE_MS = 30 * 60 * 1000;

export function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

const CARD_GAMES = new Set([
  'poker', 'niuniu', 'tenhalf', 'blackjack', 'zhajinhua', 'suoha', 'paodekuai', 'meinvchanshen', 'qw523'
]);
const JUDGED_GAMES = new Set(['niuniu', 'tenhalf', 'blackjack', 'zhajinhua', 'suoha', 'paodekuai']);
const FIXED_GAME_COUNTS = {
  niuniu: 5, tenhalf: 1, blackjack: 2, zhajinhua: 3, suoha: 5
};
const GAME_DECKS = {
  poker: 4, niuniu: 1, tenhalf: 4, blackjack: 4,
  zhajinhua: 1, suoha: 1, paodekuai: 1, meinvchanshen: 1
};

export function normalizeGame(input) {
  const type = input && input.type;
  const count = Number(input && input.count);
  if (type === 'poker') {
    if (!Number.isInteger(count) || count < 1 || count > 20) throw httpError(400, '扑克张数只能是 1-20');
    return { type, count };
  }
  if (type === 'dice') {
    if (!Number.isInteger(count) || count < 1 || count > 20) throw httpError(400, '骰子个数只能是 1-20');
    return { type, count };
  }
  if (type === 'paodekuai') return { type, count: 17 };
  if (type === 'meinvchanshen') return { type, count: 3 };
  if (type === 'qw523') return { type, count: 5 };
  if (Object.prototype.hasOwnProperty.call(FIXED_GAME_COUNTS, type)) {
    return { type, count: FIXED_GAME_COUNTS[type] };
  }
  throw httpError(400, '未知玩法');
}

function shuffledDeck(decks = 1) {
  const deck = [];
  for (let d = 0; d < decks; d++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push({ suit: suit.s, color: suit.c, rank });
      }
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

function cardPoint(card, game) {
  const rank = card.rank;
  if (game === 'tenhalf') {
    if (rank === 'A') return 1;
    if (rank === 'J' || rank === 'Q' || rank === 'K') return 0.5;
    return Number(rank);
  }
  if (game === 'blackjack') {
    if (rank === 'A') return 11;
    if (rank === 'J' || rank === 'Q' || rank === 'K') return 10;
    return Number(rank);
  }
  if (rank === 'A') return 1;
  if (rank === 'J' || rank === 'Q' || rank === 'K') return 10;
  return Number(rank);
}

function evaluateNiu(cards) {
  const values = cards.map((c) => cardPoint(c, 'niuniu'));
  const sum = values.reduce((a, b) => a + b, 0);
  const rankCounts = {};
  for (const c of cards) rankCounts[c.rank] = (rankCounts[c.rank] || 0) + 1;
  const maxCount = Math.max(...Object.values(rankCounts));
  const allSmall = values.every((v) => v <= 5);

  const allIdx = [0,1,2,3,4];
  if (allSmall && sum <= 10) return { rank: 100, label: '五小牛', special: '五小牛', sum, highlight:allIdx };
  if (maxCount >= 4) return { rank: 90, label: '炸弹', special: '炸弹', sum, highlight:allIdx };
  if (cards.every((c) => c.rank === 'J' || c.rank === 'Q' || c.rank === 'K')) {
    return { rank: 80, label: '五花牛', special: '五花牛', sum, highlight:allIdx };
  }

  let niu = 0;
  let hi = -1, hj = -1, hk = -1;
  outer:
  for (let i = 0; i < 5; i++) {
    for (let j = i + 1; j < 5; j++) {
      for (let k = j + 1; k < 5; k++) {
        if ((values[i] + values[j] + values[k]) % 10 === 0) {
          let rest = 0;
          for (let idx = 0; idx < 5; idx++) {
            if (idx !== i && idx !== j && idx !== k) rest += values[idx];
          }
          const mod = rest % 10;
          niu = mod === 0 ? 10 : mod;
          hi = i; hj = j; hk = k;
          break outer;
        }
      }
    }
  }
  if (niu > 0) return { rank: niu, label: niu === 10 ? '牛牛' : '牛' + niu, special: null, sum, highlight:[hi,hj,hk] };
  return { rank: 0, label: '没牛', special: null, sum, highlight:[] };
}

function evaluateTenHalf(cards) {
  let half = 0;
  for (const c of cards) {
    const rank = c.rank;
    if (rank === 'A') half += 2;
    else if (rank === 'J' || rank === 'Q' || rank === 'K') half += 1;
    else half += Number(rank) * 2;
  }
  return { total: half / 2, bust: half > 21, maxed: half === 21 };
}

function evaluateBlackjack(cards) {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    const rank = c.rank;
    if (rank === 'A') {
      aces += 1;
      total += 11;
    } else if (rank === 'J' || rank === 'Q' || rank === 'K') {
      total += 10;
    } else {
      total += Number(rank);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return { total, bust: total > 21, maxed: total === 21, natural: cards.length === 2 && total === 21 };
}

function rankValue(rank) {
  if (rank === 'A') return 14;
  if (rank === 'K') return 13;
  if (rank === 'Q') return 12;
  if (rank === 'J') return 11;
  return Number(rank);
}

function straightHigh(values) {
  const nums = values.slice().sort((a, b) => a - b);
  let streak = 1;
  for (let i = nums.length - 1; i > 0; i--) {
    if (nums[i] - 1 === nums[i - 1]) {
      streak += 1;
      if (streak === nums.length) return Math.max(...nums);
    } else {
      streak = 1;
    }
  }
  const low = nums.map((v) => (v === 14 ? 1 : v)).sort((a, b) => a - b);
  streak = 1;
  for (let i = low.length - 1; i > 0; i--) {
    if (low[i] - 1 === low[i - 1]) {
      streak += 1;
      if (streak === low.length) return Math.max(...low);
    } else {
      streak = 1;
    }
  }
  return 0;
}

function evaluateZhaJinHua(cards) {
  const vals = cards.map((c) => rankValue(c.rank));
  const sorted = vals.slice().sort((a, b) => b - a);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const sh = straightHigh(vals);
  const counts = {};
  vals.forEach((v) => { counts[v] = (counts[v] || 0) + 1; });
  const trip = Number(Object.keys(counts).find((v) => counts[v] === 3));
  const pairRank = Number(Object.keys(counts).find((v) => counts[v] === 2));
  const kicker = Number(Object.keys(counts).find((v) => counts[v] === 1));

  if (trip) return { rank: 6, label: '豹子', score: 600000 + trip * 100, highlight: vals.map((v,i)=>v===trip?i:-1).filter(i=>i>=0) };
  if (flush && sh) {
    return { rank: 5, label: '同花顺', score: 500000 + sh * 100 + (sh - 1) * 10 + (sh - 2), highlight:[0,1,2] };
  }
  if (flush) return { rank: 4, label: '金花', score: 400000 + sorted[0] * 100 + sorted[1] * 10 + sorted[2], highlight:[0,1,2] };
  if (sh) return { rank: 3, label: '顺子', score: 300000 + sh * 100 + (sh - 1) * 10 + (sh - 2), highlight:[0,1,2] };
  if (pairRank) return { rank: 2, label: '对子', score: 200000 + pairRank * 100 + kicker, highlight: vals.map((v,i)=>v===pairRank?i:-1).filter(i=>i>=0) };
  return { rank: 1, label: '单张', score: 100000 + sorted[0] * 100 + sorted[1] * 10 + sorted[2], highlight:[0,1,2] };
}


function evaluateSuoha(cards) {
  const vals = cards.map((c) => rankValue(c.rank));
  const counts = {};
  vals.forEach((v) => { counts[v] = (counts[v] || 0) + 1; });
  const groups = Object.keys(counts)
    .map((v) => ({ v: Number(v), c: counts[v] }))
    .sort((a, b) => b.c - a.c || b.v - a.v);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const sh = straightHigh(vals);
  const LABELS = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'];

  let cat;
  let label;
  let kickers;
  if (flush && sh) {
    cat = 9;
    label = sh === 14 ? '皇家同花顺' : '同花顺';
    kickers = [sh, sh - 1, sh - 2, sh - 3, sh - 4];
  } else if (groups[0].c === 4) {
    cat = 8; label = LABELS[7]; kickers = [groups[0].v, groups[1].v];
  } else if (groups[0].c === 3 && groups[1] && groups[1].c === 2) {
    cat = 7; label = LABELS[6]; kickers = [groups[0].v, groups[1].v];
  } else if (flush) {
    cat = 6; label = LABELS[5]; kickers = vals.slice().sort((a, b) => b - a);
  } else if (sh) {
    cat = 5; label = LABELS[4]; kickers = [sh, sh - 1, sh - 2, sh - 3, sh - 4];
  } else if (groups[0].c === 3) {
    cat = 4; label = LABELS[3]; kickers = [];
    groups.forEach((g) => { for (let i = 0; i < g.c; i++) kickers.push(g.v); });
  } else if (groups[0].c === 2 && groups[1] && groups[1].c === 2) {
    cat = 3; label = LABELS[2]; kickers = [];
    groups.forEach((g) => { for (let i = 0; i < g.c; i++) kickers.push(g.v); });
  } else if (groups[0].c === 2) {
    cat = 2; label = LABELS[1]; kickers = [];
    groups.forEach((g) => { for (let i = 0; i < g.c; i++) kickers.push(g.v); });
  } else {
    cat = 1; label = LABELS[0]; kickers = vals.slice().sort((a, b) => b - a);
  }
  while (kickers.length < 5) kickers.push(0);
  const score = cat * 759375 + kickers[0] * 50625 + kickers[1] * 3375 +
    kickers[2] * 225 + kickers[3] * 15 + kickers[4];
  let highlight = [0,1,2,3,4];
  if (cat === 8 || cat === 4 || cat === 2) {
    highlight = vals.map((v,i)=>v===groups[0].v?i:-1).filter(i=>i>=0);
  } else if (cat === 3) {
    highlight = vals.map((v,i)=>(v===groups[0].v || v===groups[1].v)?i:-1).filter(i=>i>=0);
  }
  return { rank: cat, label, score, highlight };
}

function pdkRank(rank) {
  if (rank === 'A') return 14;
  if (rank === 'K') return 13;
  if (rank === 'Q') return 12;
  if (rank === 'J') return 11;
  return Number(rank);
}

function pdkCombo(cards) {
  const n = cards.length;
  if (n === 0) return null;
  const vals = cards.map((c) => pdkRank(c.rank)).sort((a, b) => b - a);
  const counts = {};
  vals.forEach((v) => { counts[v] = (counts[v] || 0) + 1; });
  const groups = Object.keys(counts).map((v) => ({ v: Number(v), c: counts[v] })).sort((a, b) => b.v - a.v);

  if (n === 1) return { type:'single', rank:vals[0], len:1 };
  if (n === 2 && groups.length === 1 && groups[0].c === 2) return { type:'pair', rank:groups[0].v, len:2 };
  if (n === 3 && groups.length === 1) return { type:'triple', rank:groups[0].v, len:3 };
  if (n === 4 && groups.length === 1) return { type:'bomb', rank:groups[0].v, len:4 };
  if (n === 4 && groups.some((g) => g.c === 3)) {
    return { type:'tripleSingle', rank:groups.find((g) => g.c === 3).v, len:4 };
  }
  if (n === 5 && groups.some((g) => g.c === 3) && groups.some((g) => g.c === 2)) {
    return { type:'triplePair', rank:groups.find((g) => g.c === 3).v, len:5 };
  }
  if (n === 6 && groups.some((g) => g.c === 4)) {
    return { type:'fourTwo', rank:groups.find((g) => g.c === 4).v, len:6 };
  }
  if (n === 8 && groups.some((g) => g.c === 4) && groups.filter((g) => g.c === 2).length === 2) {
    return { type:'fourTwo', rank:groups.find((g) => g.c === 4).v, len:8 };
  }
  if (n >= 5 && groups.every((g) => g.c === 1)) {
    const lowA = vals.includes(15) && vals.includes(14) && vals.includes(3);
    const use = vals.map((v) => (lowA && v === 14 ? 1 : v)).sort((a, b) => b - a);
    let ok = true;
    for (let i = 0; i < use.length - 1; i++) if (use[i] - 1 !== use[i + 1]) { ok = false; break; }
    if (ok) return { type:'straight', rank:use[0], len:n };
  }
  if (n >= 6 && n % 2 === 0 && groups.length >= 3 && groups.every((g) => g.c === 2)) {
    const vs = groups.map((g) => g.v).sort((a, b) => b - a);
    const lowA = vs.includes(15) && vs.includes(14) && vs.includes(3);
    const use = vs.map((v) => (lowA && v === 14 ? 1 : v)).sort((a, b) => b - a);
    let ok = true;
    for (let i = 0; i < use.length - 1; i++) if (use[i] - 1 !== use[i + 1]) { ok = false; break; }
    if (ok) return { type:'doubleStraight', rank:use[0], len:n };
  }
  return null;
}

function pdkBeats(a, b) {
  if (!b) return !!a;
  if (a.type === 'bomb' && b.type !== 'bomb') return true;
  if (a.type !== 'bomb' && b.type === 'bomb') return false;
  if (a.type !== b.type || a.len !== b.len) return false;
  return a.rank > b.rank;
}

function evaluateHand(hand, game, initial) {
  if (game === 'niuniu') {
    const e = evaluateNiu(hand.result);
    hand.niuRank = e.rank;
    hand.niuLabel = e.label;
    hand.niuSpecial = e.special;
    hand.handScore = e.rank * 1000 + e.sum;
    hand.highlight = (e.highlight || []).map((i) => hand.result[i]);
    hand.total = e.sum;
    hand.bust = false;
    hand.standing = true;
  } else if (game === 'tenhalf') {
    const e = evaluateTenHalf(hand.result);
    hand.total = e.total;
    hand.bust = e.bust;
    hand.handScore = e.total;
    hand.standing = e.bust || e.maxed;
  } else if (game === 'blackjack') {
    const e = evaluateBlackjack(hand.result);
    hand.total = e.total;
    hand.bust = e.bust;
    hand.natural = !!initial && e.natural;
    hand.handScore = e.total + (hand.natural ? 1000 : 0);
    hand.standing = e.bust || e.maxed;
  } else if (game === 'zhajinhua') {
    const e = evaluateZhaJinHua(hand.result);
    hand.handRank = e.rank;
    hand.handLabel = e.label;
    hand.handScore = e.score;
    hand.highlight = (e.highlight || []).map((i) => hand.result[i]);
    hand.standing = true;
    hand.bust = false;
  } else if (game === 'suoha') {
    const e = evaluateSuoha(hand.result);
    hand.handRank = e.rank;
    hand.handLabel = e.label;
    hand.handScore = e.score;
    hand.highlight = (e.highlight || []).map((i) => hand.result[i]);
    hand.standing = true;
    hand.bust = false;
  } else if (game === 'paodekuai') {
    hand.cardCount = hand.result.length;
    hand.handScore = -hand.result.length;
    hand.standing = false;
    hand.bust = false;
    hand.natural = false;
  } else {
    hand.standing = true;
  }
}

function handTotalLabel(game, hand) {
  if (game === 'niuniu') return hand.niuLabel || '没牛';
  if (game === 'tenhalf') {
    if (hand.bust) return '爆点';
    return hand.total === 10.5 ? '10点半' : String(hand.total);
  }
  if (game === 'blackjack') {
    if (hand.bust) return '爆点';
    if (hand.natural) return 'Blackjack';
    return String(hand.total);
  }
  if (hand.handLabel) return hand.handLabel;
  if (game === 'paodekuai') return '剩 ' + (hand.cardCount != null ? hand.cardCount : hand.result.length) + ' 张';
  return null;
}

function computeOutcome(round) {
  const hands = Object.values(round.hands);
  const empty = { winnerIds: [], loserIds: [], ranking: [] };
  if (hands.length === 0 || !JUDGED_GAMES.has(round.game)) return empty;

  if (round.game === 'paodekuai') {
    const entries = hands.map((h) => ({ hand:h, remaining:h.result.length }))
      .sort((a, b) => a.remaining - b.remaining);
    const winnerIds = entries.filter((e) => e.remaining === 0).map((e) => e.hand.userId);
    const ranking = entries.map((e, i) => ({
      userId:e.hand.userId, name:e.hand.name, avatar:e.hand.avatar || '', rank:i+1, label:'剩 ' + e.remaining + ' 张'
    }));
    const count = round.loserCount || 0;
    const loserIds = count === 0 ? [] : entries.slice(-count).map((e) => e.hand.userId);
    return { winnerIds, loserIds, ranking };
  }

  const scoreOf = (h) => {
    if (round.game === 'dice') return h.result.reduce((a, b) => a + b, 0);
    if (round.game === 'niuniu') return (h.niuRank || 0) * 1000 + (h.total || 0);
    if (round.game === 'tenhalf') return h.bust ? -1e9 : h.total;
    if (round.game === 'blackjack') return h.bust ? -1e9 : (h.natural ? 1000 : h.total);
    if (['zhajinhua', 'suoha'].includes(round.game)) return h.handScore || h.handRank || 0;
    if (round.game === 'poker') {
      return h.result.reduce((a, c) => a + rankValue(c.rank), 0);
    }
    return 0;
  };

  const entries = hands.map((h) => ({ hand: h, score: scoreOf(h) }))
    .sort((a, b) => b.score - a.score);
  let rank = 1;
  entries.forEach((e, i) => {
    if (i > 0 && e.score !== entries[i - 1].score) rank = i + 1;
    e.rank = rank;
  });

  const ranking = entries.map((e) => ({
    userId: e.hand.userId,
    name: e.hand.name,
    avatar: e.hand.avatar || '',
    rank: e.rank,
    label: handTotalLabel(round.game, e.hand)
  }));

  if (round.loserCount === 0) return { winnerIds: [], loserIds: [], ranking };

  const winnerIds = entries.filter((e) => e.rank === entries[0].rank).map((e) => e.hand.userId);
  const allSame = entries.every((e) => e.score === entries[0].score);
  const allBust = entries.every((e) => e.score <= -1e8);
  const loserCount = Math.max(1, Math.min(round.loserCount || 1, entries.length - 1));
  const cutoffRank = entries[Math.min(loserCount - 1, entries.length - 1)].rank;
  let loserIds = allSame || allBust
    ? entries.map((e) => e.hand.userId)
    : entries.filter((e) => e.rank >= cutoffRank).map((e) => e.hand.userId);
  if (allBust) return { winnerIds: [], loserIds, ranking };
  if (allSame) return { winnerIds, loserIds: [], ranking };
  if (loserIds.length === entries.length) {
    loserIds = entries.filter((e) => e.rank > entries[0].rank).map((e) => e.hand.userId);
  }
  return { winnerIds, loserIds, ranking };
}

function shuffledDeckWithJokers() {
  const deck = shuffledDeck(1);
  deck.push({ suit:'', color:'red', rank:'BIGJOKER' });
  deck.push({ suit:'', color:'black', rank:'SMALLJOKER' });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const tmp = deck[i]; deck[i] = deck[j]; deck[j] = tmp;
  }
  return deck;
}

function qwRank(card) {
  const r = card.rank;
  if (r === 'BIGJOKER') return 90;
  if (r === 'SMALLJOKER') return 80;
  if (r === '7') return 100;
  if (r === '5') return 70;
  if (r === '2') return 60;
  if (r === '3') return 50;
  if (r === 'K') return 14;
  if (r === 'Q') return 13;
  if (r === 'J') return 12;
  if (r === '10') return 11;
  if (r === '9') return 10;
  if (r === '8') return 9;
  if (r === '6') return 8;
  if (r === '4') return 7;
  if (r === 'A') return 1;
  return 0;
}

function qwCombo(cards) {
  if (!cards || cards.length < 1 || cards.length > 4) return null;
  if (!cards.every((c) => c.rank === cards[0].rank)) return null;
  const n = cards.length;
  const type = n === 1 ? 'single' : n === 2 ? 'pair' : n === 3 ? 'triple' : 'four';
  return { type, rank:qwRank(cards[0]), len:n };
}

function qwBeats(combo, trick) {
  if (!trick) return true;
  return combo.type === trick.type && combo.rank > trick.rank;
}

function qwHasBeating(cards, trick) {
  if (!trick) return true;
  const counts = {};
  cards.forEach((c) => { counts[c.rank] = (counts[c.rank] || 0) + 1; });
  const need = { single:1, pair:2, triple:3, four:4 };
  return Object.keys(counts).some((rank) => {
    const c = cards.find((x) => x.rank === rank);
    if (!c || qwRank(c) <= trick.rank) return false;
    if (trick.type === 'single') return counts[rank] >= 1;
    if (trick.type === 'four') return counts[rank] >= 4;
    return counts[rank] >= (need[trick.type] || 1);
  });
}

function rollDice(n) {
  const values = [];
  for (let i = 0; i < n; i++) values.push(crypto.randomInt(1, 7));
  return values;
}

function send(socket, payload) {
  if (socket && socket.readyState === 1) {
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      /* ignore broken socket */
    }
  }
}

export class RoomManager {
  constructor(db, log = console) {
    this.db = db;
    this.log = log;
    this.rooms = new Map();
    this.userRoom = new Map();
    this.insertRound = db.prepare(
      'INSERT INTO rounds (room_code, game, count, result, host_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
  }

  create(user, game) {
    this.leaveByUser(user.id);
    let code;
    do {
      code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    } while (this.rooms.has(code));

    const room = {
      code,
      hostId: user.id,
      status: 'waiting',
      game,
      loserCount: 0,
      starterId: null,
      players: new Map(),
      round: null,
      history: [],
      roundNo: 0,
      createdAt: Date.now(),
      hostTimer: null,
      cleanupTimer: null
    };
    this.rooms.set(code, room);
    this.addPlayer(room, user);
    this.scheduleCleanup(room);
    return room;
  }

  get(code) {
    const room = this.rooms.get(code);
    if (!room) throw httpError(404, '房间不存在或已解散');
    return room;
  }

  getForUser(code, userId) {
    const room = this.get(code);
    if (!room.players.has(userId)) throw httpError(403, '你不在这个房间里');
    return room;
  }

  join(code, user) {
    const room = this.get(code);
    if (room.players.has(user.id)) return room;
    if (room.players.size >= MAX_PLAYERS) throw httpError(409, '房间已满（最多 8 人）');
    this.leaveByUser(user.id);
    this.addPlayer(room, user);
    this.ensureHostOnline(room);
    this.scheduleCleanup(room);
    this.broadcastState(room);
    return room;
  }

  addPlayer(room, user) {
    const waitUntilRound = room.round && room.round.status === 'collecting' && room.game.type !== 'meinvchanshen'
      ? room.round.no + 1 : 0;
    room.players.set(user.id, {
      id: user.id,
      name: user.name,
      avatar: user.avatar || '',
      online: false,
      joinedAt: Date.now(),
      socket: null,
      waitUntilRound
    });
    this.userRoom.set(user.id, room.code);
  }

  isEligible(room, player) {
    if (!player) return false;
    return room.roundNo >= (player.waitUntilRound || 0);
  }

  ringOrder(room) {
    return [...room.players.values()]
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((p) => p.id);
  }

  advanceTurn(room) {
    const round = room.round;
    if (!round || round.status !== 'collecting' || !round.order || round.order.length === 0) return;
    if (round.game === 'paodekuai') {
      const alive = (id) => {
        const h = round.hands[id];
        return h && h.result.length > 0;
      };
      if (round.trick && round.trick.ownerId) {
        const others = round.order.filter((id) => {
          const p = room.players.get(id);
          return id !== round.trick.ownerId && alive(id) && p && p.online && this.isEligible(room, p);
        });
        if (others.length > 0 && others.every((id) => round.passed[id])) {
          round.passed = {};
          round.trick = null;
          const ownerIdx = round.order.indexOf(round.trick && round.trick.ownerId);
          if (ownerIdx >= 0) round.turnIndex = ownerIdx;
          return;
        }
      }
      for (let step = 1; step <= round.order.length; step++) {
        const i = (round.turnIndex + step) % round.order.length;
        const id = round.order[i];
        const p = room.players.get(id);
        if (p && p.online && this.isEligible(room, p) && alive(id) && !round.passed[id]) {
          round.turnIndex = i;
          return;
        }
      }
      round.passed = {};
      round.trick = null;
      for (let step = 0; step < round.order.length; step++) {
        const i = (round.turnIndex + step) % round.order.length;
        const id = round.order[i];
        const p = room.players.get(id);
        if (p && p.online && this.isEligible(room, p) && alive(id)) {
          round.turnIndex = i;
          return;
        }
      }
      return;
    }
    const needsAction = (id) => {
      const hand = round.hands[id];
      if (round.game === 'tenhalf' || round.game === 'blackjack') {
        return !hand || (!hand.standing && !hand.bust);
      }
      return !hand;
    };
    for (let step = 1; step <= round.order.length; step++) {
      const i = (round.turnIndex + step) % round.order.length;
      const id = round.order[i];
      const player = room.players.get(id);
      if (player && player.online && this.isEligible(room, player) && needsAction(id)) {
        round.turnIndex = i;
        return;
      }
    }
  }

  attach(code, user, socket) {
    const room = this.get(code);
    let player = room.players.get(user.id);
    if (!player) {
      if (room.players.size >= MAX_PLAYERS) throw httpError(409, '房间已满（最多 8 人）');
      this.leaveByUser(user.id);
      this.addPlayer(room, user);
      player = room.players.get(user.id);
    }
    if (player.socket && player.socket !== socket) {
      try {
        player.socket.close(4002, 'replaced');
      } catch {
        /* ignore */
      }
    }
    player.socket = socket;
    player.online = true;
    player.lastSeen = Date.now();
    this.userRoom.set(user.id, room.code);

    let resumed = false;
    if (room.round && room.round.waitingFor === user.id) {
      resumed = true;
      if (room.round.reconnectTimer) clearTimeout(room.round.reconnectTimer);
      room.round.reconnectTimer = null;
      room.round.waitingFor = null;
      room.round.waitUntil = null;
      const idx = room.round.order ? room.round.order.indexOf(user.id) : -1;
      if (idx >= 0) room.round.turnIndex = idx;
    }

    if (room.hostTimer) {
      clearTimeout(room.hostTimer);
      room.hostTimer = null;
    }
    this.ensureHostOnline(room);
    this.scheduleCleanup(room);
    if (room.round && room.round.game === 'meinvchanshen' && room.round.order &&
        room.round.order.indexOf(user.id) < 0) {
      room.round.order.push(user.id);
      this.broadcastRound(room);
    }
    this.recomputeRound(room);
    if (!resumed) this.advanceTurn(room);
    this.broadcastState(room);
    if (resumed) this.broadcastRound(room);
    return room;
  }

  detach(userId, socket) {
    const code = this.userRoom.get(userId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) return;
    const player = room.players.get(userId);
    if (!player || player.socket !== socket) return;

    player.socket = null;
    player.online = false;

    const round = room.round;
    if (round && round.status === 'collecting' && round.order && round.order.length) {
      const idx = round.order.indexOf(userId);
      if (idx === round.turnIndex && !round.waitingFor && this.isEligible(room, player)) {
        round.waitingFor = userId;
        round.waitUntil = Date.now() + 60000;
        this.scheduleReconnectTimer(room, userId);
        this.broadcastRound(room);
      }
    }
    this.recomputeRound(room);
    if (!room.round || !room.round.waitingFor) this.advanceTurn(room);
    this.broadcastState(room);

    if (room.hostId === userId) {
      if (room.hostTimer) clearTimeout(room.hostTimer);
      room.hostTimer = setTimeout(() => {
        room.hostTimer = null;
        if (room.players.has(userId) && !room.players.get(userId).online) {
          this.transferHost(room);
          this.broadcastState(room);
        }
      }, HOST_GRACE_MS);
      room.hostTimer.unref?.();
    }
    this.scheduleCleanup(room);
  }

  leave(code, userId) {
    const room = this.rooms.get(code);
    if (!room) return;
    const player = room.players.get(userId);
    if (!player) return;
    room.players.delete(userId);
    this.userRoom.delete(userId);
    if (room.round && room.round.hands[userId]) delete room.round.hands[userId];
    if (room.round && room.round.waitingFor === userId) {
      if (room.round.reconnectTimer) clearTimeout(room.round.reconnectTimer);
      room.round.waitingFor = null;
      room.round.waitUntil = null;
      room.round.reconnectTimer = null;
    }
    this.recomputeRound(room);
    this.advanceTurn(room);
    if (player.socket) {
      try {
        player.socket.close(4003, 'left');
      } catch {
        /* ignore */
      }
    }
    if (room.hostId === userId) this.transferHost(room);
    if (room.players.size === 0) {
      this.destroy(room);
      return;
    }
    this.broadcastState(room);
    this.scheduleCleanup(room);
  }

  leaveByUser(userId) {
    const code = this.userRoom.get(userId);
    if (code) this.leave(code, userId);
  }

  ensureHostOnline(room) {
    const host = room.players.get(room.hostId);
    if (host && host.online) return;
    const online = [...room.players.values()].filter((p) => p.online).sort((a, b) => a.joinedAt - b.joinedAt);
    if (online.length > 0) {
      room.hostId = online[0].id;
      this.log.info?.(`[room ${room.code}] host -> ${room.hostId}`);
    }
  }

  transferHost(room) {
    const candidates = [...room.players.values()].sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.joinedAt - b.joinedAt;
    });
    if (candidates.length > 0) room.hostId = candidates[0].id;
  }

  setGame(code, userId, game) {
    const room = this.getForUser(code, userId);
    if (room.hostId !== userId) throw httpError(403, '只有房主可以修改玩法');
    if (room.round && room.round.status !== 'done') {
      if (room.round.reconnectTimer) clearTimeout(room.round.reconnectTimer);
      room.round = null;
    }
    room.game = game;
    this.broadcastState(room);
    return room;
  }

  setLoserCount(code, userId, count) {
    const room = this.getForUser(code, userId);
    if (room.hostId !== userId) throw httpError(403, '只有房主可以设置输家数量');
    if (room.round && room.round.status === 'collecting') {
      throw httpError(409, '本局进行中，结束后再修改');
    }
    const n = Number(count);
    if (!Number.isInteger(n) || n < 0 || n > MAX_PLAYERS - 1) {
      throw httpError(400, '输家数量只能是 0-' + (MAX_PLAYERS - 1) + '（0 表示不固定输家）');
    }
    room.loserCount = n;
    this.broadcastState(room);
    return room;
  }

  scheduleReconnectTimer(room, userId) {
    const round = room.round;
    if (!round) return;
    if (round.reconnectTimer) clearTimeout(round.reconnectTimer);
    round.reconnectTimer = setTimeout(() => {
      const r = room.round;
      if (!r || r.waitingFor !== userId || r.status !== 'collecting') return;
      const p = room.players.get(userId);
      if (p && p.online) {
        r.waitingFor = null;
        r.waitUntil = null;
        return;
      }
      r.hands[userId] = {
        userId,
        name: p ? p.name : '玩家',
        result: [],
        revealed: true,
        standing: true,
        bust: false,
        skipped: true,
        at: Date.now()
      };
      r.waitingFor = null;
      r.waitUntil = null;
      r.reconnectTimer = null;
      this.advanceTurn(room);
      this.recomputeRound(room);
      this.broadcastRound(room);
    }, 60000);
    round.reconnectTimer.unref?.();
  }

  startRound(code, userId) {
    const room = this.getForUser(code, userId);
    if (room.hostId !== userId) throw httpError(403, '只有房主可以开始游戏');
    if (room.round && room.round.status !== 'done') {
      if (room.round.status === 'collecting' && room.round.game === 'meinvchanshen') {
        if (room.round.reconnectTimer) clearTimeout(room.round.reconnectTimer);
        room.round = null;
      } else if (room.round.status === 'reveal' && (room.round.game === 'poker' || room.round.game === 'dice')) {
        if (room.round.reconnectTimer) clearTimeout(room.round.reconnectTimer);
        room.round.status = 'done';
        this.finishRound(room);
      } else {
        throw httpError(409, '本局还没结束');
      }
    }
    if (room.round && room.round.status === 'done' && JUDGED_GAMES.has(room.round.game)) {
      const unrevealed = Object.values(room.round.hands).filter((h) => !h.revealed);
      if (unrevealed.length > 0) {
        throw httpError(409, '还有 ' + unrevealed.length + ' 人未亮牌，等大家亮完再开下一局');
      }
    }
    const { type, count } = room.game;
    if (type === 'paodekuai') {
      const players = this.ringOrder(room).filter((id) => {
        const p = room.players.get(id);
        return p && p.online && this.isEligible(room, p);
      });
      if (players.length < 2) {
        throw httpError(409, '跑得快至少需要 2 名在线玩家');
      }
    }
    room.roundNo += 1;
    room.status = 'playing';
    room.round = {
      no: room.roundNo,
      game: type,
      count,
      status: 'collecting',
      hands: {},
      deck: CARD_GAMES.has(type) ? shuffledDeck(GAME_DECKS[type] || 1) : null,
      loserCount: room.loserCount,
      winnerIds: [],
      loserIds: [],
      ranking: [],
      participants: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, avatar: p.avatar || '' })),
      byId: userId,
      at: Date.now(),
      persisted: false
    };

    const ring = this.ringOrder(room).filter((id) => this.isEligible(room, room.players.get(id)));
    const starter = room.starterId && ring.includes(room.starterId) ? room.starterId : (ring[0] || userId);
    const startIdx = Math.max(0, ring.indexOf(starter));
    room.round.order = ring.map((_, i) => ring[(startIdx + i) % ring.length]);
    let firstTurn = 0;
    for (let i = 0; i < room.round.order.length; i++) {
      const p = room.players.get(room.round.order[i]);
      if (p && p.online && this.isEligible(room, p)) { firstTurn = i; break; }
    }
    room.round.turnIndex = firstTurn;

    if (type === 'qw523') {
      room.round.deck = shuffledDeckWithJokers();
      const ids = room.round.order;
      ids.forEach((id) => {
        const cards = room.round.deck.splice(0, 5);
        const hand = {
          userId:id,
          name:room.players.get(id)?.name || '玩家',
          avatar:room.players.get(id)?.avatar || '',
          result:cards,
          revealed:false, standing:true, bust:false, natural:false,
          niuRank:0, niuLabel:null, handRank:null, handLabel:null, handScore:0,
          total:null, cardCount:cards.length, at:Date.now()
        };
        evaluateHand(hand, 'poker', true);
        room.round.hands[id] = hand;
      });
      room.round.trick = null;
      room.round.passed = {};
      room.round.played = [];
      room.round.loser = null;
      room.round.loserTimes = 0;
    }

    if (type === 'meinvchanshen') {
      room.round.table = room.round.deck.splice(0, 3);
      room.round.tableHistory = [[], [], []];
      room.round.tableRevealed = true;
      room.round.picks = [];
    }

    if (['niuniu','zhajinhua','suoha'].includes(type)) {
      const ids = room.round.order;
      ids.forEach((id) => {
        const hand = {
          userId:id,
          name:room.players.get(id)?.name || '玩家',
          avatar:room.players.get(id)?.avatar || '',
          result:room.round.deck.splice(0, count),
          revealed:false,
          standing:true,
          bust:false,
          natural:false,
          niuRank:0,
          niuLabel:null,
          handRank:null,
          handLabel:null,
          handScore:0,
          total:null,
          at:Date.now()
        };
        evaluateHand(hand, type, true);
        room.round.hands[id] = hand;
      });
    }

    if (type === 'tenhalf' || type === 'blackjack') {
      const ids = room.round.order;
      const n = type === 'tenhalf' ? 1 : 2;
      ids.forEach((id) => {
        const hand = {
          userId:id,
          name:room.players.get(id)?.name || '玩家',
          avatar:room.players.get(id)?.avatar || '',
          result:room.round.deck.splice(0, n),
          revealed:false,
          standing:false,
          bust:false,
          natural:false,
          niuRank:0,
          niuLabel:null,
          handRank:null,
          handLabel:null,
          handScore:0,
          total:null,
          at:Date.now()
        };
        evaluateHand(hand, type, true);
        room.round.hands[id] = hand;
      });
    }

    if (type === 'paodekuai') {
      const ids = room.round.order;
      const deck = room.round.deck;
      const base = Math.floor(deck.length / ids.length);
      const extra = deck.length % ids.length;
      ids.forEach((id, i) => {
        const n = base + (i < extra ? 1 : 0);
        const hand = {
          userId:id,
          name:room.players.get(id)?.name || '玩家',
          avatar:room.players.get(id)?.avatar || '',
          result:deck.splice(0, n),
          revealed:false,
          standing:false,
          bust:false,
          natural:false,
          niuRank:0,
          niuLabel:null,
          handRank:null,
          handLabel:null,
          handScore:0,
          total:null,
          cardCount:n,
          at:Date.now()
        };
        evaluateHand(hand, 'paodekuai', true);
        room.round.hands[id] = hand;
      });
      room.round.trick = null;
      room.round.passed = {};
      const spade3 = ids.findIndex((id) => room.round.hands[id].result.some((c) => c.rank === '3' && c.suit === '♠'));
      if (spade3 >= 0) room.round.turnIndex = spade3;
    }

    this.recomputeRound(room);
    this.broadcastRound(room);
    return this.publicRound(room.round);
  }

  draw(code, userId) {
    const room = this.getForUser(code, userId);
    const round = room.round;
    if (!round || round.status !== 'collecting') {
      throw httpError(409, '本局已结束，等待房主开始下一局');
    }
    if (round.game === 'paodekuai') throw httpError(400, '跑得快无需发牌，开局已发好，请出牌');
    if (['niuniu','zhajinhua','suoha'].includes(round.game)) {
      throw httpError(409, '开局已发牌，请直接亮牌');
    }
    if (round.game === 'tenhalf' || round.game === 'blackjack') {
      throw httpError(409, '开局已发牌，请直接要牌或停牌');
    }
    if (round.hands[userId]) throw httpError(409, '你已经发过牌了');
    const player = room.players.get(userId);
    if (!player) throw httpError(403, '你不在这个房间里');
    if (!this.isEligible(room, player)) throw httpError(409, '你是本局中途加入，请等下一局');
    if (round.order && round.order.length && round.order[round.turnIndex] !== userId) {
      throw httpError(409, '还没轮到你，请按顺序来');
    }

    let result;
    if (round.game === 'dice') {
      result = rollDice(round.count);
    } else {
      if (!round.deck || round.deck.length < round.count) {
        throw httpError(409, '牌不够发了，请让房主开始下一局');
      }
      result = round.deck.splice(0, round.count);
    }

    const hand = {
      userId,
      name: player.name,
      avatar: player.avatar || '',
      result,
      revealed: false,
      standing: false,
      bust: false,
      natural: false,
      niuRank: 0,
      niuLabel: null,
      handRank: null,
      handLabel: null,
      handScore: 0,
      total: null,
      at: Date.now()
    };
    evaluateHand(hand, round.game, true);
    round.hands[userId] = hand;
    if (round.game !== 'tenhalf' && round.game !== 'blackjack') this.advanceTurn(room);
    this.recomputeRound(room);
    this.broadcastRound(room);
    return this.publicRound(round, userId);
  }

  hit(code, userId) {
    const room = this.getForUser(code, userId);
    const round = room.round;
    if (!round || round.status !== 'collecting') {
      throw httpError(409, '本局已结束，等待房主开始下一局');
    }
    if (round.game !== 'tenhalf' && round.game !== 'blackjack') {
      throw httpError(400, '当前玩法不支持要牌');
    }
    if (!this.isEligible(room, room.players.get(userId))) {
      throw httpError(409, '你是本局中途加入，请等下一局');
    }
    if (round.order && round.order.length && round.order[round.turnIndex] !== userId) {
      throw httpError(409, '还没轮到你，请按顺序来');
    }
    const hand = round.hands[userId];
    if (!hand) throw httpError(409, '先发牌');
    if (hand.standing || hand.bust) throw httpError(409, '你已经停牌了');
    if (!round.deck || round.deck.length === 0) throw httpError(409, '牌不够了，请停牌');

    hand.result.push(round.deck.pop());
    evaluateHand(hand, round.game, false);
    if (hand.standing || hand.bust) this.advanceTurn(room);
    this.recomputeRound(room);
    this.broadcastRound(room);
    return this.publicRound(round, userId);
  }

  stand(code, userId) {
    const room = this.getForUser(code, userId);
    const round = room.round;
    if (!round || round.status !== 'collecting') {
      throw httpError(409, '本局已结束，等待房主开始下一局');
    }
    if (round.game !== 'tenhalf' && round.game !== 'blackjack') {
      throw httpError(400, '当前玩法不支持停牌');
    }
    if (!this.isEligible(room, room.players.get(userId))) {
      throw httpError(409, '你是本局中途加入，请等下一局');
    }
    if (round.order && round.order.length && round.order[round.turnIndex] !== userId) {
      throw httpError(409, '还没轮到你，请按顺序来');
    }
    const hand = round.hands[userId];
    if (!hand) throw httpError(409, '先发牌');
    if (!hand.standing) {
      hand.standing = true;
      this.advanceTurn(room);
      this.recomputeRound(room);
      this.broadcastRound(room);
    }
    return this.publicRound(round, userId);
  }

  play(code, userId, indices) {
    const room = this.getForUser(code, userId);
    const round = room.round;
    if (!round || round.status !== 'collecting') throw httpError(409, '本局已结束');
    if (round.game !== 'paodekuai') throw httpError(400, '当前玩法不支持出牌');
    if (round.waitingFor) throw httpError(409, '等待玩家重连');
    if (round.order && round.order.length && round.order[round.turnIndex] !== userId) {
      throw httpError(409, '还没轮到你，请按顺序来');
    }
    const hand = round.hands[userId];
    if (!hand) throw httpError(409, '你不在这个房间里');
    if (!Array.isArray(indices) || indices.length === 0) throw httpError(400, '请选择要出的牌');

    const unique = new Set();
    const cards = [];
    for (const raw of indices) {
      const idx = Number(raw);
      if (!Number.isInteger(idx) || idx < 0 || idx >= hand.result.length || unique.has(idx)) {
        throw httpError(400, '选择的牌无效');
      }
      unique.add(idx);
      cards.push(hand.result[idx]);
    }

    const combo = pdkCombo(cards);
    if (!combo) throw httpError(400, '牌型不合法');
    if (round.trick && !pdkBeats(combo, round.trick)) {
      throw httpError(400, '牌太小或牌型不匹配');
    }

    [...unique].sort((a, b) => b - a).forEach((idx) => hand.result.splice(idx, 1));
    hand.cardCount = hand.result.length;
    round.trick = Object.assign({}, combo, { cards:cards.slice(), ownerId:userId });
    round.passed = {};
    this.advanceTurn(room);
    this.recomputeRound(room);
    this.broadcastRound(room);
    return this.publicRound(round, userId);
  }

  pass(code, userId) {
    const room = this.getForUser(code, userId);
    const round = room.round;
    if (!round || round.status !== 'collecting') throw httpError(409, '本局已结束');
    if (round.game !== 'paodekuai') throw httpError(400, '当前玩法不支持不出');
    if (round.waitingFor) throw httpError(409, '等待玩家重连');
    if (round.order && round.order.length && round.order[round.turnIndex] !== userId) {
      throw httpError(409, '还没轮到你，请按顺序来');
    }
    if (!round.trick) throw httpError(409, '你是当前先手，必须出牌');
    round.passed[userId] = true;
    this.advanceTurn(room);
    this.broadcastRound(room);
    return this.publicRound(round, userId);
  }

  beautyPattern(chosen, drawn) {
    const cv = rankValue(chosen.rank);
    const dv = rankValue(drawn.rank);
    const diff = Math.abs(cv - dv);
    const straight = diff === 1 || diff === 2;
    const sameSuit = chosen.suit === drawn.suit;

    if (chosen.rank === drawn.rank) return '炸弹';
    if (straight && sameSuit) return '同花顺';
    if (straight) return '顺子';
    if (sameSuit) return '同花';
    return null;
  }

  qwTopUp(room) {
    const round = room.round;
    if (!round || !round.deck) return;
    round.order.forEach((id) => {
      const hand = round.hands[id];
      if (!hand) return;
      while (hand.result.length < 5 && round.deck.length > 0) {
        hand.result.push(round.deck.pop());
      }
      hand.cardCount = hand.result.length;
    });
  }

  qwShouldEndTrick(room) {
    const round = room.round;
    if (!round || !round.trick) return false;
    const active = round.order.filter((id) => {
      const p = room.players.get(id);
      const h = round.hands[id];
      return p && p.online && h && h.result.length > 0 && !round.passed[id];
    });
    return active.length <= 1;
  }

  qwEndTrick(room) {
    const round = room.round;
    const winner = round.trick && round.trick.userId;
    let loser = round.trick && round.trick.previousUserId;
    if (!loser && winner) {
      const idx = round.order.indexOf(winner);
      loser = round.order[(idx - 1 + round.order.length) % round.order.length];
    }
    round.loser = loser || null;
    round.loserIds = loser ? [loser] : [];
    round.trick = null;
    round.passed = {};
    this.qwTopUp(room);
    if (loser && round.order.includes(loser)) {
      const li = round.order.indexOf(loser);
      const p = room.players.get(loser);
      const h = round.hands[loser];
      if (p && p.online && h && h.result.length > 0) round.turnIndex = li;
      else this.qwAdvance(room);
    } else {
      this.qwAdvance(room);
    }
  }

  qwAdvance(room) {
    const round = room.round;
    if (!round || !round.order || !round.order.length) return;
    for (let step = 1; step <= round.order.length; step++) {
      const i = (round.turnIndex + step) % round.order.length;
      const id = round.order[i];
      const p = room.players.get(id);
      const h = round.hands[id];
      if (p && p.online && h && h.result.length > 0 && !round.passed[id]) {
        round.turnIndex = i;
        return;
      }
    }
  }

  qwCheckTurn(code, userId) {
    const room = this.getForUser(code, userId);
    const round = room.round;
    if (!round || round.status !== 'collecting') throw httpError(409, '本局已结束');
    if (round.game !== 'qw523') throw httpError(400, '当前玩法不支持出牌');
    if (!this.isEligible(room, room.players.get(userId))) throw httpError(409, '你是本局中途加入，请等下一局');
    if (round.order && round.order[round.turnIndex] !== userId) throw httpError(409, '还没轮到你');
    const hand = round.hands[userId];
    if (!hand || hand.result.length === 0) throw httpError(409, '你没有牌了');
    return { room, round, hand };
  }

  qwTrickCombo(trick) {
    if (!trick) return null;
    if (trick.combo) return trick.combo;
    return trick.card ? qwCombo([trick.card]) : null;
  }

  qwCheckGameEnd(room) {
    const round = room.round;
    if (!round || round.status !== 'collecting') return;
    const alive = round.order.filter((id) => round.hands[id] && round.hands[id].result.length > 0);
    if (alive.length > 1) return;
    const loser = alive[0] || null;
    round.status = 'done';
    round.loser = loser;
    round.loserIds = loser ? [loser] : [];
    round.loserTimes = loser ? round.hands[loser].result.length : 0;
    round.trick = null;
    round.passed = {};
    this.finishRound(room);
  }

  qwPlay(code, userId, indices) {
    const { room, round, hand } = this.qwCheckTurn(code, userId);
    const arr = Array.isArray(indices) ? indices : [indices];
    if (arr.length === 0) throw httpError(400, '请选择要出的牌');
    const unique = new Set();
    const cards = [];
    const idxs = [];
    for (const raw of arr) {
      const idx = Number(raw);
      if (!Number.isInteger(idx) || idx < 0 || idx >= hand.result.length || unique.has(idx)) {
        throw httpError(400, '选择的牌无效');
      }
      unique.add(idx);
      idxs.push(idx);
      cards.push(hand.result[idx]);
    }
    const combo = qwCombo(cards);
    if (!combo) throw httpError(400, '只能出单张、对子、三张或四张同点牌');
    const trick = round.trick;
    const trickCombo = this.qwTrickCombo(trick);
    if (trickCombo && !qwBeats(combo, trickCombo)) {
      throw httpError(400, '压不住上家，有牌必须管，没牌点不出');
    }

    idxs.sort((a, b) => b - a).forEach((idx) => hand.result.splice(idx, 1));
    hand.cardCount = hand.result.length;
    const player = room.players.get(userId);
    round.played.push({
      userId,
      name: player ? player.name : '玩家',
      avatar: player ? (player.avatar || '') : '',
      cards,
      card:cards[0],
      combo,
      beats: trick ? trick.userId : null
    });
    round.trick = {
      userId,
      card:cards[0],
      cards,
      combo,
      previousUserId: trick ? trick.userId : null
    };
    this.qwAdvance(room);
    if (this.qwShouldEndTrick(room)) this.qwEndTrick(room);
    this.qwCheckGameEnd(room);
    this.broadcastRound(room);
    return this.publicRound(round, userId);
  }

  qwPass(code, userId) {
    const { room, round } = this.qwCheckTurn(code, userId);
    if (!round.trick) throw httpError(409, '你是当前先手，必须出牌');
    const combo = this.qwTrickCombo(round.trick);
    if (qwHasBeating(round.hands[userId].result, combo)) {
      throw httpError(409, '有牌必须管，不能不出');
    }
    round.passed[userId] = true;
    this.qwAdvance(room);
    if (this.qwShouldEndTrick(room)) this.qwEndTrick(room);
    this.qwCheckGameEnd(room);
    this.broadcastRound(room);
    return this.publicRound(round, userId);
  }

  revealTable(code, userId) {
    const room = this.getForUser(code, userId);
    const round = room.round;
    if (!round || round.status !== 'collecting') throw httpError(409, '本局已结束');
    if (round.game !== 'meinvchanshen') throw httpError(400, '当前玩法无需亮牌');
    if (!this.isEligible(room, room.players.get(userId))) throw httpError(409, '你是本局中途加入，请等下一局');
    if (!round.tableRevealed) {
      round.tableRevealed = true;
      this.broadcastRound(room);
    }
    return this.publicRound(round, userId);
  }

  pick(code, userId, index) {
    const room = this.getForUser(code, userId);
    const round = room.round;
    if (!round || round.status !== 'collecting') throw httpError(409, '本局已结束');
    if (round.game !== 'meinvchanshen') throw httpError(400, '当前玩法不支持选牌');
    if (round.waitingFor) throw httpError(409, '等待玩家重连');
    if (round.order && round.order.length && round.order[round.turnIndex] !== userId) {
      throw httpError(409, '还没轮到你');
    }
    const idx = Number(index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= round.table.length) {
      throw httpError(400, '请选择台面上的牌');
    }
    if (!round.deck || round.deck.length === 0) {
      if (round.status !== 'done') {
        round.status = 'done';
        this.finishRound(room);
        this.broadcastRound(room);
      }
      throw httpError(409, '一副牌已用完，请房主开始新的一局');
    }
    const chosen = round.table[idx];
    const drawn = round.deck.pop();
    const pattern = this.beautyPattern(chosen, drawn);

    if (!round.tableHistory) round.tableHistory = [[], [], []];
    if (!round.tableHistory[idx]) round.tableHistory[idx] = [];
    round.tableHistory[idx].push(chosen);
    if (round.tableHistory[idx].length > 4) round.tableHistory[idx].shift();
    round.table[idx] = drawn;
    const player = room.players.get(userId);
    round.picks.push({
      userId,
      index:idx,
      name: player ? player.name : '玩家',
      avatar: player ? (player.avatar || '') : '',
      chosen,
      drawn,
      pattern,
      caught: !!pattern
    });
    if (!pattern) this.advanceTurn(room);
    this.broadcastRound(room);
    return this.publicRound(round, userId);
  }

  finishCustomIfReady(room) {
    const round = room.round;
    if (!round || round.status !== 'reveal' || round.persisted) return;
    if (round.game !== 'poker' && round.game !== 'dice') return;
    const allRevealed = Object.values(round.hands).every((h) => !!h.revealed);
    if (!allRevealed) return;
    round.status = 'done';
    this.finishRound(room);
    this.broadcastRound(room);
  }

  reveal(code, userId) {
    const room = this.getForUser(code, userId);
    const round = room.round;
    if (!round) throw httpError(409, '当前没有对局');
    if (round.status !== 'collecting' && round.status !== 'reveal') {
      throw httpError(409, '本局已结算');
    }
    if (round.game === 'paodekuai') throw httpError(409, '跑得快不需要亮牌');
    if (['tenhalf','blackjack'].includes(round.game) && round.status === 'collecting') {
      throw httpError(409, '等所有人停牌后再亮牌');
    }
    if (!this.isEligible(room, room.players.get(userId))) {
      throw httpError(409, '你是本局中途加入，请等下一局');
    }
    const hand = round.hands[userId];
    if (!hand) throw httpError(409, '你还没发牌');
    if (!hand.revealed) {
      hand.revealed = true;
      this.recomputeRound(room);
      this.finishCustomIfReady(room);
      this.broadcastRound(room);
    }
    return this.publicRound(round, userId);
  }

  recomputeRound(room) {
    const round = room.round;
    if (!round || (round.status !== 'collecting' && round.status !== 'reveal')) return;
    if (round.waitingFor) return;
    if (round.game === 'meinvchanshen' || round.game === 'qw523') return;
    if (round.game === 'paodekuai') {
      const finished = Object.values(round.hands).some((h) => h.result.length === 0);
      if (finished && round.status !== 'done') {
        round.status = 'done';
        this.finishRound(room);
      }
      return;
    }
    const online = [...room.players.values()].filter((p) => p.online);
    if (online.length === 0) return;
    const needsAction = (id) => {
      const hand = round.hands[id];
      if (round.game === 'tenhalf' || round.game === 'blackjack') {
        return !hand || (!hand.standing && !hand.bust);
      }
      return !hand;
    };
    const pending = (round.order || online.map((p) => p.id)).filter((id) => {
      const p = room.players.get(id);
      if (!p || !p.online || !this.isEligible(room, p)) return false;
      return needsAction(id);
    });
    if (pending.length === 0) {
      if (JUDGED_GAMES.has(round.game)) {
        const allRevealed = Object.values(round.hands).every((h) => !!h.revealed);
        if (allRevealed) {
          round.status = 'done';
          this.finishRound(room);
        } else if (round.status !== 'reveal') {
          round.status = 'reveal';
        }
      } else {
        if (round.status !== 'reveal') round.status = 'reveal';
      }
    }
  }

  finishRound(room) {
    const round = room.round;
    if (!round || round.persisted) return;
    if (round.reconnectTimer) clearTimeout(round.reconnectTimer);
    round.reconnectTimer = null;
    const outcome = computeOutcome(round);
    round.winnerIds = outcome.winnerIds;
    round.loserIds = outcome.loserIds;
    round.ranking = outcome.ranking;
    this.insertRound.run(
      room.code,
      round.game,
      round.count,
      JSON.stringify({
        hands: Object.values(round.hands),
        winnerIds: round.winnerIds,
        loserIds: round.loserIds,
        ranking: round.ranking || [],
        participants: round.participants || []
      }),
      round.byId,
      round.at
    );
    round.persisted = true;

    const ring = this.ringOrder(room);
    let nextStarter = null;
    if (round.loserIds && round.loserIds.length > 0 && round.ranking && round.ranking.length > 0) {
      const minRank = Math.min(...round.ranking
        .filter((r) => round.loserIds.includes(r.userId))
        .map((r) => r.rank));
      const candidates = round.ranking
        .filter((r) => round.loserIds.includes(r.userId) && r.rank === minRank)
        .map((r) => r.userId);
      for (const id of ring) {
        if (candidates.includes(id)) { nextStarter = id; break; }
      }
    }
    if (!nextStarter) {
      const prev = round.order && round.order.length ? round.order[0] : room.hostId;
      const idx = Math.max(0, ring.indexOf(prev));
      nextStarter = ring[(idx + 1) % ring.length] || ring[0] || room.hostId;
    }
    room.starterId = nextStarter;

    room.history.unshift(this.publicRound(round, null,
      JUDGED_GAMES.has(round.game) && round.game !== 'paodekuai'));
    if (room.history.length > 100) room.history.pop();
  }

  history(code, userId) {
    const room = this.getForUser(code, userId);
    return room.history;
  }

  publicRound(round, viewerId, forceReveal) {
    if (!round) return null;
    const participants = (round.participants || []).map((p) => ({ id: p.id, name: p.name, avatar: p.avatar || '' }));
    const seen = new Set(participants.map((p) => p.id));
    const hands = Object.values(round.hands).map((h) => {
      const autoReveal = false;
      const revealed = !!forceReveal || !!h.revealed || autoReveal;
      const canSee = revealed || h.userId === viewerId;
      return {
        userId: h.userId,
        name: h.name,
        avatar: h.avatar || '',
        result: canSee ? h.result : null,
        revealed,
        standing: !!h.standing,
        bust: !!h.bust,
        natural: canSee ? !!h.natural : false,
        total: canSee ? (h.total ?? null) : null,
        totalLabel: canSee ? handTotalLabel(round.game, h) : null,
        niu: canSee ? (h.niuRank || 0) : null,
        niuLabel: canSee ? (h.niuLabel || null) : null,
        handRank: canSee ? (h.handRank ?? null) : null,
        handLabel: canSee ? (h.handLabel || null) : null,
        handScore: canSee ? (h.handScore ?? null) : null,
        highlight: canSee ? (h.highlight || []) : [],
        cardCount: h.cardCount != null ? h.cardCount : (h.result ? h.result.length : 0),
        at: h.at
      };
    });
    for (const hand of hands) {
      if (!seen.has(hand.userId)) {
        participants.push({ id: hand.userId, name: hand.name, avatar: hand.avatar || '' });
        seen.add(hand.userId);
      }
    }
    return {
      no: round.no,
      game: round.game,
      count: round.count,
      status: round.status,
      byId: round.byId,
      at: round.at,
      winnerIds: round.winnerIds || [],
      loserIds: round.loserIds || [],
      loserCount: round.loserCount ?? 1,
      ranking: round.ranking || [],
      order: (round.order || []).slice(),
      turnIndex: round.turnIndex ?? null,
      turnUserId: round.order ? (round.order[round.turnIndex] || null) : null,
      waitingFor: round.waitingFor || null,
      waitUntil: round.waitUntil || null,
      trick: round.trick || null,
      passed: round.passed || {},
      table: round.table || [],
      tableHistory: round.tableHistory || [],
      trick: round.trick || null,
      passed: round.passed || {},
      played: round.played || [],
      loser: round.loser || null,
      loserName: round.loser
        ? (Object.values(round.hands).find((h) => h.userId === round.loser)?.name || '')
        : '',
      loserTimes: round.loserTimes || 0,

      tableRevealed: !!round.tableRevealed,
      picks: round.picks || [],
      participants,
      hands
    };
  }

  renameUser(userId, name) {
    const code = this.userRoom.get(userId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) return;
    const player = room.players.get(userId);
    if (!player) return;
    player.name = name;
    if (room.round && room.round.hands[userId]) {
      room.round.hands[userId].name = name;
    }
    if (room.round && room.round.participants) {
      for (const participant of room.round.participants) {
        if (participant.id === userId) participant.name = name;
      }
    }
    this.broadcastState(room);
  }

  updateAvatar(userId, avatar) {
    const code = this.userRoom.get(userId);
    if (!code) return;
    const room = this.rooms.get(code);
    if (!room) return;
    const player = room.players.get(userId);
    if (!player) return;
    player.avatar = avatar;
    if (room.round && room.round.hands[userId]) room.round.hands[userId].avatar = avatar;
    if (room.round && room.round.participants) {
      for (const participant of room.round.participants) {
        if (participant.id === userId) participant.avatar = avatar;
      }
    }
    this.broadcastState(room);
  }

  snapshot(room, viewerId) {
    return {
      code: room.code,
      hostId: room.hostId,
      status: room.status,
      game: room.game,
      round: this.publicRound(room.round, viewerId),
      roundNo: room.roundNo,
      starterId: room.starterId,
      loserCount: room.loserCount,
      historyCount: room.history.length,
      maxPlayers: MAX_PLAYERS,
      players: [...room.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map((p) => ({
          id: p.id,
          name: p.name,
          avatar: p.avatar || '',
          online: p.online,
          isHost: p.id === room.hostId,
          waitingNextRound: room.roundNo < (p.waitUntilRound || 0)
        })),
      you: {
        id: viewerId,
        isHost: viewerId === room.hostId,
        waitingNextRound: room.roundNo < ((room.players.get(viewerId) || {}).waitUntilRound || 0)
      }
    };
  }

  broadcastState(room) {
    for (const player of room.players.values()) {
      send(player.socket, { type: 'room_state', room: this.snapshot(room, player.id) });
    }
  }

  broadcastRound(room) {
    for (const player of room.players.values()) {
      send(player.socket, {
        type: 'round',
        room: this.snapshot(room, player.id),
        round: this.publicRound(room.round, player.id)
      });
    }
  }

  scheduleCleanup(room) {
    if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
    room.cleanupTimer = setTimeout(() => {
      const anyOnline = [...room.players.values()].some((p) => p.online);
      if (!anyOnline) this.destroy(room);
    }, ROOM_IDLE_MS);
    room.cleanupTimer.unref?.();
  }

  destroy(room) {
    if (room.hostTimer) clearTimeout(room.hostTimer);
    if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
    for (const id of room.players.keys()) this.userRoom.delete(id);
    this.rooms.delete(room.code);
    this.log.info?.(`[room ${room.code}] destroyed`);
  }
}
