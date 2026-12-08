const test = require('node:test');
const assert = require('node:assert/strict');
const { createDeck } = require('../src/game/deck');
const GameEngine = require('../src/game/GameEngine');
const RoomManager = require('../src/room/RoomManager');

test('deck contains 52 unique cards', () => {
  const deck = createDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map((card) => card.id)).size, 52);
  assert.equal(deck.filter((card) => card.suit === 'spades').length, 13);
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
  assert.equal(result.complete, true);
  assert.equal(result.winnerId, 'p3');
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
