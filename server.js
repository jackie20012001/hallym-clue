const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const DATA = require('./shared/gameData');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/shared', express.static(path.join(__dirname, 'shared')));

const rooms = new Map();

function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? randomCode() : code;
}

function randomToken() {
  return crypto.randomBytes(12).toString('hex');
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function nowTime() {
  const d = new Date();
  return d.toTimeString().slice(0, 5);
}

function addLog(room, text, type = 'info') {
  room.logs.unshift({ id: Date.now() + Math.random(), time: nowTime(), text, type });
  if (room.logs.length > 80) room.logs.pop();
}

function createInitialTokens() {
  const tokens = {};
  for (const s of DATA.SUSPECTS) {
    tokens[s.id] = { x: s.startX, y: s.startY, roomId: null };
  }
  return tokens;
}

function createInitialWeapons() {
  const weapons = {};
  for (const w of DATA.WEAPONS) {
    weapons[w.id] = w.defaultRoom;
  }
  return weapons;
}

function getOccupiedHallways(room, excludeSuspectId) {
  const set = new Set();
  for (const [sid, pos] of Object.entries(room.tokens)) {
    if (sid === excludeSuspectId) continue;
    if (!pos.roomId && pos.x != null && pos.y != null) {
      set.add(`${pos.x},${pos.y}`);
    }
  }
  return set;
}

function buildPublicState(room) {
  const currentPlayer = room.players[room.currentTurnIndex] || null;
  return {
    code: room.code,
    phase: room.phase,
    hostId: room.hostId,
    options: room.options,
    players: room.players.map(p => ({
      id: p.id,
      nickname: p.nickname,
      suspectId: p.suspectId,
      isBot: p.isBot,
      connected: p.connected,
      eliminated: p.eliminated,
      wasSummoned: p.wasSummoned,
      cardCount: p.hand.length
    })),
    tokens: room.tokens,
    weapons: room.weapons,
    currentTurnIndex: room.currentTurnIndex,
    currentPlayerId: currentPlayer ? currentPlayer.id : null,
    dice: room.dice,
    reachableTiles: room.reachableTiles,
    reachableRooms: room.reachableRooms,
    publicExtraCards: room.publicExtraCards,
    pendingSuggestion: room.pendingSuggestion
      ? {
          suggesterId: room.pendingSuggestion.suggesterId,
          suspectId: room.pendingSuggestion.suspectId,
          weaponId: room.pendingSuggestion.weaponId,
          roomId: room.pendingSuggestion.roomId,
          disproverId: room.pendingSuggestion.disproverId
        }
      : null,
    winnerId: room.winnerId,
    solution: room.phase === 'GAME_OVER' ? room.solution : null,
    allHands: room.phase === 'GAME_OVER'
      ? Object.fromEntries(room.players.map(p => [p.id, p.hand]))
      : null,
    logs: room.logs
  };
}

function broadcastRoom(room) {
  io.to(room.code).emit('room:state', buildPublicState(room));
}

function emitPrivateData(room, player) {
  if (player.isBot || !player.socketId) return;
  io.to(player.socketId).emit('private:sync', {
    hand: player.hand,
    reveals: player.reveals
  });
  if (
    room.phase === 'DISPROVING' &&
    room.pendingSuggestion &&
    room.pendingSuggestion.disproverId === player.id
  ) {
    io.to(player.socketId).emit('private:disproveRequest', {
      suggesterId: room.pendingSuggestion.suggesterId,
      suggesterName: room.players.find(p => p.id === room.pendingSuggestion.suggesterId)?.nickname || '',
      suspectId: room.pendingSuggestion.suspectId,
      weaponId: room.pendingSuggestion.weaponId,
      roomId: room.pendingSuggestion.roomId,
      matchingCards: room.pendingSuggestion.matchingCards
    });
  }
}

function advanceTurn(room) {
  const aliveCount = room.players.filter(p => !p.eliminated).length;
  if (aliveCount === 0) {
    room.phase = 'GAME_OVER';
    room.winnerId = null;
    addLog(room, '모든 플레이어가 탈락했습니다! 중앙 대학본부 비밀 봉투를 공개합니다.', 'alert');
    broadcastRoom(room);
    return;
  }

  let nextIdx = room.currentTurnIndex;
  for (let i = 0; i < room.players.length; i++) {
    nextIdx = (nextIdx + 1) % room.players.length;
    if (!room.players[nextIdx].eliminated) break;
  }

  room.currentTurnIndex = nextIdx;
  room.phase = 'TURN_START';
  room.dice = null;
  room.reachableTiles = [];
  room.reachableRooms = [];
  room.pendingSuggestion = null;

  const nextP = room.players[nextIdx];
  addLog(room, `👉 ${nextP.nickname} (${DATA.SUSPECT_BY_ID[nextP.suspectId].name})님의 차례입니다.`, 'turn');
  broadcastRoom(room);
  scheduleBotIfNeeded(room);
}

function handleSuggestion(room, player, suspectId, weaponId) {
  const pos = room.tokens[player.suspectId];
  if (!pos || !pos.roomId) return;
  const roomId = pos.roomId;

  // Summon suspect & weapon into current room
  room.tokens[suspectId] = { x: null, y: null, roomId };
  room.weapons[weaponId] = roomId;

  // Mark summoned player if someone else controls that suspect
  const summonedPlayer = room.players.find(p => p.suspectId === suspectId);
  if (summonedPlayer && summonedPlayer.id !== player.id) {
    summonedPlayer.wasSummoned = true;
  }

  player.wasSummoned = false;

  const sName = DATA.SUSPECT_BY_ID[suspectId].name;
  const wName = DATA.WEAPON_BY_ID[weaponId].name;
  const rName = DATA.ROOM_BY_ID[roomId].name;

  addLog(room, `🔍 ${player.nickname}님의 추리: [${sName} / ${wName} / ${rName}]`, 'suggest');

  // Clockwise search for first player who can disprove
  const targetCards = [suspectId, weaponId, roomId];
  let disprover = null;
  let matchingCards = [];

  for (let offset = 1; offset < room.players.length; offset++) {
    const idx = (room.currentTurnIndex + offset) % room.players.length;
    const candidate = room.players[idx];
    const matches = candidate.hand.filter(cid => targetCards.includes(cid));
    if (matches.length > 0) {
      disprover = candidate;
      matchingCards = matches;
      break;
    } else {
      addLog(room, `   ↳ ${candidate.nickname}님은 일치하는 카드가 없어 패스했습니다.`, 'muted');
    }
  }

  if (!disprover) {
    addLog(room, `❗ 아무도 반박할 수 있는 카드가 없습니다!`, 'alert');
    room.phase = 'TURN_END';
    room.pendingSuggestion = null;
    broadcastRoom(room);
    scheduleBotIfNeeded(room);
    return;
  }

  room.phase = 'DISPROVING';
  room.pendingSuggestion = {
    suggesterId: player.id,
    suspectId,
    weaponId,
    roomId,
    disproverId: disprover.id,
    matchingCards
  };

  addLog(room, `✋ ${disprover.nickname}님이 반박할 카드를 선택 중입니다...`, 'info');
  broadcastRoom(room);

  if (disprover.isBot) {
    setTimeout(() => {
      if (room.phase === 'DISPROVING' && room.pendingSuggestion?.disproverId === disprover.id) {
        const chosen = matchingCards[Math.floor(Math.random() * matchingCards.length)];
        handleDisprove(room, disprover, chosen);
      }
    }, 1100);
  } else if (disprover.socketId) {
    io.to(disprover.socketId).emit('private:disproveRequest', {
      suggesterId: player.id,
      suggesterName: player.nickname,
      suspectId,
      weaponId,
      roomId,
      matchingCards
    });
  }
}

function handleDisprove(room, disprover, cardId) {
  if (room.phase !== 'DISPROVING' || !room.pendingSuggestion) return;
  if (room.pendingSuggestion.disproverId !== disprover.id) return;
  if (!room.pendingSuggestion.matchingCards.includes(cardId)) return;

  const suggester = room.players.find(p => p.id === room.pendingSuggestion.suggesterId);
  if (suggester) {
    const revealEntry = {
      id: Date.now() + Math.random(),
      time: nowTime(),
      fromNickname: disprover.nickname,
      fromSuspectId: disprover.suspectId,
      cardId,
      cardName: DATA.CARD_BY_ID[cardId].name
    };
    suggester.reveals.unshift(revealEntry);

    if (!suggester.isBot && suggester.socketId) {
      io.to(suggester.socketId).emit('private:disproveReveal', revealEntry);
      io.to(suggester.socketId).emit('private:sync', {
        hand: suggester.hand,
        reveals: suggester.reveals
      });
    }
  }

  addLog(room, `🃏 ${disprover.nickname}님이 ${suggester ? suggester.nickname : '추리자'}님에게 비공개로 카드 1장을 보여주었습니다.`, 'disprove');
  room.phase = 'TURN_END';
  room.pendingSuggestion = null;
  broadcastRoom(room);
  scheduleBotIfNeeded(room);
}

function handleAccusation(room, player, suspectId, weaponId, roomId) {
  const sName = DATA.SUSPECT_BY_ID[suspectId].name;
  const wName = DATA.WEAPON_BY_ID[weaponId].name;
  const rName = DATA.ROOM_BY_ID[roomId].name;

  addLog(room, `⚖️ ${player.nickname}님의 최종 고발: [${sName} / ${wName} / ${rName}]`, 'alert');

  const sol = room.solution;
  if (sol.suspectId === suspectId && sol.weaponId === weaponId && sol.roomId === roomId) {
    room.phase = 'GAME_OVER';
    room.winnerId = player.id;
    addLog(room, `🎉 정답입니다! ${player.nickname}님이 사건을 해결하고 승리했습니다!`, 'win');
    broadcastRoom(room);
  } else {
    player.eliminated = true;
    addLog(room, `❌ 오답입니다! ${player.nickname}님은 탈락했습니다. (앞으로 반박에만 참여합니다)`, 'alert');
    advanceTurn(room);
  }
}

// ---------------- Simple AI Bot for Easy Testing ----------------
function scheduleBotIfNeeded(room) {
  if (room.phase === 'LOBBY' || room.phase === 'GAME_OVER' || room.phase === 'DISPROVING') return;
  const cur = room.players[room.currentTurnIndex];
  if (!cur || !cur.isBot || cur.eliminated) return;

  setTimeout(() => {
    if (!rooms.has(room.code)) return;
    if (room.players[room.currentTurnIndex]?.id !== cur.id) return;

    if (room.phase === 'TURN_START') {
      // Check if bot already knows all 21 other cards!
      const known = new Set([
        ...cur.hand,
        ...room.publicExtraCards,
        ...cur.reveals.map(r => r.cardId)
      ]);
      const remS = DATA.SUSPECTS.filter(s => !known.has(s.id));
      const remW = DATA.WEAPONS.filter(w => !known.has(w.id));
      const remR = DATA.ROOMS.filter(r => !known.has(r.id));
      if (remS.length === 1 && remW.length === 1 && remR.length === 1) {
        handleAccusation(room, cur, remS[0].id, remW[0].id, remR[0].id);
        return;
      }

      const pos = room.tokens[cur.suspectId];
      if (cur.wasSummoned && pos.roomId) {
        room.phase = 'SUGGESTION';
        broadcastRoom(room);
        scheduleBotIfNeeded(room);
        return;
      }

      // Roll dice
      const d1 = Math.floor(Math.random() * 6) + 1;
      const d2 = Math.floor(Math.random() * 6) + 1;
      room.dice = { d1, d2, total: d1 + d2 };
      const occupied = getOccupiedHallways(room, cur.suspectId);
      const res = DATA.computeReachable(pos, room.dice.total, occupied);
      room.reachableTiles = res.reachableTiles;
      room.reachableRooms = res.reachableRooms;
      addLog(room, `🎲 ${cur.nickname}님이 주사위 ${d1}+${d2} = ${d1 + d2}을 굴렸습니다.`, 'info');

      if (res.reachableRooms.length === 0 && res.reachableTiles.length === 0) {
        room.phase = 'TURN_END';
      } else {
        room.phase = 'MOVING';
      }
      broadcastRoom(room);
      scheduleBotIfNeeded(room);
      return;
    }

    if (room.phase === 'MOVING') {
      if (room.reachableRooms.length > 0) {
        const rid = room.reachableRooms[Math.floor(Math.random() * room.reachableRooms.length)];
        room.tokens[cur.suspectId] = { x: null, y: null, roomId: rid };
        cur.wasSummoned = false;
        room.reachableTiles = [];
        room.reachableRooms = [];
        addLog(room, `🚪 ${cur.nickname}님이 ${DATA.ROOM_BY_ID[rid].name}에 입장했습니다.`, 'info');
        room.phase = 'SUGGESTION';
      } else if (room.reachableTiles.length > 0) {
        // Pick tile farthest from start or closest to a doorway
        const tile = room.reachableTiles[Math.floor(Math.random() * room.reachableTiles.length)];
        room.tokens[cur.suspectId] = { x: tile.x, y: tile.y, roomId: null };
        cur.wasSummoned = false;
        room.reachableTiles = [];
        room.reachableRooms = [];
        room.phase = 'TURN_END';
      } else {
        room.phase = 'TURN_END';
      }
      broadcastRoom(room);
      scheduleBotIfNeeded(room);
      return;
    }

    if (room.phase === 'SUGGESTION') {
      const known = new Set([
        ...cur.hand,
        ...room.publicExtraCards,
        ...cur.reveals.map(r => r.cardId)
      ]);
      const candS = DATA.SUSPECTS.filter(s => !known.has(s.id));
      const candW = DATA.WEAPONS.filter(w => !known.has(w.id));
      const s = (candS.length ? candS : DATA.SUSPECTS)[Math.floor(Math.random() * (candS.length || DATA.SUSPECTS.length))];
      const w = (candW.length ? candW : DATA.WEAPONS)[Math.floor(Math.random() * (candW.length || DATA.WEAPONS.length))];
      handleSuggestion(room, cur, s.id, w.id);
      return;
    }

    if (room.phase === 'TURN_END') {
      advanceTurn(room);
    }
  }, 950);
}

// ---------------- Socket.io Handlers ----------------
io.on('connection', (socket) => {
  socket.on('room:create', ({ nickname }) => {
    const cleanName = (nickname || '').trim().slice(0, 12) || '탐정';
    const code = randomCode();
    const token = randomToken();
    const player = {
      id: randomToken(),
      token,
      socketId: socket.id,
      nickname: cleanName,
      suspectId: DATA.SUSPECTS[0].id,
      isBot: false,
      connected: true,
      eliminated: false,
      wasSummoned: false,
      hand: [],
      reveals: []
    };

    const room = {
      code,
      phase: 'LOBBY',
      hostId: player.id,
      options: { publicExtraCards: true },
      players: [player],
      tokens: createInitialTokens(),
      weapons: createInitialWeapons(),
      solution: null,
      publicExtraCards: [],
      currentTurnIndex: 0,
      dice: null,
      reachableTiles: [],
      reachableRooms: [],
      pendingSuggestion: null,
      winnerId: null,
      logs: []
    };

    addLog(room, `🏠 ${cleanName}님이 방 [${code}]을 생성했습니다.`, 'info');
    rooms.set(code, room);
    socket.join(code);
    socket.data = { roomCode: code, playerId: player.id };

    socket.emit('room:joined', { roomCode: code, playerId: player.id, playerToken: token });
    broadcastRoom(room);
  });

  socket.on('room:join', ({ roomCode, nickname, playerToken }) => {
    const code = (roomCode || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      socket.emit('error:msg', '존재하지 않는 방 코드입니다.');
      return;
    }

    // Reconnect check
    if (playerToken) {
      const existing = room.players.find(p => p.token === playerToken);
      if (existing) {
        existing.socketId = socket.id;
        existing.connected = true;
        socket.join(code);
        socket.data = { roomCode: code, playerId: existing.id };
        socket.emit('room:joined', { roomCode: code, playerId: existing.id, playerToken: existing.token });
        addLog(room, `🔄 ${existing.nickname}님이 재접속했습니다.`, 'muted');
        broadcastRoom(room);
        emitPrivateData(room, existing);
        return;
      }
    }

    if (room.phase !== 'LOBBY') {
      socket.emit('error:msg', '이미 게임이 진행 중인 방입니다.');
      return;
    }
    if (room.players.length >= 6) {
      socket.emit('error:msg', '방 인원이 가득 찼습니다 (최대 6명).');
      return;
    }

    const cleanName = (nickname || '').trim().slice(0, 12) || `탐정${room.players.length + 1}`;
    const usedSuspects = new Set(room.players.map(p => p.suspectId));
    const freeSuspect = DATA.SUSPECTS.find(s => !usedSuspects.has(s.id)) || DATA.SUSPECTS[0];
    const token = randomToken();

    const player = {
      id: randomToken(),
      token,
      socketId: socket.id,
      nickname: cleanName,
      suspectId: freeSuspect.id,
      isBot: false,
      connected: true,
      eliminated: false,
      wasSummoned: false,
      hand: [],
      reveals: []
    };

    room.players.push(player);
    socket.join(code);
    socket.data = { roomCode: code, playerId: player.id };
    addLog(room, `👋 ${cleanName}님이 입장했습니다.`, 'info');

    socket.emit('room:joined', { roomCode: code, playerId: player.id, playerToken: token });
    broadcastRoom(room);
  });

  function getContext() {
    const { roomCode, playerId } = socket.data || {};
    if (!roomCode || !playerId) return null;
    const room = rooms.get(roomCode);
    if (!room) return null;
    const player = room.players.find(p => p.id === playerId);
    if (!player) return null;
    return { room, player };
  }

  socket.on('lobby:selectChar', ({ suspectId }) => {
    const ctx = getContext();
    if (!ctx || ctx.room.phase !== 'LOBBY') return;
    if (!DATA.SUSPECT_BY_ID[suspectId]) return;
    const taken = ctx.room.players.some(p => p.id !== ctx.player.id && p.suspectId === suspectId);
    if (taken) {
      socket.emit('error:msg', '이미 다른 플레이어가 선택한 캐릭터입니다.');
      return;
    }
    ctx.player.suspectId = suspectId;
    broadcastRoom(ctx.room);
  });

  socket.on('lobby:toggleOption', ({ publicExtraCards }) => {
    const ctx = getContext();
    if (!ctx || ctx.room.phase !== 'LOBBY' || ctx.room.hostId !== ctx.player.id) return;
    ctx.room.options.publicExtraCards = !!publicExtraCards;
    broadcastRoom(ctx.room);
  });

  socket.on('lobby:addBot', () => {
    const ctx = getContext();
    if (!ctx || ctx.room.phase !== 'LOBBY' || ctx.room.hostId !== ctx.player.id) return;
    if (ctx.room.players.length >= 6) return;
    const used = new Set(ctx.room.players.map(p => p.suspectId));
    const free = DATA.SUSPECTS.find(s => !used.has(s.id));
    if (!free) return;

    const botNum = ctx.room.players.filter(p => p.isBot).length + 1;
    ctx.room.players.push({
      id: 'bot_' + randomToken(),
      token: null,
      socketId: null,
      nickname: `🤖AI봇 ${botNum}`,
      suspectId: free.id,
      isBot: true,
      connected: true,
      eliminated: false,
      wasSummoned: false,
      hand: [],
      reveals: []
    });
    broadcastRoom(ctx.room);
  });

  socket.on('lobby:removeBot', ({ botId }) => {
    const ctx = getContext();
    if (!ctx || ctx.room.phase !== 'LOBBY' || ctx.room.hostId !== ctx.player.id) return;
    ctx.room.players = ctx.room.players.filter(p => !(p.id === botId && p.isBot));
    broadcastRoom(ctx.room);
  });

  socket.on('game:start', () => {
    const ctx = getContext();
    if (!ctx || ctx.room.phase !== 'LOBBY' || ctx.room.hostId !== ctx.player.id) return;
    const { room } = ctx;
    if (room.players.length < 2) {
      socket.emit('error:msg', '최소 2명 이상 필요합니다. (혼자 테스트하려면 🤖 AI 봇을 추가하세요!)');
      return;
    }

    // Secret envelope
    const sDeck = shuffle(DATA.SUSPECTS.map(s => s.id));
    const wDeck = shuffle(DATA.WEAPONS.map(w => w.id));
    const rDeck = shuffle(DATA.ROOMS.map(r => r.id));

    room.solution = {
      suspectId: sDeck.pop(),
      weaponId: wDeck.pop(),
      roomId: rDeck.pop()
    };

    const remaining = shuffle([...sDeck, ...wDeck, ...rDeck]); // 21 cards
    room.players.forEach(p => {
      p.hand = [];
      p.reveals = [];
      p.eliminated = false;
      p.wasSummoned = false;
    });

    const n = room.players.length;
    const perPlayer = Math.floor(remaining.length / n);
    room.publicExtraCards = [];

    if (room.options.publicExtraCards) {
      for (let i = 0; i < n; i++) {
        room.players[i].hand = remaining.splice(0, perPlayer);
      }
      room.publicExtraCards = remaining; // leftover cards shown publicly
    } else {
      let idx = 0;
      while (remaining.length > 0) {
        room.players[idx % n].hand.push(remaining.pop());
        idx++;
      }
    }

    room.tokens = createInitialTokens();
    room.weapons = createInitialWeapons();
    room.currentTurnIndex = 0;
    room.phase = 'TURN_START';
    room.dice = null;
    room.reachableTiles = [];
    room.reachableRooms = [];
    room.pendingSuggestion = null;
    room.winnerId = null;

    addLog(room, `🎬 한림대학교 클루 사건이 시작되었습니다! (정답 3장은 중앙 대학본부에 봉인됨)`, 'win');
    if (room.publicExtraCards.length > 0) {
      const names = room.publicExtraCards.map(id => DATA.CARD_BY_ID[id].name).join(', ');
      addLog(room, `📢 남는 카드 공개: ${names}`, 'info');
    }
    const first = room.players[0];
    addLog(room, `👉 ${first.nickname} (${DATA.SUSPECT_BY_ID[first.suspectId].name})님의 차례입니다.`, 'turn');

    broadcastRoom(room);
    room.players.forEach(p => emitPrivateData(room, p));
    scheduleBotIfNeeded(room);
  });

  socket.on('turn:roll', () => {
    const ctx = getContext();
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'TURN_START' || room.players[room.currentTurnIndex]?.id !== player.id) return;

    const d1 = Math.floor(Math.random() * 6) + 1;
    const d2 = Math.floor(Math.random() * 6) + 1;
    room.dice = { d1, d2, total: d1 + d2 };

    const pos = room.tokens[player.suspectId];
    const occupied = getOccupiedHallways(room, player.suspectId);
    const res = DATA.computeReachable(pos, room.dice.total, occupied);
    room.reachableTiles = res.reachableTiles;
    room.reachableRooms = res.reachableRooms;

    addLog(room, `🎲 ${player.nickname}님이 주사위 ${d1} + ${d2} = ${d1 + d2}을 굴렸습니다.`, 'info');

    if (res.reachableTiles.length === 0 && res.reachableRooms.length === 0) {
      addLog(room, `⚠️ 주변이 막혀 이동할 수 있는 칸이 없습니다.`, 'muted');
      room.phase = 'TURN_END';
    } else {
      room.phase = 'MOVING';
    }
    broadcastRoom(room);
  });

  socket.on('turn:secretPassage', () => {
    const ctx = getContext();
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'TURN_START' || room.players[room.currentTurnIndex]?.id !== player.id) return;

    const pos = room.tokens[player.suspectId];
    if (!pos.roomId) return;
    const curRoom = DATA.ROOM_BY_ID[pos.roomId];
    if (!curRoom || !curRoom.secretPassageTo) return;

    const destId = curRoom.secretPassageTo;
    room.tokens[player.suspectId] = { x: null, y: null, roomId: destId };
    player.wasSummoned = false;
    room.phase = 'SUGGESTION';
    addLog(room, `🌀 ${player.nickname}님이 비밀통로로 ${DATA.ROOM_BY_ID[destId].name}에 이동했습니다!`, 'info');
    broadcastRoom(room);
  });

  socket.on('turn:summonSuggest', () => {
    const ctx = getContext();
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'TURN_START' || room.players[room.currentTurnIndex]?.id !== player.id) return;
    const pos = room.tokens[player.suspectId];
    if (!player.wasSummoned || !pos.roomId) return;

    room.phase = 'SUGGESTION';
    addLog(room, `📌 ${player.nickname}님이 소환된 방(${DATA.ROOM_BY_ID[pos.roomId].name})에서 바로 추리를 진행합니다.`, 'info');
    broadcastRoom(room);
  });

  socket.on('turn:move', ({ targetType, x, y, roomId }) => {
    const ctx = getContext();
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'MOVING' || room.players[room.currentTurnIndex]?.id !== player.id) return;

    if (targetType === 'room') {
      if (!room.reachableRooms.includes(roomId)) return;
      room.tokens[player.suspectId] = { x: null, y: null, roomId };
      player.wasSummoned = false;
      room.reachableTiles = [];
      room.reachableRooms = [];
      room.phase = 'SUGGESTION';
      addLog(room, `🚪 ${player.nickname}님이 ${DATA.ROOM_BY_ID[roomId].name}에 입장했습니다.`, 'info');
      broadcastRoom(room);
    } else if (targetType === 'tile') {
      const ok = room.reachableTiles.some(t => t.x === x && t.y === y);
      if (!ok) return;
      room.tokens[player.suspectId] = { x, y, roomId: null };
      player.wasSummoned = false;
      room.reachableTiles = [];
      room.reachableRooms = [];
      room.phase = 'TURN_END';
      addLog(room, `👣 ${player.nickname}님이 복도 (${x}, ${y})로 이동했습니다.`, 'muted');
      broadcastRoom(room);
    }
  });

  socket.on('turn:suggest', ({ suspectId, weaponId }) => {
    const ctx = getContext();
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'SUGGESTION' || room.players[room.currentTurnIndex]?.id !== player.id) return;
    if (!DATA.SUSPECT_BY_ID[suspectId] || !DATA.WEAPON_BY_ID[weaponId]) return;
    handleSuggestion(room, player, suspectId, weaponId);
  });

  socket.on('turn:skipSuggestion', () => {
    const ctx = getContext();
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'SUGGESTION' || room.players[room.currentTurnIndex]?.id !== player.id) return;
    room.phase = 'TURN_END';
    addLog(room, `⏭️ ${player.nickname}님이 추리를 건너뛰었습니다.`, 'muted');
    broadcastRoom(room);
  });

  socket.on('turn:disprove', ({ cardId }) => {
    const ctx = getContext();
    if (!ctx) return;
    handleDisprove(ctx.room, ctx.player, cardId);
  });

  socket.on('turn:accuse', ({ suspectId, weaponId, roomId }) => {
    const ctx = getContext();
    if (!ctx) return;
    const { room, player } = ctx;
    const allowedPhases = ['TURN_START', 'MOVING', 'SUGGESTION', 'TURN_END'];
    if (!allowedPhases.includes(room.phase) || room.players[room.currentTurnIndex]?.id !== player.id) return;
    if (!DATA.SUSPECT_BY_ID[suspectId] || !DATA.WEAPON_BY_ID[weaponId] || !DATA.ROOM_BY_ID[roomId]) return;
    handleAccusation(room, player, suspectId, weaponId, roomId);
  });

  socket.on('turn:end', () => {
    const ctx = getContext();
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'TURN_END' || room.players[room.currentTurnIndex]?.id !== player.id) return;
    advanceTurn(room);
  });

  socket.on('game:backToLobby', () => {
    const ctx = getContext();
    if (!ctx || ctx.room.hostId !== ctx.player.id) return;
    const { room } = ctx;
    room.phase = 'LOBBY';
    room.solution = null;
    room.publicExtraCards = [];
    room.dice = null;
    room.reachableTiles = [];
    room.reachableRooms = [];
    room.pendingSuggestion = null;
    room.winnerId = null;
    room.tokens = createInitialTokens();
    room.weapons = createInitialWeapons();
    room.players.forEach(p => {
      p.hand = [];
      p.reveals = [];
      p.eliminated = false;
      p.wasSummoned = false;
    });
    addLog(room, `🔄 방장이 로비로 돌아갔습니다.`, 'info');
    broadcastRoom(room);
    room.players.forEach(p => emitPrivateData(room, p));
  });

  socket.on('chat:send', ({ text }) => {
    const ctx = getContext();
    if (!ctx) return;
    const msg = (text || '').trim().slice(0, 120);
    if (!msg) return;
    addLog(ctx.room, `💬 ${ctx.player.nickname}: ${msg}`, 'chat');
    broadcastRoom(ctx.room);
  });

  socket.on('disconnect', () => {
    const ctx = getContext();
    if (!ctx) return;
    ctx.player.connected = false;
    ctx.player.socketId = null;
    broadcastRoom(ctx.room);
  });
});

function getLocalIPs() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log('\n================================================');
  console.log(' 🏛️  한림대학교 클루(CLUE) 멀티플레이 서버 실행됨');
  console.log('================================================');
  console.log(` ▶ PC 접속:      http://localhost:${PORT}`);
  const ips = getLocalIPs();
  ips.forEach(ip => {
    console.log(` ▶ 모바일/태블릿: http://${ip}:${PORT}  (같은 Wi-Fi)`);
  });
  console.log('================================================\n');
});
