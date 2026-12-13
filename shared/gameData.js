(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HALLYM_CLUE_DATA = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const WIDTH = 24;
  const HEIGHT = 25;

  function buildGrid() {
    const g = Array.from({ length: HEIGHT }, () => Array(WIDTH).fill(0));
    const fill = (x1, y1, x2, y2, v) => {
      for (let y = y1; y <= y2; y++) {
        for (let x = x1; x <= x2; x++) {
          g[y][x] = v;
        }
      }
    };

    fill(1, 1, 22, 23, 1);
    fill(0, 7, 0, 8, 1);
    fill(0, 16, 0, 18, 1);
    fill(23, 6, 23, 7, 1);
    fill(23, 19, 23, 20, 1);
    g[0][9] = 1;
    g[0][14] = 1;
    g[24][7] = 1;

    g[1][6] = 0;
    g[1][17] = 0;

    fill(0, 1, 5, 6, 11); g[6][0] = 0;
    fill(8, 2, 15, 7, 12); fill(10, 1, 13, 1, 12);
    fill(18, 1, 23, 5, 13); g[5][23] = 0;
    fill(18, 8, 23, 12, 14);
    fill(0, 10, 7, 15, 15); fill(0, 9, 4, 9, 15);
    fill(18, 14, 23, 18, 16); fill(17, 15, 17, 17, 16); g[13][23] = 0;
    fill(0, 19, 6, 24, 17);
    fill(9, 18, 14, 24, 18);
    fill(17, 21, 23, 24, 19);

    fill(10, 10, 14, 16, 2); // 대학본부 (HQ)
    return g;
  }

  const GRID = buildGrid();

  const SUSPECTS = [
    { id: 'yeo',  name: '여경아', short: '여', color: '#dc2626', textColor: '#ffffff', startX: 7,  startY: 24 },
    { id: 'jeo',  name: '저은정', short: '저', color: '#eab308', textColor: '#111827', startX: 0,  startY: 17 },
    { id: 'tu',   name: '투수정', short: '투', color: '#f8fafc', textColor: '#111827', startX: 9,  startY: 0  },
    { id: 'yuk',  name: '육연재', short: '육', color: '#16a34a', textColor: '#ffffff', startX: 14, startY: 0  },
    { id: 'sam',  name: '삼정민', short: '삼', color: '#2563eb', textColor: '#ffffff', startX: 23, startY: 6  },
    { id: 'kwak', name: '곽찬빵', short: '곽', color: '#9333ea', textColor: '#ffffff', startX: 23, startY: 19 }
  ];

  const WEAPONS = [
    { id: 'scalpel',      name: '메스',     icon: '🔪', defaultRoom: 'R8' },
    { id: 'textbook',     name: '전공책',   icon: '📚', defaultRoom: 'R7' },
    { id: 'syringe',      name: '주사기',   icon: '💉', defaultRoom: 'R2' },
    { id: 'extinguisher', name: '소화기',   icon: '🧯', defaultRoom: 'R5' },
    { id: 'umbrella',     name: '장우산',   icon: '☂️', defaultRoom: 'R3' },
    { id: 'basketball',   name: '농구공',   icon: '🏀', defaultRoom: 'R6' },
    { id: 'beaker',       name: '염산비커', icon: '🧪', defaultRoom: 'R1' },
    { id: 'laptop',       name: '노트북',   icon: '💻', defaultRoom: 'R4' },
    { id: 'fryingpan',    name: '후라이팬', icon: '🍳', defaultRoom: 'R9' }
  ];

  const ROOMS = [
    {
      id: 'R1', tileCode: 11, name: '자연과학관',
      secretPassageTo: 'R9', secretLabel: '↗ 기숙사 비밀통로',
      labelPos: { x: 2.8, y: 3.3 }, secretBadgePos: { x: 2.8, y: 1.55 },
      doors: [{ hallwayX: 4, hallwayY: 7, roomX: 4, roomY: 6, wallDir: 'bottom' }],
      tokenSlots: [{ x: 1, y: 4 }, { x: 2, y: 4 }, { x: 3, y: 4 }, { x: 1, y: 5 }, { x: 2, y: 5 }, { x: 3, y: 5 }],
      weaponSlots: [{ x: 4, y: 2 }, { x: 5, y: 2 }, { x: 5, y: 4 }, { x: 4, y: 5 }, { x: 5, y: 5 }]
    },
    {
      id: 'R2', tileCode: 12, name: '생명과학관',
      secretPassageTo: null, labelPos: { x: 11.5, y: 4.3 },
      doors: [
        { hallwayX: 7,  hallwayY: 5, roomX: 8,  roomY: 5, wallDir: 'left' },
        { hallwayX: 9,  hallwayY: 8, roomX: 9,  roomY: 7, wallDir: 'bottom' },
        { hallwayX: 14, hallwayY: 8, roomX: 14, roomY: 7, wallDir: 'bottom' },
        { hallwayX: 16, hallwayY: 5, roomX: 15, roomY: 5, wallDir: 'right' }
      ],
      tokenSlots: [{ x: 10, y: 2 }, { x: 11, y: 2 }, { x: 12, y: 2 }, { x: 10, y: 6 }, { x: 11, y: 6 }, { x: 12, y: 6 }],
      weaponSlots: [{ x: 9, y: 3 }, { x: 14, y: 3 }, { x: 9, y: 6 }, { x: 13, y: 6 }, { x: 14, y: 6 }]
    },
    {
      id: 'R3', tileCode: 13, name: 'CLC',
      secretPassageTo: 'R7', secretLabel: '↙ 도서관 비밀통로',
      labelPos: { x: 20.6, y: 2.6 }, secretBadgePos: { x: 20.6, y: 4.4 },
      doors: [{ hallwayX: 18, hallwayY: 6, roomX: 18, roomY: 5, wallDir: 'bottom' }],
      tokenSlots: [{ x: 19, y: 1 }, { x: 20, y: 1 }, { x: 21, y: 1 }, { x: 19, y: 3 }, { x: 20, y: 3 }, { x: 21, y: 3 }],
      weaponSlots: [{ x: 22, y: 1 }, { x: 22, y: 2 }, { x: 22, y: 3 }, { x: 21, y: 4 }, { x: 19, y: 4 }]
    },
    {
      id: 'R4', tileCode: 14, name: '국제관',
      secretPassageTo: null, labelPos: { x: 20.6, y: 10.0 },
      doors: [
        { hallwayX: 17, hallwayY: 9,  roomX: 18, roomY: 9,  wallDir: 'left' },
        { hallwayX: 22, hallwayY: 13, roomX: 22, roomY: 12, wallDir: 'bottom' }
      ],
      tokenSlots: [{ x: 19, y: 8 }, { x: 20, y: 8 }, { x: 21, y: 8 }, { x: 19, y: 11 }, { x: 20, y: 11 }, { x: 21, y: 11 }],
      weaponSlots: [{ x: 22, y: 8 }, { x: 22, y: 9 }, { x: 18, y: 11 }, { x: 22, y: 11 }, { x: 19, y: 12 }]
    },
    {
      id: 'R5', tileCode: 15, name: '공학관',
      secretPassageTo: null, labelPos: { x: 3.5, y: 12.2 },
      doors: [
        { hallwayX: 8, hallwayY: 12, roomX: 7, roomY: 12, wallDir: 'right' },
        { hallwayX: 6, hallwayY: 16, roomX: 6, roomY: 15, wallDir: 'bottom' }
      ],
      tokenSlots: [{ x: 1, y: 10 }, { x: 2, y: 10 }, { x: 3, y: 10 }, { x: 1, y: 14 }, { x: 2, y: 14 }, { x: 3, y: 14 }],
      weaponSlots: [{ x: 5, y: 10 }, { x: 6, y: 10 }, { x: 5, y: 14 }, { x: 4, y: 14 }, { x: 1, y: 13 }]
    },
    {
      id: 'R6', tileCode: 16, name: '운동장',
      secretPassageTo: null, labelPos: { x: 20.6, y: 16.0 },
      doors: [
        { hallwayX: 20, hallwayY: 13, roomX: 20, roomY: 14, wallDir: 'top' },
        { hallwayX: 16, hallwayY: 16, roomX: 17, roomY: 16, wallDir: 'left' }
      ],
      tokenSlots: [{ x: 18, y: 14 }, { x: 19, y: 14 }, { x: 22, y: 14 }, { x: 18, y: 17 }, { x: 19, y: 17 }, { x: 20, y: 17 }],
      weaponSlots: [{ x: 22, y: 15 }, { x: 22, y: 17 }, { x: 21, y: 17 }, { x: 18, y: 15 }, { x: 19, y: 18 }]
    },
    {
      id: 'R7', tileCode: 17, name: '도서관',
      secretPassageTo: 'R3', secretLabel: '↗ CLC 비밀통로',
      labelPos: { x: 3.1, y: 21.8 }, secretBadgePos: { x: 3.1, y: 19.7 },
      doors: [{ hallwayX: 6, hallwayY: 18, roomX: 6, roomY: 19, wallDir: 'top' }],
      tokenSlots: [{ x: 1, y: 23 }, { x: 2, y: 23 }, { x: 3, y: 23 }, { x: 4, y: 23 }, { x: 5, y: 23 }, { x: 1, y: 20 }],
      weaponSlots: [{ x: 5, y: 20 }, { x: 5, y: 21 }, { x: 5, y: 22 }, { x: 1, y: 22 }, { x: 2, y: 24 }]
    },
    {
      id: 'R8', tileCode: 18, name: '춘천성심병원',
      secretPassageTo: null, labelPos: { x: 11.5, y: 21.2 },
      doors: [
        { hallwayX: 11, hallwayY: 17, roomX: 11, roomY: 18, wallDir: 'top' },
        { hallwayX: 12, hallwayY: 17, roomX: 12, roomY: 18, wallDir: 'top' },
        { hallwayX: 15, hallwayY: 20, roomX: 14, roomY: 20, wallDir: 'right' }
      ],
      tokenSlots: [{ x: 10, y: 19 }, { x: 11, y: 19 }, { x: 12, y: 19 }, { x: 10, y: 23 }, { x: 11, y: 23 }, { x: 12, y: 23 }],
      weaponSlots: [{ x: 9, y: 20 }, { x: 13, y: 19 }, { x: 9, y: 23 }, { x: 13, y: 23 }, { x: 14, y: 23 }]
    },
    {
      id: 'R9', tileCode: 19, name: '기숙사',
      secretPassageTo: 'R1', secretLabel: '↖ 자연과학관 비밀통로',
      labelPos: { x: 20.2, y: 22.9 }, secretBadgePos: { x: 20.2, y: 21.5 },
      doors: [{ hallwayX: 17, hallwayY: 20, roomX: 17, roomY: 21, wallDir: 'top' }],
      tokenSlots: [{ x: 18, y: 23 }, { x: 19, y: 23 }, { x: 20, y: 23 }, { x: 21, y: 23 }, { x: 22, y: 23 }, { x: 18, y: 22 }],
      weaponSlots: [{ x: 18, y: 24 }, { x: 20, y: 24 }, { x: 22, y: 24 }, { x: 22, y: 22 }, { x: 19, y: 22 }]
    }
  ];

  // 중앙 대학본부 (동·서·남·북 4방향 입구, 최종 고발 & 남는 카드 확인 공간)
  const HQ_ROOM = {
    id: 'HQ',
    tileCode: 2,
    name: '대학본부',
    isHQ: true,
    secretPassageTo: null,
    labelPos: { x: 12.5, y: 13.5 },
    doors: [
      { hallwayX: 12, hallwayY: 9,  roomX: 12, roomY: 10, wallDir: 'top' },    // 북
      { hallwayX: 13, hallwayY: 17, roomX: 13, roomY: 16, wallDir: 'bottom' }, // 남
      { hallwayX: 9,  hallwayY: 13, roomX: 10, roomY: 13, wallDir: 'left' },   // 서
      { hallwayX: 15, hallwayY: 13, roomX: 14, roomY: 13, wallDir: 'right' }   // 동
    ],
    tokenSlots: [
      { x: 11, y: 11 }, { x: 12, y: 11 }, { x: 13, y: 11 },
      { x: 11, y: 15 }, { x: 12, y: 15 }, { x: 13, y: 15 }
    ],
    weaponSlots: []
  };

  const BOARD_ROOMS = [...ROOMS, HQ_ROOM];

  // 지정된 8개 건물 사이 복도에 배치된 '?' 특수 칸 8개
  const QUESTION_TILES = [
    { x: 2,  y: 8  }, // 자연과학관 - 공학관 사이
    { x: 3,  y: 17 }, // 공학관 - 도서관 사이
    { x: 8,  y: 21 }, // 도서관 - 춘천성심병원 사이
    { x: 20, y: 19 }, // 기숙사 - 운동장 사이
    { x: 20, y: 7  }, // 국제관 - CLC 사이
    { x: 17, y: 3  }, // 생명과학관 - CLC 사이
    { x: 6,  y: 3  }, // 자연과학관 - 생명과학관 사이
    { x: 16, y: 22 }  // 기숙사 - 춘천성심병원 사이
  ];
  const QUESTION_TILE_SET = new Set(QUESTION_TILES.map(t => `${t.x},${t.y}`));
  function isQuestionTile(x, y) {
    return QUESTION_TILE_SET.has(`${x},${y}`);
  }

  const SPECIAL_CARDS = [
    { id: 'peek_disprove', name: '같이 보기', icon: '👀', desc: '예약해 두면 다른 사람이 반박 카드를 보여줄 때 나도 몰래 같이 봅니다!', timing: 'anytime' },
    { id: 'teleport', name: '원하는 방 이동', icon: '🚀', desc: '원하는 건물(대학본부 포함) 1곳으로 즉시 순간이동합니다.', timing: 'my_turn_move' },
    { id: 'extra_turn', name: '한 턴 더!', icon: '⚡', desc: '이번 턴이 끝나도 차례가 넘어가지 않고 내 턴을 한 번 더 진행합니다.', timing: 'my_turn' },
    { id: 'move_boost', name: '이동력 +3칸', icon: '👟', desc: '이동 단계에서 주사위 이동력에 +3칸을 추가합니다.', timing: 'my_turn_moving' },
    { id: 'spy_random', name: '카드 1장 엿보기', icon: '🕵️', desc: '원하는 플레이어 1명의 카드 중 무작위 1장을 나만 비공개로 확인합니다.', timing: 'my_turn' }
  ];

  const SPECIAL_BY_ID = Object.fromEntries(SPECIAL_CARDS.map(c => [c.id, c]));
  const ROOM_BY_ID = Object.fromEntries(BOARD_ROOMS.map(r => [r.id, r]));
  const ROOM_BY_CODE = Object.fromEntries(BOARD_ROOMS.map(r => [r.tileCode, r]));
  const SUSPECT_BY_ID = Object.fromEntries(SUSPECTS.map(s => [s.id, s]));
  const WEAPON_BY_ID = Object.fromEntries(WEAPONS.map(w => [w.id, w]));

  const ALL_CARDS = [
    ...SUSPECTS.map(s => ({ id: s.id, type: 'suspect', name: s.name, color: s.color })),
    ...WEAPONS.map(w => ({ id: w.id, type: 'weapon', name: w.name, icon: w.icon })),
    ...ROOMS.map(r => ({ id: r.id, type: 'room', name: r.name, icon: '🏛️' }))
  ];
  const CARD_BY_ID = Object.fromEntries(ALL_CARDS.map(c => [c.id, c]));

  const DOOR_MAP = {};
  for (const r of BOARD_ROOMS) {
    for (const d of r.doors) {
      const key = `${d.hallwayX},${d.hallwayY}`;
      if (!DOOR_MAP[key]) DOOR_MAP[key] = [];
      if (!DOOR_MAP[key].includes(r.id)) DOOR_MAP[key].push(r.id);
    }
  }

  function computeReachable(startPos, maxSteps, occupiedHallways) {
    const visited = new Map();
    const queue = [];
    const reachableRooms = new Set();
    const reachableTiles = [];

    if (startPos.roomId) {
      const room = ROOM_BY_ID[startPos.roomId];
      if (room) {
        for (const d of room.doors) {
          const key = `${d.hallwayX},${d.hallwayY}`;
          if (!occupiedHallways.has(key) && maxSteps >= 1) {
            if (!visited.has(key)) {
              visited.set(key, 1);
              queue.push({ x: d.hallwayX, y: d.hallwayY, dist: 1 });
              reachableTiles.push({ x: d.hallwayX, y: d.hallwayY, dist: 1 });
            }
          }
        }
      }
    } else if (startPos.x != null && startPos.y != null) {
      const startKey = `${startPos.x},${startPos.y}`;
      visited.set(startKey, 0);
      queue.push({ x: startPos.x, y: startPos.y, dist: 0 });
    }

    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (queue.length > 0) {
      const cur = queue.shift();
      const curKey = `${cur.x},${cur.y}`;

      if (cur.dist < maxSteps && DOOR_MAP[curKey]) {
        for (const rid of DOOR_MAP[curKey]) {
          if (rid !== startPos.roomId) reachableRooms.add(rid);
        }
      }
      if (cur.dist >= maxSteps) continue;

      for (const [dx, dy] of dirs) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (nx < 0 || nx >= WIDTH || ny < 0 || ny >= HEIGHT) continue;
        if (GRID[ny][nx] !== 1) continue;
        const nKey = `${nx},${ny}`;
        if (occupiedHallways.has(nKey)) continue;
        if (visited.has(nKey)) continue;

        visited.set(nKey, cur.dist + 1);
        queue.push({ x: nx, y: ny, dist: cur.dist + 1 });
        reachableTiles.push({ x: nx, y: ny, dist: cur.dist + 1 });
      }
    }

    return { reachableTiles, reachableRooms: Array.from(reachableRooms) };
  }

  function computePath(startPos, target, occupiedHallways) {
    const parent = new Map();
    const visited = new Set();
    const queue = [];

    if (startPos.roomId) {
      const room = ROOM_BY_ID[startPos.roomId];
      if (room) {
        for (const d of room.doors) {
          const key = `${d.hallwayX},${d.hallwayY}`;
          if (!occupiedHallways.has(key) && !visited.has(key)) {
            visited.add(key);
            parent.set(key, null);
            queue.push({ x: d.hallwayX, y: d.hallwayY });
          }
        }
      }
    } else if (startPos.x != null && startPos.y != null) {
      const startKey = `${startPos.x},${startPos.y}`;
      visited.add(startKey);
      parent.set(startKey, null);
      queue.push({ x: startPos.x, y: startPos.y });
    }

    const targetDoorKeys = new Set();
    let targetRoomObj = null;
    if (target.targetType === 'room') {
      targetRoomObj = ROOM_BY_ID[target.roomId];
      if (targetRoomObj) {
        for (const d of targetRoomObj.doors) {
          targetDoorKeys.add(`${d.hallwayX},${d.hallwayY}`);
        }
      }
    }

    let foundKey = null;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    while (queue.length > 0) {
      const cur = queue.shift();
      const curKey = `${cur.x},${cur.y}`;

      if (target.targetType === 'tile' && cur.x === target.x && cur.y === target.y) {
        foundKey = curKey;
        break;
      }
      if (target.targetType === 'room' && targetDoorKeys.has(curKey)) {
        foundKey = curKey;
        break;
      }

      for (const [dx, dy] of dirs) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (nx < 0 || nx >= WIDTH || ny < 0 || ny >= HEIGHT) continue;
        if (GRID[ny][nx] !== 1) continue;
        const nKey = `${nx},${ny}`;
        if (occupiedHallways.has(nKey)) continue;
        if (visited.has(nKey)) continue;
        visited.add(nKey);
        parent.set(nKey, curKey);
        queue.push({ x: nx, y: ny });
      }
    }

    if (!foundKey) return [];

    const path = [];
    let k = foundKey;
    while (k) {
      const [px, py] = k.split(',').map(Number);
      path.unshift({ x: px, y: py });
      k = parent.get(k);
    }

    if (!startPos.roomId && path.length > 0 && path[0].x === startPos.x && path[0].y === startPos.y) {
      path.shift();
    }

    if (target.targetType === 'room' && targetRoomObj) {
      const last = path[path.length - 1];
      const matchedDoor = targetRoomObj.doors.find(d => last && d.hallwayX === last.x && d.hallwayY === last.y) || targetRoomObj.doors[0];
      if (matchedDoor) {
        path.push({ x: matchedDoor.roomX, y: matchedDoor.roomY });
      }
    }

    return path;
  }

  return {
    WIDTH, HEIGHT, GRID,
    SUSPECTS, WEAPONS, ROOMS, HQ_ROOM, BOARD_ROOMS,
    QUESTION_TILES, isQuestionTile, SPECIAL_CARDS,
    SPECIAL_BY_ID, ROOM_BY_ID, ROOM_BY_CODE, SUSPECT_BY_ID, WEAPON_BY_ID,
    ALL_CARDS, CARD_BY_ID, DOOR_MAP, computeReachable, computePath
  };
});
