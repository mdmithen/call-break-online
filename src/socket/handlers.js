function registerSocketHandlers(io, rooms) {
  const configuredDealAnimationMs = Number(process.env.DEAL_ANIMATION_MS);
  const DEAL_ANIMATION_MS = Number.isFinite(configuredDealAnimationMs) && configuredDealAnimationMs >= 0
    ? configuredDealAnimationMs
    : 2000;
  const configuredResolveDelay = Number(process.env.TRICK_RESOLVE_DELAY_MS);
  const TRICK_RESOLVE_DELAY_MS = Number.isFinite(configuredResolveDelay) && configuredResolveDelay >= 0
    ? configuredResolveDelay
    : 2000;

  io.on('connection', (socket) => {
    const ackError = (ack, error) => {
      if (typeof ack === 'function') ack({ ok: false, error: error.message });
    };

    function emitLobby(room) {
      io.to(room.code).emit('room:update', rooms.lobbyState(room));
    }

    function emitGame(room) {
      for (const player of room.players) {
        if (player.connected && player.socketId) {
          io.to(player.socketId).emit('game:update', room.game.getPublicState(player.playerId));
        }
      }
    }

    function clearBotTimer(room) {
      if (room.botTimer) clearTimeout(room.botTimer);
      room.botTimer = null;
    }

    function clearTrickResolveTimer(room) {
      if (room.trickResolveTimer) clearTimeout(room.trickResolveTimer);
      room.trickResolveTimer = null;
      if (room.game) room.game.trickResolveAt = null;
    }

    function clearDealTimer(room, finishDealing = false) {
      if (room.dealTimer) clearTimeout(room.dealTimer);
      room.dealTimer = null;
      if (finishDealing) room.game?.finishDealing();
    }

    function beginDealAnimation(room) {
      const game = room.game;
      clearBotTimer(room);
      clearDealTimer(room);
      game.beginDealing();
      emitGame(room);
      const timer = setTimeout(() => {
        if (room.dealTimer !== timer) return;
        room.dealTimer = null;
        if (!rooms.rooms.has(room.code) || room.game !== game || !game.dealing) return;
        game.finishDealing();
        emitGame(room);
        scheduleBotTurn(room);
      }, DEAL_ANIMATION_MS);
      room.dealTimer = timer;
    }

    function scheduleTrickResolution(room) {
      const game = room.game;
      if (!game?.trickResolving || room.trickResolveTimer) return;
      if (!Number.isFinite(game.resolveDelayMs)) game.resolveDelayMs = TRICK_RESOLVE_DELAY_MS;
      if (!Number.isFinite(game.trickResolveAt)) {
        game.trickResolveAt = Date.now() + TRICK_RESOLVE_DELAY_MS;
      }
      const remainingDelay = Math.max(0, game.trickResolveAt - Date.now());
      room.trickResolveTimer = setTimeout(() => {
        room.trickResolveTimer = null;
        if (!rooms.rooms.has(room.code) || room.game !== game || !game.trickResolving) return;
        try {
          game.resolveTrick();
          game.trickResolveAt = null;
          emitGame(room);
          if (game.phase === 'match-end') {
            clearBotTimer(room);
            clearDealTimer(room);
          }
          else scheduleBotTurn(room);
        } catch (error) {
          console.error(`Trick resolution failed in room ${room.code}:`, error);
          clearBotTimer(room);
        }
      }, remainingDelay);
    }

    function scheduleBotTurn(room) {
      const game = room.game;
      const hasConnectedHuman = room.players.some((player) => !player.isBot && player.connected);
      if (!rooms.rooms.has(room.code) || !game || !hasConnectedHuman) {
        clearBotTimer(room);
        clearTrickResolveTimer(room);
        clearDealTimer(room, true);
        return;
      }
      if (game.dealing) {
        clearBotTimer(room);
        return;
      }
      if (game.trickResolving) {
        clearBotTimer(room);
        return;
      }
      if (!['bidding', 'playing'].includes(game.phase)) {
        clearBotTimer(room);
        return;
      }
      const playerId = game.phase === 'bidding'
        ? game.currentBidderId()
        : game.players[game.currentPlayerIndex]?.playerId;
      const player = game.getPlayer(playerId);
      if (!player?.isBot || room.botTimer) return;

      room.botTimer = setTimeout(() => {
        room.botTimer = null;
        if (!rooms.rooms.has(room.code) || room.game !== game ||
            !room.players.some((human) => !human.isBot && human.connected)) return;
        try {
          if (game.phase === 'bidding' && game.currentBidderId() === playerId) {
            game.submitBid(playerId, game.estimateBotBid(playerId));
          } else if (game.phase === 'playing' &&
              game.players[game.currentPlayerIndex]?.playerId === playerId) {
            game.playCard(playerId, game.chooseBotCard(playerId).id);
          } else {
            return;
          }
          if (game.trickResolving) scheduleTrickResolution(room);
          emitGame(room);
          if (game.phase === 'match-end') clearBotTimer(room);
          else if (!game.trickResolving) scheduleBotTurn(room);
        } catch (error) {
          console.error(`Bot action failed in room ${room.code}:`, error);
          clearBotTimer(room);
        }
      }, 700 + Math.floor(Math.random() * 501));
    }

    socket.on('room:create', ({ name } = {}, ack) => {
      try {
        const { room, player } = rooms.createRoom(name, socket.id);
        socket.join(room.code);
        if (typeof ack === 'function') ack({
          ok: true,
          code: room.code,
          playerId: player.playerId,
          reconnectToken: player.reconnectToken,
          room: rooms.lobbyState(room)
        });
        emitLobby(room);
      } catch (error) {
        ackError(ack, error);
      }
    });

    socket.on('room:join', ({ code, name } = {}, ack) => {
      try {
        const { room, player } = rooms.joinRoom(code, name, socket.id);
        socket.join(room.code);
        if (typeof ack === 'function') ack({
          ok: true,
          code: room.code,
          playerId: player.playerId,
          reconnectToken: player.reconnectToken,
          room: rooms.lobbyState(room)
        });
        emitLobby(room);
      } catch (error) {
        ackError(ack, error);
      }
    });

    socket.on('room:ready', ({ ready } = {}, ack) => {
      try {
        const found = rooms.findBySocket(socket.id);
        if (!found) throw new Error('You are not in a room');
        rooms.setReady(found.room.code, found.player.playerId, ready);
        if (typeof ack === 'function') ack({ ok: true });
        emitLobby(found.room);
      } catch (error) {
        ackError(ack, error);
      }
    });

    socket.on('room:start', (_payload, ack) => {
      try {
        const found = rooms.findBySocket(socket.id);
        if (!found) throw new Error('You are not in a room');
        rooms.start(found.room.code, found.player.playerId);
        found.room.game.dealAnimationMs = DEAL_ANIMATION_MS;
        found.room.game.resolveDelayMs = TRICK_RESOLVE_DELAY_MS;
        if (typeof ack === 'function') ack({ ok: true });
        emitLobby(found.room);
        io.to(found.room.code).emit('game:started');
        beginDealAnimation(found.room);
      } catch (error) {
        ackError(ack, error);
      }
    });

    socket.on('game:bid', ({ bid } = {}, ack) => {
      try {
        const found = rooms.findBySocket(socket.id);
        if (!found || !found.room.game) throw new Error('No active game');
        found.room.game.submitBid(found.player.playerId, Number(bid));
        if (typeof ack === 'function') ack({ ok: true });
        emitGame(found.room);
        scheduleBotTurn(found.room);
      } catch (error) {
        ackError(ack, error);
      }
    });

    socket.on('game:play', ({ cardId } = {}, ack) => {
      try {
        const found = rooms.findBySocket(socket.id);
        if (!found || !found.room.game) throw new Error('No active game');
        const result = found.room.game.playCard(found.player.playerId, cardId);
        if (found.room.game.trickResolving) scheduleTrickResolution(found.room);
        emitGame(found.room);
        if (typeof ack === 'function') ack({ ok: true, result });
        if (found.room.game.phase === 'match-end') {
          clearBotTimer(found.room);
          clearTrickResolveTimer(found.room);
          clearDealTimer(found.room);
        }
        else scheduleBotTurn(found.room);
      } catch (error) {
        ackError(ack, error);
      }
    });

    socket.on('game:next-round', (_payload, ack) => {
      try {
        const found = rooms.findBySocket(socket.id);
        if (!found || !found.room.game) throw new Error('No active game');
        if (found.room.hostId !== found.player.playerId) throw new Error('Only the host can continue');
        clearDealTimer(found.room);
        found.room.game.nextRound();
        beginDealAnimation(found.room);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (error) {
        ackError(ack, error);
      }
    });

    socket.on('room:reconnect', ({ code, playerId, reconnectToken } = {}, ack) => {
      try {
        const { room, player } = rooms.reconnect(code, playerId, reconnectToken, socket.id);
        socket.join(room.code);
        if (typeof ack === 'function') ack({ ok: true, room: rooms.lobbyState(room), playerId });
        emitLobby(room);
        if (room.game) {
          if (room.game.trickResolving) scheduleTrickResolution(room);
          if (room.game.dealing) {
            socket.emit('game:update', room.game.getPublicState(playerId, { skipDealAnimation: true }));
          } else {
            emitGame(room);
            scheduleBotTurn(room);
          }
        }
      } catch (error) {
        ackError(ack, error);
      }
    });

    socket.on('room:leave', (_payload, ack) => {
      leaveSocket();
      if (typeof ack === 'function') ack({ ok: true });
    });

    function leaveSocket() {
      const found = rooms.findBySocket(socket.id);
      if (!found) return;
      socket.leave(found.room.code);
      if (found.room.status === 'playing') {
        found.player.connected = false;
        found.player.socketId = null;
        if (found.room.hostId === found.player.playerId) {
          const connectedPlayer = found.room.players.find((p) => p.connected);
          if (connectedPlayer) found.room.hostId = connectedPlayer.playerId;
        }
        emitLobby(found.room);
        emitGame(found.room);
        scheduleBotTurn(found.room);
      } else {
        found.room.players = found.room.players.filter((p) => p.socketId !== socket.id);
        if (found.room.players.length === 0) {
          rooms.deleteRoom(found.room);
        } else {
          found.room.players.forEach((p, seat) => { p.seat = seat; });
          if (found.room.hostId === found.player.playerId) found.room.hostId = found.room.players[0].playerId;
          found.room.players.forEach((p) => { p.ready = p.playerId === found.room.hostId ? true : p.ready; });
          emitLobby(found.room);
        }
      }
    }

    socket.on('disconnect', () => {
      const found = rooms.disconnect(socket.id);
      if (found) {
        emitLobby(found.room);
        if (found.room.game) {
          emitGame(found.room);
          scheduleBotTurn(found.room);
        }
      }
    });
  });
}

module.exports = registerSocketHandlers;
