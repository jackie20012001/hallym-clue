const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const DATA = require('./shared/gameData');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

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

function createSpecialDeck(remainingAttacks = 8) {
  const deck = [];
  // 특수카드 5종 × 각 3장 = 15장
  for (const sc of DATA.SPECIAL_CARDS) {
    deck.push(sc.id, sc.id, sc.id);
  }
  // 범인의 습격 카드 8장 (재셔플 시 남은 횟수만큼만 포함)
  for (let i = 0; i < remainingAttacks; i++) {
    deck.push('culprit_attack');
  }
  return shuffle(deck);
}

/**
 * 특수카드 1장 뽑기.
 * 범인의 습격 카운트가 8에 도달해 해당 플레이어가 탈락하면 true 반환.
 */
function drawSpecialCard(room, player, source = 'dice') {
  if (!room.specialDeck || room.specialDeck.length === 0) {
    const remAttacks = Math.max(0, 8 - (room.attackCount || 0));
    room.specialDeck = createSpecialDeck(remAttacks);
  }
  const cardId = room.specialDeck.pop();
  const reason = source === 'tile' ? '복도의 ❓ 특수 칸에 도착해' : source === 'summon' ? '추리로 방에 소환되어(턴당 1회 보너스)' : '특수 주사위(?)로';

  if (cardId === 'culprit_attack') {
    room.attackCount = Math.min(8, (room.attackCount || 0) + 1);
    const isWarning7 = (room.attackCount === 7);
    const isEliminated8 = (room.attackCount >= 8);

    addLog(room, `🔪 [범인의 습격] ${player.nickname}님이 ${reason} '범인의 습격' 카드를 뽑았습니다! (현재 카운트: ${room.attackCount}/8)`, 'alert');
    if (isWarning7) {
      addLog(room, `🚨 [긴급 경고] 범인의 습격 카운트가 7/8에 도달했습니다! 다음 습격 카드를 뽑는 사람은 즉시 탈락합니다!`, 'alert');
    }

    if (isEliminated8) {
      player.eliminated = true;
      player.extraTurn = false;
      addLog(room, `💀 [탈락] 범인의 습격 카운트가 8/8이 되어 ${player.nickname}님이 게임에서 탈락했습니다! (앞으로 반박에만 참여합니다)`, 'alert');
    }

    io.to(room.code).emit('room:culpritAttack', {
      count: room.attackCount,
      victimId: player.id,
      victimName: player.nickname,
      isWarning7,
      isEliminated8,
      source
    });

    return isEliminated8;
  }

  const instance = { uid: randomToken(), cardId };
  player.specialCards.push(instance);
  const sc = DATA.SPECIAL_BY_ID[cardId];
  addLog(room, `❓ ${player.nickname}님이 ${reason} 특수카드 1장을 획득했습니다!`, 'special');
  if (!player.isBot && player.socketId) {
    io.to(player.socketId).emit('private:specialDrawn', {
      uid: instance.uid, cardId, name: sc.name, icon: sc.icon, desc: sc.desc, source
    });
  }
  emitPrivateData(room, player);
  return false;
}

function handleEnterHQ(room, player) {
  if (room.hqExtraCards && room.hqExtraCards.length > 0) {
    player.sawHqCards = true;
    addLog(room, `🏛️ ${player.nickname}님이 대학본부에 입장해 비치된 남는 카드 ${room.hqExtraCards.length}장을 확인했습니다!`, 'info');
    if (!player.isBot && player.socketId) {
      io.to(player.socketId).emit('private:hqCards', {
        cards: room.hqExtraCards
      });
    }
    emitPrivateData(room, player);
  } else {
    addLog(room, `🏛️ ${player.nickname}님이 대학본부에 입장했습니다! (최종 고발 가능)`, 'info');
  }
}

