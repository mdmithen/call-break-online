const http = require('http');
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const GameEngine = require('../src/game/GameEngine');

const port = Number(process.env.TEST_PORT) || 3101;
const url = `http://127.0.0.1:${port}`;

const emit = (socket, event, payload = {}) => new Promise((resolve) => {
  socket.emit(event, payload, resolve);
});
const waitFor = (promise, ms = 1500) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`Timed out waiting ${ms}ms`)), ms))
]);

async function waitForStates(states, clients, predicate) {
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    let allPresent = true;
    for (let i = 0; i < 4; i += 1) {
      if (!states[i]) allPresent = false;
    }
    if (states.length === 4 && allPresent && predicate(states)) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for synchronized state');
}

async function main() {
  process.env.PORT = String(port);
  process.env.MATCH_LENGTH = '1';
  process.env.DEAL_ANIMATION_MS = '50';
  process.env.TRICK_RESOLVE_DELAY_MS = '50';
  require('../server');

  await new Promise((resolve, reject) => {
    http.get(`${url}/health`, (res) => {
      res.resume();
      res.statusCode === 200 ? resolve() : reject(new Error(`Health status ${res.statusCode}`));
    }).on('error', reject);
  });

  const clients = [0, 1, 2, 3].map(() => io(url, { transports: ['websocket'], reconnection: false }));
  const states = new Array(4);
  for (let i = 0; i < clients.length; i += 1) {
    clients[i].on('game:update', (state) => { states[i] = state; });
  }
  await Promise.all(clients.map((client) => waitFor(new Promise((resolve) => client.once('connect', resolve)))));

  const host = await emit(clients[0], 'room:create', { name: 'Host' });
  assert.equal(host.ok, true);
  assert.match(host.code, /^\d{6}$/);

  const joined = [];
  for (let i = 1; i < 4; i += 1) {
    const response = await emit(clients[i], 'room:join', { code: host.code, name: `Player ${i + 1}` });
    assert.equal(response.ok, true);
    joined.push(response);
  }

  const fifth = io(url, { transports: ['websocket'], reconnection: false });
  await waitFor(new Promise((resolve) => fifth.once('connect', resolve)));
  const rejected = await emit(fifth, 'room:join', { code: host.code, name: 'Player 5' });
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /full/i);
  fifth.close();

  for (let i = 1; i < 4; i += 1) {
    const response = await emit(clients[i], 'room:ready', { ready: true });
    assert.equal(response.ok, true);
  }

  // Disconnect and reconnect one player after joining, before the game starts.
  const reconnectSession = joined[0];
  const disconnectedIndex = 1;
  clients[disconnectedIndex].close();
  await new Promise((resolve) => setTimeout(resolve, 40));
  const reconnecting = io(url, { transports: ['websocket'], reconnection: false });
  await waitFor(new Promise((resolve) => reconnecting.once('connect', resolve)));
  reconnecting.on('game:update', (state) => { states[disconnectedIndex] = state; });
  const reconnected = await emit(reconnecting, 'room:reconnect', reconnectSession);
  assert.equal(reconnected.ok, true);
  clients[disconnectedIndex] = reconnecting;

  await emit(reconnecting, 'room:ready', { ready: true });
  const started = await emit(clients[0], 'room:start', {});
  assert.equal(started.ok, true);
  await waitForStates(states, clients, (values) => values.every((state) => state?.dealing === true));
  assert.ok(states.every((state) => state.currentBidderId === null));
  assert.ok(states.every((state) => state.spadesBroken === false));
  assert.ok(states.every((state) => state.players.every((player) => player.hand === undefined)));
  const earlyBid = await emit(clients[0], 'game:bid', { bid: 2 });
  assert.equal(earlyBid.ok, false);
  assert.match(earlyBid.error, /still being dealt/i);
  await waitForStates(states, clients, (values) =>
    values.every((state) => state?.phase === 'bidding' && !state.dealing)
  );

  for (let i = 0; i < 4; i += 1) {
    assert.ok(states[i], `Player ${i + 1} did not receive bidding state`);
    const own = states[i].players.find((player) => player.playerId === (
      i === 0 ? host.playerId : joined[i - 1].playerId
    ));
    assert.equal(own.cardsRemaining, 13);
    assert.equal(states[i].players.length, 4);
  }

  for (let i = 0; i < 4; i += 1) {
    await waitForStates(states, clients, (values) => values.every((state) =>
      state.phase === 'bidding' && state.currentBidderId === (
        i === 0 ? host.playerId : joined[i - 1].playerId
      )
    ));
    const response = await emit(clients[i], 'game:bid', { bid: i + 1 });
    assert.equal(response.ok, true);
  }
  await waitForStates(states, clients, (values) => values.every((state) => state.phase === 'playing'));

  for (let index = 0; index < 4; index += 1) {
    const own = states[index].players.find((player) => player.playerId === (
      index === 0 ? host.playerId : joined[index - 1].playerId
    ));
    assert.equal(own.hand?.length, 13);
  }

  let outOfTurnIndex = -1;
  const firstState = states[0];
  for (let i = 0; i < 4; i += 1) {
    if (firstState.currentPlayerId !== (i === 0 ? host.playerId : joined[i - 1].playerId)) {
      outOfTurnIndex = i;
      break;
    }
  }
  if (outOfTurnIndex >= 0) {
    const outPlayerId = outOfTurnIndex === 0 ? host.playerId : joined[outOfTurnIndex - 1].playerId;
    const outCard = states[outOfTurnIndex].players.find((player) => player.playerId === outPlayerId).hand[0];
    const invalid = await emit(clients[outOfTurnIndex], 'game:play', { cardId: outCard.id });
    assert.equal(invalid.ok, false);
  }

  for (let trick = 0; trick < 13; trick += 1) {
    for (let playerTurn = 0; playerTurn < 4; playerTurn += 1) {
      await waitForStates(states, clients, (values) =>
        values.every((state) => state.phase === 'playing' && !state.trickResolving)
      );
      const currentId = states[0].currentPlayerId;
      let index = currentId === host.playerId ? 0 : joined.findIndex((player) => player.playerId === currentId) + 1;
      const own = states[index].players.find((player) => player.playerId === currentId);
      let hand = own.hand;
      assert.ok(hand.length > 0);
      const lead = states[index].trick[0]?.card;
      let candidates = hand;
      if (lead) {
        const follow = hand.filter((card) => card.suit === lead.suit);
        if (follow.length) candidates = follow;
      } else if (!states[index].spadesBroken) {
        const nonSpades = hand.filter((card) => card.suit !== 'spades');
        if (nonSpades.length) candidates = nonSpades;
      }
      candidates.sort((a, b) => b.value - a.value);
      const card = candidates[0];
      const lastCardInTrick = states[0].trick.length === 3;
      const response = await emit(clients[index], 'game:play', { cardId: card.id });
      assert.equal(response.ok, true);
      if (lastCardInTrick) {
        await waitForStates(states, clients, (values) =>
          values.every((state) => state.trickResolving && state.trick.length === 4)
        );
        assert.ok(states.every((state) => state.resolveDelayMs === 50 && Number.isFinite(state.trickResolveAt)));
        const winnerId = new GameEngine().getTrickWinner(states[0].trick).playerId;
        assert.ok(states.every((state) => state.trickWinner === winnerId));
        const historyLength = states[0].history.length;
        const tricksWon = states[0].players.reduce((sum, player) => sum + player.tricks, 0);
        const rejectedPlay = await emit(clients[0], 'game:play', { cardId: 'resolving-card' });
        assert.equal(rejectedPlay.ok, false);
        assert.match(rejectedPlay.error, /resolving/i);
        const rejectedBid = await emit(clients[0], 'game:bid', { bid: 1 });
        assert.equal(rejectedBid.ok, false);
        assert.match(rejectedBid.error, /resolving/i);
        await waitForStates(states, clients, (values) =>
          values.every((state) => !state.trickResolving && state.trick.length === 0 &&
            state.history.length === historyLength + 1)
        );
        assert.ok(states.every((state) => state.trickWinner === null));
        assert.equal(
          states[0].players.reduce((sum, player) => sum + player.tricks, 0),
          tricksWon + 1
        );
      } else {
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
    }
  }

  await waitForStates(states, clients, (values) => values.every((state) => state.phase === 'round-end' || state.phase === 'match-end'));
  for (const state of states) {
    assert.ok(['round-end', 'match-end'].includes(state.phase));
    assert.equal(state.players.reduce((sum, player) => sum + player.tricks, 0), 13);
    assert.equal(state.history.length, 13);
  }

  const finalState = states[0];
  assert.equal(finalState.matchLength, 1);
  assert.equal(finalState.phase, 'match-end');
  assert.equal(finalState.spadesBroken, true);
  for (const player of finalState.players) {
    const expected = player.tricks >= player.bid
      ? player.bid * 10 + (player.tricks - player.bid)
      : -player.bid * 10;
    assert.equal(player.score, expected);
  }

  const botClient = io(url, { transports: ['websocket'], reconnection: false });
  let botState = null;
  botClient.on('game:update', (state) => { botState = state; });
  await waitFor(new Promise((resolve) => botClient.once('connect', resolve)));
  const botRoom = await emit(botClient, 'room:create', { name: 'Bot Test Host' });
  assert.equal(botRoom.ok, true);
  const botGameStarted = await emit(botClient, 'room:start', {});
  assert.equal(botGameStarted.ok, true);
  await waitFor(new Promise((resolve, reject) => {
    const poll = () => {
      if (botState?.dealing) resolve();
      else if (Date.now() > deadline) reject(new Error('Timed out waiting for bot-room dealing state'));
      else setTimeout(poll, 10);
    };
    const deadline = Date.now() + 1500;
    poll();
  }));
  assert.ok(botState.players.filter((player) => player.isBot).every((player) => player.bid === null));
  const botReconnectingClient = io(url, { transports: ['websocket'], reconnection: false });
  let botReconnectState = null;
  botReconnectingClient.on('game:update', (state) => { botReconnectState = state; });
  await waitFor(new Promise((resolve) => botReconnectingClient.once('connect', resolve)));
  const botReconnect = await emit(botReconnectingClient, 'room:reconnect', {
    code: botRoom.code,
    playerId: botRoom.playerId,
    reconnectToken: botRoom.reconnectToken
  });
  assert.equal(botReconnect.ok, true);
  await waitFor(new Promise((resolve, reject) => {
    const poll = () => {
      if (botReconnectState?.skipDealAnimation) resolve();
      else if (Date.now() > deadline) reject(new Error('Timed out waiting for reconnect state during dealing'));
      else setTimeout(poll, 10);
    };
    const deadline = Date.now() + 1500;
    poll();
  }));
  assert.equal(botReconnectState.dealing, false);
  assert.equal(botReconnectState.players.find((player) => player.playerId === botRoom.playerId).hand.length, 13);
  const earlyBotRoomBid = await emit(botReconnectingClient, 'game:bid', { bid: 1 });
  assert.equal(earlyBotRoomBid.ok, false);
  await waitFor(new Promise((resolve, reject) => {
    const poll = () => {
      if (botReconnectState && !botReconnectState.dealing && !botReconnectState.skipDealAnimation) resolve();
      else if (Date.now() > deadline) reject(new Error('Timed out waiting for bot-room deal to finish'));
      else setTimeout(poll, 10);
    };
    const deadline = Date.now() + 1500;
    poll();
  }));
  assert.equal((await emit(botReconnectingClient, 'game:bid', { bid: 1 })).ok, true);
  await waitFor(new Promise((resolve, reject) => {
    const poll = () => {
      if (botReconnectState?.players.some((player) => player.isBot && player.bid !== null)) resolve();
      else if (Date.now() > deadline) reject(new Error('Timed out waiting for first bot bid'));
      else setTimeout(poll, 10);
    };
    const deadline = Date.now() + 1500;
    poll();
  }));
  botReconnectingClient.close();
  botClient.close();
  clients.forEach((client) => client.close());
  process.exit(0);
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exit(1);
});
