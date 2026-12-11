const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createDeck } = require('../src/game/deck');
const { calculateRoundScore } = require('../src/game/scoring');
const GameEngine = require('../src/game/GameEngine');
const RoomManager = require('../src/room/RoomManager');

function loadAppFunction(name) {
  const source = fs.readFileSync(require.resolve('../public/js/app.js'), 'utf8');
  const match = source.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`));
  assert.ok(match, `Expected ${name} helper in the frontend`);
  return vm.runInNewContext(`(${match[0]})`);
}

function gameForLegalCards(hand, trick = []) {
  const players = [0, 1, 2, 3].map((seat) => ({
    playerId: `p${seat}`, name: `Player ${seat}`, seat, score: 0
  }));
  const game = new GameEngine();
  game.start(players);
  game.phase = 'playing';
  game.currentPlayerIndex = 0;
  game.players[0].hand = hand;
  game.trick = trick;
  return game;
}

test('deck contains 52 unique cards', () => {
  const deck = createDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map((card) => card.id)).size, 52);
  assert.equal(deck.filter((card) => card.suit === 'spades').length, 13);
});

test('calculateRoundScore applies the bid-based scoring boundaries', () => {
  assert.equal(calculateRoundScore(4, 3), -4);
  assert.equal(calculateRoundScore(4, 4), 4);
  assert.equal(calculateRoundScore(4, 5), 4);
  assert.equal(calculateRoundScore(4, 6), -4);
  assert.equal(calculateRoundScore(4, 8), -4);
  assert.equal(calculateRoundScore(1, 1), 1);
  assert.equal(calculateRoundScore(1, 3), -1);
  assert.equal(calculateRoundScore(8, 8), 8);
  assert.equal(calculateRoundScore(8, 10), -8);
});

test('match ends at the target score and the highest total wins', () => {
  const players = [0, 1, 2, 3].map((seat) => ({
    playerId: `p${seat}`, name: `Player ${seat}`, seat, score: 0
  }));
  const game = new GameEngine(0, 29);
  game.start(players);
  game.players[0].bid = 1;
  game.players[0].tricks = 1;
  game.players[0].score = 28;
  game.players[1].bid = 2;
  game.players[1].tricks = 3;
  game.players[1].score = 28;

  game.completeRound();

  assert.equal(game.phase, 'match-end');
  assert.equal(game.players[0].score, 29);
  assert.equal(game.players[1].score, 30);
  assert.equal([...game.players].sort((a, b) => b.score - a.score)[0].playerId, 'p1');
  assert.equal(game.getPublicState('p0').targetScore, 29);
});

test('relative table mapping follows the existing player-position layout', () => {
  const getRelativePosition = loadAppFunction('getRelativePosition');
  const positionName = loadAppFunction('positionName');
  const expected = [
    ['bottom', 'right', 'top', 'left'],
    ['left', 'bottom', 'right', 'top'],
    ['top', 'left', 'bottom', 'right'],
    ['right', 'top', 'left', 'bottom']
  ];

  for (let mySeat = 0; mySeat < 4; mySeat += 1) {
    for (let seat = 0; seat < 4; seat += 1) {
      assert.equal(positionName(getRelativePosition(seat, mySeat)), expected[mySeat][seat]);
    }
  }
});

test('trick entries retain the seat and player id of each card played', () => {
  const players = [0, 1, 2, 3].map((seat) => ({
    playerId: `p${seat}`, name: `Player ${seat}`, seat, score: 0
  }));
  const game = new GameEngine();
  game.start(players);
  game.phase = 'playing';
  game.currentPlayerIndex = 2;
  game.players[2].hand = [{ id: 'heart-5', suit: 'hearts', value: 5 }];
  game.players[3].hand = [{ id: 'heart-6', suit: 'hearts', value: 6 }];

  game.playCard('p2', 'heart-5');
  game.playCard('p3', 'heart-6');

  assert.deepEqual(
    game.getPublicState('p0').trick.map(({ seat, playerId }) => ({ seat, playerId })),
    [{ seat: 2, playerId: 'p2' }, { seat: 3, playerId: 'p3' }]
  );
});

test('game deals 13 cards to each player and validates bids', () => {
  const players = [0, 1, 2, 3].map((seat) => ({
    playerId: `p${seat}`, name: `Player ${seat}`, seat, score: 0
  }));
  const game = new GameEngine(5);
  game.start(players);
  assert.equal(game.phase, 'bidding');
  assert.equal(game.players.length, 4);
  game.players.forEach((player) => assert.equal(player.hand.length, 13));
  assert.throws(() => game.submitBid('p1', 2), /turn to bid/i);
  assert.throws(() => game.submitBid('p0', 0), /between 1 and 13/i);
  for (let seat = 0; seat < 4; seat += 1) game.submitBid(`p${seat}`, 3);
  assert.equal(game.phase, 'playing');
  assert.equal(game.currentPlayerIndex, 0);
});

test('dealing blocks bids and withholds the hand until the animation ends', () => {
  const players = [0, 1, 2, 3].map((seat) => ({
    playerId: `p${seat}`, name: `Player ${seat}`, seat, score: 0
  }));
  const game = new GameEngine();
  game.start(players);
  game.beginDealing();
  const dealingState = game.getPublicState('p0');
  assert.equal(dealingState.dealing, true);
  assert.equal(dealingState.currentBidderId, null);
  assert.equal(dealingState.players[0].hand, undefined);
  assert.throws(() => game.submitBid('p0', 2), /still being dealt/i);

  game.finishDealing();
  const readyState = game.getPublicState('p0');
  assert.equal(readyState.dealing, false);
  assert.equal(readyState.currentBidderId, 'p0');
  assert.equal(readyState.players[0].hand.length, 13);
  game.submitBid('p0', 2);
});

test('legal cards require beating the highest lead-suit card when possible', () => {
  const hand = [
    { id: 'heart-ace', suit: 'hearts', value: 14 },
    { id: 'heart-3', suit: 'hearts', value: 3 },
    { id: 'heart-5', suit: 'hearts', value: 5 },
    { id: 'spade-8', suit: 'spades', value: 8 }
  ];
  const game = gameForLegalCards(hand, [
    { playerId: 'p1', card: { id: 'heart-10', suit: 'hearts', value: 10 } },
    { playerId: 'p2', card: { id: 'heart-king', suit: 'hearts', value: 13 } }
  ]);
  assert.deepEqual(game.getLegalCards('p0').map((card) => card.id), ['heart-ace']);
  assert.throws(() => game.playCard('p0', 'heart-3'), /beat the highest hearts card/i);
});

test('legal cards allow any lead-suit card when none can beat the current high card', () => {
  const game = gameForLegalCards([
    { id: 'heart-3', suit: 'hearts', value: 3 },
    { id: 'heart-5', suit: 'hearts', value: 5 },
    { id: 'spade-8', suit: 'spades', value: 8 }
  ], [
    { playerId: 'p1', card: { id: 'heart-10', suit: 'hearts', value: 10 } },
    { playerId: 'p2', card: { id: 'heart-king', suit: 'hearts', value: 13 } }
  ]);
  assert.deepEqual(
    game.getLegalCards('p0').map((card) => card.id),
    ['heart-3', 'heart-5']
  );
});

test('legal cards allow any suit, including trump, when unable to follow suit', () => {
  const hand = [
    { id: 'spade-8', suit: 'spades', value: 8 },
    { id: 'diamond-2', suit: 'diamonds', value: 2 }
  ];
  const game = gameForLegalCards(hand, [
    { playerId: 'p1', card: { id: 'heart-10', suit: 'hearts', value: 10 } }
  ]);
  assert.deepEqual(game.getLegalCards('p0').map((card) => card.id), ['spade-8', 'diamond-2']);
});

test('legal cards include the whole hand when leading a trick', () => {
  const hand = [
    { id: 'heart-3', suit: 'hearts', value: 3 },
    { id: 'spade-8', suit: 'spades', value: 8 }
  ];
  const game = gameForLegalCards(hand);
  game.spadesBroken = true;
  assert.deepEqual(game.getLegalCards('p0'), hand);
});

test('trump is illegal while a lead-suit card remains, even if it cannot beat', () => {
  const game = gameForLegalCards([
    { id: 'heart-3', suit: 'hearts', value: 3 },
    { id: 'spade-8', suit: 'spades', value: 8 }
  ], [
    { playerId: 'p1', card: { id: 'heart-10', suit: 'hearts', value: 10 } },
    { playerId: 'p2', card: { id: 'heart-king', suit: 'hearts', value: 13 } }
  ]);
  assert.deepEqual(game.getLegalCards('p0').map((card) => card.id), ['heart-3']);
  assert.throws(() => game.playCard('p0', 'spade-8'), /must follow hearts/i);
});

test('spades cannot be led before they are broken when other suits remain', () => {
  const game = gameForLegalCards([
    { id: 'spade-ace', suit: 'spades', value: 14 },
    { id: 'heart-4', suit: 'hearts', value: 4 },
    { id: 'club-2', suit: 'clubs', value: 2 }
  ]);
  assert.equal(game.spadesBroken, false);
  assert.deepEqual(game.getLegalCards('p0').map((card) => card.id), ['heart-4', 'club-2']);
  assert.throws(() => game.playCard('p0', 'spade-ace'), /spades cannot be led until spades are broken/i);
});

test('spades may be led before they are broken when they are the whole hand', () => {
  const game = gameForLegalCards([
    { id: 'spade-ace', suit: 'spades', value: 14 },
    { id: 'spade-2', suit: 'spades', value: 2 }
  ]);
  assert.deepEqual(game.getLegalCards('p0'), game.players[0].hand);
});

test('all cards may be led after spades are broken', () => {
  const game = gameForLegalCards([
    { id: 'spade-ace', suit: 'spades', value: 14 },
    { id: 'heart-4', suit: 'hearts', value: 4 }
  ]);
  game.spadesBroken = true;
  assert.deepEqual(game.getLegalCards('p0'), game.players[0].hand);
});

test('spades-broken rule does not affect following-suit legality', () => {
  const game = gameForLegalCards([
    { id: 'heart-5', suit: 'hearts', value: 5 },
    { id: 'heart-ace', suit: 'hearts', value: 14 },
    { id: 'spade-king', suit: 'spades', value: 13 }
  ], [
    { playerId: 'p1', card: { id: 'heart-10', suit: 'hearts', value: 10 } }
  ]);
  assert.deepEqual(game.getLegalCards('p0').map((card) => card.id), ['heart-ace']);
  assert.equal(game.spadesBroken, false);
});

test('playing a spade as a cut breaks spades until the next round', () => {
  const game = gameForLegalCards([
    { id: 'spade-8', suit: 'spades', value: 8 },
    { id: 'club-2', suit: 'clubs', value: 2 }
  ], [
    { playerId: 'p1', card: { id: 'heart-10', suit: 'hearts', value: 10 } }
  ]);
  game.playCard('p0', 'spade-8');
  assert.equal(game.spadesBroken, true);

  game.phase = 'round-end';
  game.nextRound();
  assert.equal(game.spadesBroken, false);
});

test('bot cannot lead a spade illegally before spades are broken', () => {
  const game = gameForLegalCards([
    { id: 'spade-ace', suit: 'spades', value: 14, rank: 'A' },
    { id: 'heart-2', suit: 'hearts', value: 2, rank: '2' }
  ]);
  game.players[0].isBot = true;
  game.players[0].bid = 1;
  assert.equal(game.chooseBotCard('p0').suit, 'hearts');
});

test('round starter rotates clockwise by seat, including bot seats, and wraps', () => {
  const players = [
    { playerId: 'bot-2', name: 'Bot 2', seat: 2, isBot: true, score: 0 },
    { playerId: 'human', name: 'Host', seat: 0, score: 0 },
    { playerId: 'bot-3', name: 'Bot 3', seat: 3, isBot: true, score: 0 },
    { playerId: 'bot-1', name: 'Bot 1', seat: 1, isBot: true, score: 0 }
  ];
  const game = new GameEngine(5);
  game.start(players);

  for (let expectedSeat = 0; expectedSeat <= 4; expectedSeat += 1) {
    const starterSeat = expectedSeat % 4;
    const starter = game.players.find((player) => player.seat === starterSeat);
    const state = game.getPublicState(starter.playerId);
    assert.equal(state.roundStarterSeat, starterSeat);
    assert.equal(state.roundStarterId, starter.playerId);
    assert.equal(game.currentBidderId(), starter.playerId);

    for (let offset = 0; offset < 4; offset += 1) {
      const bidder = game.players.find((player) => player.seat === (starterSeat + offset) % 4);
      game.submitBid(bidder.playerId, bidder.isBot ? game.estimateBotBid(bidder.playerId) : 1);
    }
    assert.equal(game.players[game.currentPlayerIndex].playerId, starter.playerId);

    let firstTrick = true;
    while (game.phase === 'playing') {
      const player = game.players[game.currentPlayerIndex];
      const card = player.isBot
        ? game.chooseBotCard(player.playerId)
        : game.getLegalCards(player.playerId)[0];
      if (firstTrick && game.trick.length === 0) {
        assert.equal(player.playerId, starter.playerId);
        firstTrick = false;
      }
      const result = game.playCard(player.playerId, card.id);
      if (result.resolving) {
        const winnerId = game.getTrickWinner(game.trick).playerId;
        game.resolveTrick();
        if (game.phase === 'playing' && game.trickNumber === 2) {
          assert.equal(game.players[game.currentPlayerIndex].playerId, winnerId);
        }
      }
    }
    assert.equal(game.history.length, 13);
    if (expectedSeat < 4) game.nextRound();
  }
});

test('trump beats a non-trump and winner leads', () => {
  const players = [0, 1, 2, 3].map((seat) => ({
    playerId: `p${seat}`, name: `Player ${seat}`, seat, score: 0
  }));
  const game = new GameEngine();
  game.start(players);
  game.phase = 'playing';
  game.currentPlayerIndex = 3;
  game.trick = [
    { playerId: 'p0', card: { id: 'A-hearts', suit: 'hearts', rank: 'A', value: 14 } },
    { playerId: 'p1', card: { id: '2-hearts', suit: 'hearts', rank: '2', value: 2 } },
    { playerId: 'p2', card: { id: '2-spades', suit: 'spades', rank: '2', value: 2 } }
  ];
  game.players[3].hand = [{ id: '3-spades', suit: 'spades', rank: '3', value: 3 }];
  const result = game.playCard('p3', '3-spades');
  assert.equal(result.resolving, true);
  const resolvingState = game.getPublicState('p3');
  assert.equal(resolvingState.trick.length, 4);
  assert.equal(resolvingState.trickResolving, true);
  assert.equal(resolvingState.trickWinner, game.getTrickWinner(resolvingState.trick).playerId);
  assert.equal(resolvingState.trickWinner, 'p3');
  assert.throws(() => game.playCard('p3', '3-spades'), /resolving/i);
  assert.throws(() => game.submitBid('p3', 1), /resolving/i);
  const resolved = game.resolveTrick();
  assert.equal(resolved.winnerId, 'p3');
  const resolvedState = game.getPublicState('p3');
  assert.equal(resolvedState.trick.length, 0);
  assert.equal(resolvedState.trickResolving, false);
  assert.equal(resolvedState.trickWinner, null);
  assert.equal(game.currentPlayerIndex, 3);
});

test('room supports exactly four players and host starts', () => {
  const rooms = new RoomManager();
  const host = rooms.createRoom('Host', 'socket-0');
  const second = rooms.joinRoom(host.room.code, 'Player 2', 'socket-1');
  const third = rooms.joinRoom(host.room.code, 'Player 3', 'socket-2');
  const fourth = rooms.joinRoom(host.room.code, 'Player 4', 'socket-3');
  rooms.setReady(host.room.code, second.player.playerId, true);
  rooms.setReady(host.room.code, third.player.playerId, true);
  rooms.setReady(host.room.code, fourth.player.playerId, true);
  assert.equal(host.room.players.length, 4);
  assert.throws(() => rooms.joinRoom(host.room.code, 'Player 5', 'socket-4'), /full/i);
  rooms.start(host.room.code, host.player.playerId);
  assert.equal(host.room.status, 'playing');
  assert.equal(host.room.game.phase, 'bidding');
});

test('host start fills every empty seat with bots without requiring readiness', () => {
  for (let humanCount = 1; humanCount <= 4; humanCount += 1) {
    const rooms = new RoomManager();
    const { room, player: host } = rooms.createRoom('Host', `socket-${humanCount}-0`);
    for (let seat = 1; seat < humanCount; seat += 1) {
      rooms.joinRoom(room.code, `Player ${seat + 1}`, `socket-${humanCount}-${seat}`);
    }
    assert.equal(room.players.some((player) => player.isBot), false);
    rooms.start(room.code, host.playerId);
    assert.equal(room.players.length, 4);
    assert.equal(room.players.filter((player) => player.isBot).length, 4 - humanCount);
    assert.equal(new Set(room.players.map((player) => player.seat)).size, 4);
    const bots = room.players.filter((player) => player.isBot);
    assert.ok(bots.every((bot) => bot.ready && bot.connected && !bot.socketId));
    assert.equal(new Set(bots.map((bot) => bot.playerId)).size, bots.length);
    assert.deepEqual(bots.map((bot) => bot.name), bots.map((_, index) => `Bot ${index + 1}`));
  }
});

test('bots submit valid bids and only choose legal cards', () => {
  const players = [0, 1, 2, 3].map((seat) => ({
    playerId: seat ? `bot-${seat}` : 'human',
    name: seat ? `Bot ${seat}` : 'Host',
    seat,
    isBot: Boolean(seat),
    score: 0
  }));
  const game = new GameEngine(1);
  game.start(players);
  for (const player of game.players) {
    const bid = player.isBot ? game.estimateBotBid(player.playerId) : 1;
    assert.ok(Number.isInteger(bid) && bid >= 1 && bid <= 13);
    game.submitBid(player.playerId, bid);
  }
  while (game.phase === 'playing') {
    const player = game.players[game.currentPlayerIndex];
    const card = player.isBot
      ? game.chooseBotCard(player.playerId)
      : game.getLegalCards(player.playerId)[0];
    assert.ok(game.getLegalCards(player.playerId).some((legalCard) => legalCard.id === card.id));
    const result = game.playCard(player.playerId, card.id);
    if (result.resolving) game.resolveTrick();
  }
  assert.equal(game.phase, 'match-end');
});

test('one human and three bots finish a 13-trick round', () => {
  const rooms = new RoomManager();
  const { room, player: host } = rooms.createRoom('Host', 'socket-human');
  rooms.start(room.code, host.playerId);
  const game = room.game;
  while (game.phase === 'bidding') {
    const playerId = game.currentBidderId();
    const player = game.getPlayer(playerId);
    game.submitBid(playerId, player.isBot ? game.estimateBotBid(playerId) : 1);
  }
  while (game.phase === 'playing') {
    const player = game.players[game.currentPlayerIndex];
    const card = player.isBot
      ? game.chooseBotCard(player.playerId)
      : game.getLegalCards(player.playerId)[0];
    const result = game.playCard(player.playerId, card.id);
    if (result.resolving) game.resolveTrick();
  }
  assert.equal(game.phase, 'round-end');
  assert.equal(game.history.length, 13);
  assert.equal(game.players.reduce((total, player) => total + player.tricks, 0), 13);
});