function getOccupiedHallways(room, excludeSuspectId) {
  const set = new Set();
  for (const [sid, pos] of Object.entries(room.tokens)) {
    if (sid === excludeSuspectId) continue;
    if (!pos.roomId && pos.x != null && pos.y != null) set.add(`${pos.x},${pos.y}`);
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
      cardCount: p.hand.length,
      specialCount: p.specialCards.length,
      peekActive: !!p.peekActive,
      extraTurn: !!p.extraTurn
    })),
    tokens: room.tokens,
    weapons: room.weapons,
    currentTurnIndex: room.currentTurnIndex,
    currentPlayerId: currentPlayer ? currentPlayer.id : null,
    dice: room.dice,
    reachableTiles: room.reachableTiles,
    reachableRooms: room.reachableRooms,
    hqExtraCount: (room.hqExtraCards || []).length,
    attackCount: room.attackCount || 0,
    gameSerial: room.gameSerial || 1,
    roundNumber: room.roundNumber || 1,
    turnSerial: room.turnSerial || 0,
    serverNow: Date.now(),
    autoEndAt: room.autoEndAt || null,
    summonRewardGivenThisRound: !!room.summonRewardGivenThisRound,
    pendingSuggestion: room.pendingSuggestion
      ? {
          id: room.pendingSuggestion.id,
          suggesterId: room.pendingSuggestion.suggesterId,
          suggesterName: room.pendingSuggestion.suggesterName,
          suspectId: room.pendingSuggestion.suspectId,
          weaponId: room.pendingSuggestion.weaponId,
          roomId: room.pendingSuggestion.roomId,
          disproverId: room.pendingSuggestion.disproverId,
          disproverName: room.pendingSuggestion.disproverName,
          passedNames: room.pendingSuggestion.passedNames
        }
      : null,
    suggestionHistory: room.suggestionHistory || [],
    lastMove: room.lastMove || null,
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
    reveals: player.reveals,
    specialCards: player.specialCards,
    peekActive: !!player.peekActive,
    extraTurn: !!player.extraTurn,
    hqExtraCards: player.sawHqCards ? (room.hqExtraCards || []) : []
  });
  if (
    room.phase === 'DISPROVING' &&
    room.pendingSuggestion &&
    room.pendingSuggestion.disproverId === player.id
  ) {
    io.to(player.socketId).emit('private:disproveRequest', {
      suggesterId: room.pendingSuggestion.suggesterId,
      suggesterName: room.pendingSuggestion.suggesterName,
      suspectId: room.pendingSuggestion.suspectId,
      weaponId: room.pendingSuggestion.weaponId,
      roomId: room.pendingSuggestion.roomId,
      matchingCards: room.pendingSuggestion.matchingCards
    });
  }
}

function clearAccuseTimer(room) {
  if (room.accuseDramaTimer) {
    clearTimeout(room.accuseDramaTimer);
    room.accuseDramaTimer = null;
  }
  room.isAccusing = false;
}

function clearAutoEndTimer(room) {
  if (room.autoEndTimer) {
    clearTimeout(room.autoEndTimer);
    room.autoEndTimer = null;
  }
  room.autoEndAt = null;
}

function scheduleAutoEndTurn(room, seconds = 10, reason = '추리 후') {
  clearAutoEndTimer(room);
  const cur = room.players[room.currentTurnIndex];
  if (!cur || cur.isBot) return;
  const ms = Math.max(1000, Math.round(seconds * 1000));
  room.autoEndAt = Date.now() + ms;
  const expectedTurnIdx = room.currentTurnIndex;
  const expectedPlayerId = cur.id;
  room.autoEndTimer = setTimeout(() => {
    if (!rooms.has(room.code)) return;
    if (room.phase !== 'TURN_END') return;
    if (room.currentTurnIndex !== expectedTurnIdx) return;
    if (room.players[room.currentTurnIndex]?.id !== expectedPlayerId) return;
    room.autoEndTimer = null;
    room.autoEndAt = null;
    addLog(room, `⏱️ ${reason} 시간이 지나 ${cur.nickname}님의 차례가 자동으로 종료되었습니다.`, 'muted');
    advanceTurn(room);
  }, ms);
}

function advanceTurn(room) {
  clearAutoEndTimer(room);
  const aliveCount = room.players.filter(p => !p.eliminated).length;
  if (aliveCount === 0) {
    room.phase = 'GAME_OVER';
    room.winnerId = null;
    addLog(room, '모든 플레이어가 탈락했습니다! 중앙 대학본부 비밀 봉투를 공개합니다.', 'alert');
    broadcastRoom(room);
    return;
  }

  const curPlayer = room.players[room.currentTurnIndex];
  let nextIdx = room.currentTurnIndex;

  let isExtraTurn = false;
  if (curPlayer && !curPlayer.eliminated && curPlayer.extraTurn) {
    curPlayer.extraTurn = false;
    isExtraTurn = true;
    addLog(room, `⚡ ${curPlayer.nickname}님이 [한 턴 더!] 특수카드로 차례를 한 번 더 진행합니다!`, 'special');
    emitPrivateData(room, curPlayer);
  } else {
    for (let i = 0; i < room.players.length; i++) {
      nextIdx = (nextIdx + 1) % room.players.length;
      if (!room.players[nextIdx].eliminated) break;
    }
  }

  const nextCandidate = room.players[nextIdx];
  if (!isExtraTurn && nextCandidate) {
    if (!room.roundVisited) room.roundVisited = [];
    if (room.roundVisited.includes(nextCandidate.id)) {
      room.roundNumber = (room.roundNumber || 1) + 1;
      room.roundVisited = [nextCandidate.id];
      room.summonRewardGivenThisRound = false;
      addLog(room, `🔄 ${room.roundNumber}턴이 시작되었습니다! (소환 특수카드 보너스 1회 초기화)`, 'info');
    } else {
      room.roundVisited.push(nextCandidate.id);
    }
  }

  room.currentTurnIndex = nextIdx;
  room.turnSerial = (room.turnSerial || 0) + 1;
  room.phase = 'TURN_START';
  room.dice = null;
  room.reachableTiles = [];
  room.reachableRooms = [];
  room.pendingSuggestion = null;
  room.lastMove = null;

  const nextP = room.players[nextIdx];
  addLog(room, `👉 ${nextP.nickname} (${DATA.SUSPECT_BY_ID[nextP.suspectId].name})님의 차례입니다.`, 'turn');
  broadcastRoom(room);
  scheduleBotIfNeeded(room);
}

function handleSuggestion(room, player, suspectId, weaponId) {
  const pos = room.tokens[player.suspectId];
  if (!pos || !pos.roomId || pos.roomId === 'HQ') return;
  const roomId = pos.roomId;

  const prevSuspectPos = room.tokens[suspectId];
  const wasAlreadyInRoom = !!(prevSuspectPos && prevSuspectPos.roomId === roomId);

  room.lastMove = null;
  room.tokens[suspectId] = { x: null, y: null, roomId };
  room.weapons[weaponId] = roomId;

  const summonedPlayer = room.players.find(p => p.suspectId === suspectId);
  if (summonedPlayer && summonedPlayer.id !== player.id) {
    summonedPlayer.wasSummoned = true;
    // 각 턴(전원 1바퀴)당 1회: 추리로 방에 소환된 플레이어에게 특수카드 1장 지급
    if (!wasAlreadyInRoom && !summonedPlayer.eliminated && !room.summonRewardGivenThisRound) {
      room.summonRewardGivenThisRound = true;
      drawSpecialCard(room, summonedPlayer, 'summon');
    }
  }
  player.wasSummoned = false;

  const sName = DATA.SUSPECT_BY_ID[suspectId].name;
  const wName = DATA.WEAPON_BY_ID[weaponId].name;
  const rName = DATA.ROOM_BY_ID[roomId].name;

  addLog(room, `🔍 ${player.nickname}님의 추리: [${sName} / ${wName} / ${rName}]`, 'suggest');

  const targetCards = [suspectId, weaponId, roomId];
  let disprover = null;
  let matchingCards = [];
  const passedNames = [];

  for (let offset = 1; offset < room.players.length; offset++) {
    const idx = (room.currentTurnIndex + offset) % room.players.length;
    const candidate = room.players[idx];
    const matches = candidate.hand.filter(cid => targetCards.includes(cid));
    if (matches.length > 0) {
      disprover = candidate;
      matchingCards = matches;
      break;
    } else {
      passedNames.push(candidate.nickname);
      addLog(room, `   ↳ ${candidate.nickname}님은 일치하는 카드가 없어 패스했습니다.`, 'muted');
    }
  }

  const sugId = Date.now() + Math.random();
  const historyItem = {
    id: sugId,
    time: nowTime(),
    suggesterId: player.id,
    suggesterName: player.nickname,
    suggesterSuspectId: player.suspectId,
    suspectId,
    weaponId,
    roomId,
    passedNames,
    disproverName: disprover ? disprover.nickname : null,
    status: disprover ? 'DISPROVING' : 'NO_ONE'
  };
  room.suggestionHistory.unshift(historyItem);
  if (room.suggestionHistory.length > 15) room.suggestionHistory.pop();

  if (!disprover) {
    addLog(room, `❗ 아무도 반박할 수 있는 카드가 없습니다!`, 'alert');
    room.phase = 'TURN_END';
    room.pendingSuggestion = null;
    scheduleAutoEndTurn(room, 10);
    broadcastRoom(room);
    scheduleBotIfNeeded(room);
    return;
  }

  room.phase = 'DISPROVING';
  room.pendingSuggestion = {
    id: sugId,
    suggesterId: player.id,
    suggesterName: player.nickname,
    suspectId,
    weaponId,
    roomId,
    disproverId: disprover.id,
    disproverName: disprover.nickname,
    passedNames,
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
      fromPlayerId: disprover.id,
      fromNickname: disprover.nickname,
      fromSuspectId: disprover.suspectId,
      cardId,
      cardName: DATA.CARD_BY_ID[cardId].name,
      viaPeek: false
    };
    suggester.reveals.unshift(revealEntry);

    if (!suggester.isBot && suggester.socketId) {
      io.to(suggester.socketId).emit('private:disproveReveal', revealEntry);
      emitPrivateData(room, suggester);
    }
  }

  const hist = room.suggestionHistory.find(h => h.id === room.pendingSuggestion.id);
  if (hist) {
    hist.status = 'DISPROVED';
    hist.disproverName = disprover.nickname;
  }

  for (const p of room.players) {
    if (p.peekActive && p.id !== disprover.id && (!suggester || p.id !== suggester.id)) {
      p.peekActive = false;
      const peekEntry = {
        id: Date.now() + Math.random(),
        time: nowTime(),
        fromPlayerId: disprover.id,
        fromNickname: disprover.nickname,
        fromSuspectId: disprover.suspectId,
        cardId,
        cardName: DATA.CARD_BY_ID[cardId].name,
        viaPeek: true
      };
      p.reveals.unshift(peekEntry);
      addLog(room, `👀 ${p.nickname}님이 [같이 보기] 특수카드로 반박 카드를 함께 엿보았습니다!`, 'special');
      if (!p.isBot && p.socketId) {
        io.to(p.socketId).emit('private:disproveReveal', peekEntry);
        emitPrivateData(room, p);
      }
    }
  }

  addLog(room, `🃏 ${disprover.nickname}님이 ${suggester ? suggester.nickname : '추리자'}님에게 비공개로 카드 1장을 보여주었습니다.`, 'disprove');
  room.phase = 'TURN_END';
  room.pendingSuggestion = null;
  scheduleAutoEndTurn(room, 10);
  broadcastRoom(room);
  scheduleBotIfNeeded(room);
}

function handleAccusation(room, player, suspectId, weaponId, roomId) {
  if (room.isAccusing) return;
  clearAutoEndTimer(room);
  clearAccuseTimer(room);

  room.isAccusing = true;
  room.phase = 'ACCUSING';

  const sName = DATA.SUSPECT_BY_ID[suspectId].name;
  const wName = DATA.WEAPON_BY_ID[weaponId].name;
  const rName = DATA.ROOM_BY_ID[roomId].name;

  addLog(room, `⚖️ ${player.nickname}님이 대학본부에서 최종 추리를 선언합니다!`, 'alert');
  broadcastRoom(room);

  io.to(room.code).emit('room:accusationDrama', {
    accuserId: player.id,
    accuserName: player.nickname,
    suspectId,
    weaponId,
    roomId
  });

  room.accuseDramaTimer = setTimeout(() => {
    if (!rooms.has(room.code)) return;
    if (room.phase !== 'ACCUSING') return;
    room.accuseDramaTimer = null;
    room.isAccusing = false;

    addLog(room, `⚖️ ${player.nickname}님의 최종 추리 결과: [${sName} / ${wName} / ${rName}]`, 'alert');

    const sol = room.solution;
    if (sol && sol.suspectId === suspectId && sol.weaponId === weaponId && sol.roomId === roomId) {
      room.phase = 'GAME_OVER';
      room.winnerId = player.id;
      addLog(room, `🎉 정답입니다! ${player.nickname}님이 사건을 해결하고 승리했습니다!`, 'win');
      broadcastRoom(room);
    } else {
      player.eliminated = true;
      player.extraTurn = false;
      addLog(room, `❌ 오답입니다! ${player.nickname}님은 탈락했습니다. (앞으로 반박에만 참여합니다)`, 'alert');
      advanceTurn(room);
    }
  }, 7400);
}

function scheduleBotIfNeeded(room) {
  if (room.phase === 'LOBBY' || room.phase === 'GAME_OVER' || room.phase === 'DISPROVING' || room.phase === 'ACCUSING') return;
  const cur = room.players[room.currentTurnIndex];
  if (!cur || !cur.isBot || cur.eliminated) return;

  setTimeout(() => {
    if (!rooms.has(room.code)) return;
    if (room.players[room.currentTurnIndex]?.id !== cur.id) return;

    if (room.phase === 'TURN_START') {
      const pos = room.tokens[cur.suspectId];
      // If bot is in HQ and knows the solution, accuse!
      if (pos.roomId === 'HQ') {
        const known = new Set([...cur.hand, ...(cur.sawHqCards ? room.hqExtraCards : []), ...cur.reveals.map(r => r.cardId)]);
        const remS = DATA.SUSPECTS.filter(s => !known.has(s.id));
        const remW = DATA.WEAPONS.filter(w => !known.has(w.id));
        const remR = DATA.ROOMS.filter(r => !known.has(r.id));
        if (remS.length === 1 && remW.length === 1 && remR.length === 1) {
          handleAccusation(room, cur, remS[0].id, remW[0].id, remR[0].id);
          return;
        }
      }

      if (cur.wasSummoned && pos.roomId && pos.roomId !== 'HQ') {
        room.phase = 'SUGGESTION';
        broadcastRoom(room);
        scheduleBotIfNeeded(room);
        return;
      }

      const d1 = Math.floor(Math.random() * 6) + 1;
      const d2 = Math.floor(Math.random() * 6) + 1;
      const isSpecial = (d1 === 1);
      room.dice = { d1, d2, total: d1 + d2, isSpecial, bonusSteps: 0 };
      const occupied = getOccupiedHallways(room, cur.suspectId);
      const res = DATA.computeReachable(pos, room.dice.total, occupied);
      room.reachableTiles = res.reachableTiles;
      room.reachableRooms = res.reachableRooms;
      addLog(room, `🎲 ${cur.nickname}님이 주사위 ${isSpecial ? '❓(1)' : d1} + ${d2} = ${d1 + d2}을 굴렸습니다.`, 'info');
      if (isSpecial && drawSpecialCard(room, cur, 'dice')) {
        advanceTurn(room);
        return;
      }

      room.phase = (res.reachableRooms.length === 0 && res.reachableTiles.length === 0) ? 'TURN_END' : 'MOVING';
      broadcastRoom(room);
      scheduleBotIfNeeded(room);
      return;
    }

    if (room.phase === 'MOVING') {
      const oldPos = room.tokens[cur.suspectId];
      const occupied = getOccupiedHallways(room, cur.suspectId);
      const clueRooms = room.reachableRooms.filter(rid => rid !== 'HQ');
      const canHQ = room.reachableRooms.includes('HQ');

      if (canHQ && !cur.sawHqCards && room.hqExtraCards.length > 0) {
        const movePath = DATA.computePath(oldPos, { targetType: 'room', roomId: 'HQ' }, occupied);
        room.lastMove = { id: Date.now() + Math.random(), suspectId: cur.suspectId, path: movePath };
        room.tokens[cur.suspectId] = { x: null, y: null, roomId: 'HQ' };
        cur.wasSummoned = false;
        room.reachableTiles = []; room.reachableRooms = [];
        handleEnterHQ(room, cur);
        room.phase = 'TURN_END';
      } else if (clueRooms.length > 0) {
        const rid = clueRooms[Math.floor(Math.random() * clueRooms.length)];
        const movePath = DATA.computePath(oldPos, { targetType: 'room', roomId: rid }, occupied);
        room.lastMove = { id: Date.now() + Math.random(), suspectId: cur.suspectId, path: movePath };
        room.tokens[cur.suspectId] = { x: null, y: null, roomId: rid };
        cur.wasSummoned = false;
        room.reachableTiles = []; room.reachableRooms = [];
        addLog(room, `🚪 ${cur.nickname}님이 ${DATA.ROOM_BY_ID[rid].name}에 입장했습니다.`, 'info');
        room.phase = 'SUGGESTION';
      } else if (room.reachableTiles.length > 0) {
        const qTile = room.reachableTiles.find(t => DATA.isQuestionTile(t.x, t.y));
        const tile = qTile || room.reachableTiles[Math.floor(Math.random() * room.reachableTiles.length)];
        const movePath = DATA.computePath(oldPos, { targetType: 'tile', x: tile.x, y: tile.y }, occupied);
        room.lastMove = { id: Date.now() + Math.random(), suspectId: cur.suspectId, path: movePath };
        room.tokens[cur.suspectId] = { x: tile.x, y: tile.y, roomId: null };
        cur.wasSummoned = false;
        room.reachableTiles = []; room.reachableRooms = [];
        if (DATA.isQuestionTile(tile.x, tile.y) && drawSpecialCard(room, cur, 'tile')) {
          advanceTurn(room);
          return;
        }
        room.phase = 'TURN_END';
      } else {
        room.phase = 'TURN_END';
      }
      broadcastRoom(room);
      scheduleBotIfNeeded(room);
      return;
    }

    if (room.phase === 'SUGGESTION') {
      const known = new Set([...cur.hand, ...(cur.sawHqCards ? room.hqExtraCards : []), ...cur.reveals.map(r => r.cardId)]);
      const candS = DATA.SUSPECTS.filter(s => !known.has(s.id));
      const candW = DATA.WEAPONS.filter(w => !known.has(w.id));
      const s = (candS.length ? candS : DATA.SUSPECTS)[Math.floor(Math.random() * (candS.length || DATA.SUSPECTS.length))];
      const w = (candW.length ? candW : DATA.WEAPONS)[Math.floor(Math.random() * (candW.length || DATA.WEAPONS.length))];
      handleSuggestion(room, cur, s.id, w.id);
      return;
    }

    if (room.phase === 'TURN_END') advanceTurn(room);
  }, 1150);
}

io.on('connection', (socket) => {
  socket.on('room:create', ({ nickname }) => {
    const cleanName = (nickname || '').trim().slice(0, 12) || '탐정';
    const code = randomCode();
    const token = randomToken();
    const player = {
      id: randomToken(), token, socketId: socket.id, nickname: cleanName,
      suspectId: DATA.SUSPECTS[0].id, isBot: false, connected: true,
      eliminated: false, wasSummoned: false, sawHqCards: false,
      hand: [], reveals: [], specialCards: [], peekActive: false, extraTurn: false
    };

    const room = {
      code, phase: 'LOBBY', hostId: player.id, options: { publicExtraCards: true },
      players: [player], tokens: createInitialTokens(), weapons: createInitialWeapons(),
      specialDeck: createSpecialDeck(8), attackCount: 0, gameSerial: 0, roundNumber: 1, turnSerial: 0, autoEndTimer: null, autoEndAt: null, accuseDramaTimer: null, isAccusing: false, roundVisited: [], summonRewardGivenThisRound: false, solution: null, hqExtraCards: [],
      currentTurnIndex: 0, dice: null, reachableTiles: [], reachableRooms: [],
      pendingSuggestion: null, suggestionHistory: [], lastMove: null, winnerId: null, logs: []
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
    if (!room) return socket.emit('error:msg', '존재하지 않는 방 코드입니다.');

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

    if (room.phase !== 'LOBBY') return socket.emit('error:msg', '이미 게임이 진행 중인 방입니다.');
    if (room.players.length >= 6) return socket.emit('error:msg', '방 인원이 가득 찼습니다 (최대 6명).');

    const cleanName = (nickname || '').trim().slice(0, 12) || `탐정${room.players.length + 1}`;
    const usedSuspects = new Set(room.players.map(p => p.suspectId));
    const freeSuspect = DATA.SUSPECTS.find(s => !usedSuspects.has(s.id)) || DATA.SUSPECTS[0];
    const token = randomToken();

    const player = {
      id: randomToken(), token, socketId: socket.id, nickname: cleanName,
      suspectId: freeSuspect.id, isBot: false, connected: true,
      eliminated: false, wasSummoned: false, sawHqCards: false,
      hand: [], reveals: [], specialCards: [], peekActive: false, extraTurn: false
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
    if (!ctx || ctx.room.phase !== 'LOBBY' || !DATA.SUSPECT_BY_ID[suspectId]) return;
    if (ctx.room.players.some(p => p.id !== ctx.player.id && p.suspectId === suspectId)) {
      return socket.emit('error:msg', '이미 다른 플레이어가 선택한 캐릭터입니다.');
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
      id: 'bot_' + randomToken(), token: null, socketId: null,
      nickname: `🤖AI봇 ${botNum}`, suspectId: free.id, isBot: true, connected: true,
      eliminated: false, wasSummoned: false, sawHqCards: false,
      hand: [], reveals: [], specialCards: [], peekActive: false, extraTurn: false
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
    if (room.players.length < 2) return socket.emit('error:msg', '최소 2명 이상 필요합니다.');

    const sDeck = shuffle(DATA.SUSPECTS.map(s => s.id));
    const wDeck = shuffle(DATA.WEAPONS.map(w => w.id));
    const rDeck = shuffle(DATA.ROOMS.map(r => r.id));

    room.solution = { suspectId: sDeck.pop(), weaponId: wDeck.pop(), roomId: rDeck.pop() };
    const remaining = shuffle([...sDeck, ...wDeck, ...rDeck]);
    room.players.forEach(p => {
      p.hand = []; p.reveals = []; p.specialCards = [];
      p.peekActive = false; p.extraTurn = false; p.eliminated = false; p.wasSummoned = false; p.sawHqCards = false;
    });

    const n = room.players.length;
    const perPlayer = Math.floor(remaining.length / n);
    room.hqExtraCards = [];
    if (room.options.publicExtraCards) {
      for (let i = 0; i < n; i++) room.players[i].hand = remaining.splice(0, perPlayer);
      room.hqExtraCards = remaining; // 남는 카드는 대학본부에 비치!
    } else {
      let idx = 0;
      while (remaining.length > 0) { room.players[idx % n].hand.push(remaining.pop()); idx++; }
    }

    room.attackCount = 0;
    clearAutoEndTimer(room);
    clearAccuseTimer(room);
    room.gameSerial = (room.gameSerial || 0) + 1;
    room.roundNumber = 1;
    room.turnSerial = 1;
    room.roundVisited = [room.players[0].id];
    room.summonRewardGivenThisRound = false;
    room.specialDeck = createSpecialDeck(8);
    room.tokens = createInitialTokens();
    room.weapons = createInitialWeapons();
    room.currentTurnIndex = 0;
    room.phase = 'TURN_START';
    room.dice = null;
    room.reachableTiles = [];
    room.reachableRooms = [];
    room.pendingSuggestion = null;
    room.suggestionHistory = [];
    room.lastMove = null;
    room.winnerId = null;

    addLog(room, `🎬 한림대학교 클루 사건이 시작되었습니다! (최종 고발은 중앙 대학본부에서만 가능)`, 'win');
    if (room.hqExtraCards.length > 0) {
      addLog(room, `🏛️ 남는 카드 ${room.hqExtraCards.length}장이 대학본부에 비치되었습니다. (입장 시 확인 가능)`, 'info');
    }
    addLog(room, `❓ 주사위 '?' 눈 또는 복도의 ❓ 칸(8곳)에서 특수카드(15장) 또는 🔪범인의 습격(8장)을 뽑습니다!`, 'special');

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
    const isSpecial = (d1 === 1);
    room.dice = { d1, d2, total: d1 + d2, isSpecial, bonusSteps: 0 };

    const pos = room.tokens[player.suspectId];
    const occupied = getOccupiedHallways(room, player.suspectId);
    const res = DATA.computeReachable(pos, room.dice.total, occupied);
    room.reachableTiles = res.reachableTiles;
    room.reachableRooms = res.reachableRooms;

    addLog(room, `🎲 ${player.nickname}님이 주사위 ${isSpecial ? '❓(1)' : d1} + ${d2} = ${d1 + d2}을 굴렸습니다.`, 'info');
    if (isSpecial && drawSpecialCard(room, player, 'dice')) {
      advanceTurn(room);
      return;
    }

    if (res.reachableTiles.length === 0 && res.reachableRooms.length === 0) {
      room.phase = 'TURN_END';
      scheduleAutoEndTurn(room, 10, '이동할 칸이 없어');
    } else {
      room.phase = 'MOVING';
    }
    broadcastRoom(room);
  });

  socket.on('special:use', ({ uid, targetRoomId, targetPlayerId }) => {
    const ctx = getContext();
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase === 'LOBBY' || room.phase === 'GAME_OVER' || room.phase === 'ACCUSING' || player.eliminated) return;

    const idx = player.specialCards.findIndex(c => c.uid === uid);
    if (idx === -1) return;
    const cardId = player.specialCards[idx].cardId;
    const isMyTurnNow = room.players[room.currentTurnIndex]?.id === player.id;

    if (cardId === 'peek_disprove') {
      if (player.peekActive) return socket.emit('error:msg', '이미 [같이 보기]가 활성화되어 있습니다.');
      player.specialCards.splice(idx, 1);
      player.peekActive = true;
      addLog(room, `👀 ${player.nickname}님이 [같이 보기] 특수카드를 예약했습니다!`, 'special');
      emitPrivateData(room, player); broadcastRoom(room); return;
    }
    if (cardId === 'extra_turn') {
      if (!isMyTurnNow) return socket.emit('error:msg', '내 차례에만 사용할 수 있습니다.');
      if (player.extraTurn) return socket.emit('error:msg', '이미 이번 턴에 [한 턴 더!]가 적용되어 있습니다.');
      player.specialCards.splice(idx, 1);
      player.extraTurn = true;
      addLog(room, `⚡ ${player.nickname}님이 [한 턴 더!] 특수카드를 사용했습니다!`, 'special');
      emitPrivateData(room, player); broadcastRoom(room); return;
    }
    if (cardId === 'teleport') {
      if (!isMyTurnNow || !['TURN_START', 'MOVING'].includes(room.phase)) return socket.emit('error:msg', '내 차례의 주사위/이동 단계에서만 사용할 수 있습니다.');
      if (!DATA.ROOM_BY_ID[targetRoomId]) return;
      player.specialCards.splice(idx, 1);
      room.tokens[player.suspectId] = { x: null, y: null, roomId: targetRoomId };
      player.wasSummoned = false;
      room.reachableTiles = []; room.reachableRooms = [];
      if (targetRoomId === 'HQ') {
        room.phase = 'TURN_END';
        addLog(room, `🚀 ${player.nickname}님이 [원하는 방 이동] 카드로 대학본부에 순간이동했습니다!`, 'special');
        handleEnterHQ(room, player);
      } else {
        room.phase = 'SUGGESTION';
        addLog(room, `🚀 ${player.nickname}님이 [원하는 방 이동] 카드로 ${DATA.ROOM_BY_ID[targetRoomId].name}에 순간이동했습니다!`, 'special');
      }
      emitPrivateData(room, player); broadcastRoom(room); return;
    }
    if (cardId === 'move_boost') {
      if (!isMyTurnNow || room.phase !== 'MOVING' || !room.dice) return socket.emit('error:msg', '주사위를 굴린 직후(이동 단계)에만 사용할 수 있습니다.');
      player.specialCards.splice(idx, 1);
      room.dice.bonusSteps = (room.dice.bonusSteps || 0) + 3;
      room.dice.total += 3;
      const pos = room.tokens[player.suspectId];
      const occupied = getOccupiedHallways(room, player.suspectId);
      const res = DATA.computeReachable(pos, room.dice.total, occupied);
      room.reachableTiles = res.reachableTiles; room.reachableRooms = res.reachableRooms;
      addLog(room, `👟 ${player.nickname}님이 [이동력 +3칸] 카드를 사용했습니다! (총 ${room.dice.total}칸)`, 'special');
      emitPrivateData(room, player); broadcastRoom(room); return;
    }
    if (cardId === 'spy_random') {
      if (!isMyTurnNow) return socket.emit('error:msg', '내 차례에만 사용할 수 있습니다.');
      const target = room.players.find(p => p.id === targetPlayerId && p.id !== player.id);
      if (!target || target.hand.length === 0) return socket.emit('error:msg', '카드를 가진 다른 플레이어를 선택해 주세요.');
      player.specialCards.splice(idx, 1);
      const pickedCardId = target.hand[Math.floor(Math.random() * target.hand.length)];
      const spyEntry = {
        id: Date.now() + Math.random(), time: nowTime(),
        fromPlayerId: target.id, fromNickname: target.nickname, fromSuspectId: target.suspectId,
        cardId: pickedCardId, cardName: DATA.CARD_BY_ID[pickedCardId].name, viaSpy: true
      };
      player.reveals.unshift(spyEntry);
      addLog(room, `🕵️ ${player.nickname}님이 [카드 1장 엿보기]로 ${target.nickname}님의 카드 1장을 몰래 확인했습니다!`, 'special');
      if (player.socketId) io.to(player.socketId).emit('private:disproveReveal', spyEntry);
      emitPrivateData(room, player); broadcastRoom(room); return;
    }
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
    if (!player.wasSummoned || !pos.roomId || pos.roomId === 'HQ') return;
    room.phase = 'SUGGESTION';
    addLog(room, `📌 ${player.nickname}님이 소환된 방(${DATA.ROOM_BY_ID[pos.roomId].name})에서 바로 추리를 진행합니다.`, 'info');
    broadcastRoom(room);
  });

  socket.on('turn:move', ({ targetType, x, y, roomId }) => {
    const ctx = getContext();
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'MOVING' || room.players[room.currentTurnIndex]?.id !== player.id) return;

    const oldPos = room.tokens[player.suspectId];
    const occupied = getOccupiedHallways(room, player.suspectId);

    if (targetType === 'room') {
      if (!room.reachableRooms.includes(roomId)) return;
      const movePath = DATA.computePath(oldPos, { targetType: 'room', roomId }, occupied);
      room.lastMove = { id: Date.now() + Math.random(), suspectId: player.suspectId, path: movePath };
      room.tokens[player.suspectId] = { x: null, y: null, roomId };
      player.wasSummoned = false;
      room.reachableTiles = []; room.reachableRooms = [];

      if (roomId === 'HQ') {
        room.phase = 'TURN_END';
        handleEnterHQ(room, player);
      } else {
        room.phase = 'SUGGESTION';
        addLog(room, `🚪 ${player.nickname}님이 ${DATA.ROOM_BY_ID[roomId].name}에 입장했습니다.`, 'info');
      }
      broadcastRoom(room);
    } else if (targetType === 'tile') {
      if (!room.reachableTiles.some(t => t.x === x && t.y === y)) return;
      const movePath = DATA.computePath(oldPos, { targetType: 'tile', x, y }, occupied);
      room.lastMove = { id: Date.now() + Math.random(), suspectId: player.suspectId, path: movePath };
      room.tokens[player.suspectId] = { x, y, roomId: null };
      player.wasSummoned = false;
      room.reachableTiles = []; room.reachableRooms = [];
      room.phase = 'TURN_END';
      addLog(room, `👣 ${player.nickname}님이 복도 (${x}, ${y})로 이동했습니다.`, 'muted');
      if (DATA.isQuestionTile(x, y) && drawSpecialCard(room, player, 'tile')) {
        advanceTurn(room);
        return;
      }
      const walkSec = movePath ? Math.ceil(movePath.length * 0.25) : 0;
      scheduleAutoEndTurn(room, 10 + walkSec, '이동 후');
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
    scheduleAutoEndTurn(room, 10, '추리 건너뛰기 후');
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
    if (!['TURN_START', 'MOVING', 'SUGGESTION', 'TURN_END'].includes(room.phase) || room.players[room.currentTurnIndex]?.id !== player.id) return;
    const pos = room.tokens[player.suspectId];
    if (!pos || pos.roomId !== 'HQ') {
      return socket.emit('error:msg', '최종 고발은 중앙 대학본부 안에서만 할 수 있습니다!');
    }
    if (!DATA.SUSPECT_BY_ID[suspectId] || !DATA.WEAPON_BY_ID[weaponId] || !DATA.ROOM_BY_ID[roomId] || roomId === 'HQ') return;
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
    clearAutoEndTimer(room);
    clearAccuseTimer(room);
    room.attackCount = 0; room.roundNumber = 1; room.turnSerial = 0; room.roundVisited = []; room.summonRewardGivenThisRound = false; room.solution = null; room.hqExtraCards = []; room.dice = null;
    room.reachableTiles = []; room.reachableRooms = [];
    room.pendingSuggestion = null; room.suggestionHistory = []; room.lastMove = null; room.winnerId = null;
    room.tokens = createInitialTokens(); room.weapons = createInitialWeapons();
    room.players.forEach(p => {
      p.hand = []; p.reveals = []; p.specialCards = [];
      p.peekActive = false; p.extraTurn = false; p.eliminated = false; p.wasSummoned = false; p.sawHqCards = false;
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

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`🏛️ 한림대학교 클루(CLUE) v6.0 서버 실행됨 (Port ${PORT})`);
});
