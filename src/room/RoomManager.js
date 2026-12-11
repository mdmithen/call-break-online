const crypto = require('crypto');
const GameEngine = require('../game/GameEngine');

class RoomManager {
  constructor() {
    this.rooms = new Map();
  }

  generateCode() {
    let code;
    do {
      code = String(crypto.randomInt(100000, 1000000));
    } while (this.rooms.has(code));
    return code;
  }

  createRoom(name, socketId) {
    const code = this.generateCode();
    const playerId = crypto.randomUUID();
    const reconnectToken = crypto.randomBytes(16).toString('hex');
    const room = {
      code,
      hostId: playerId,
      status: 'lobby',
      players: [{ playerId, socketId, name: this.cleanName(name), seat: 0, ready: true, connected: true, reconnectToken, score: 0 }]
    };
    this.rooms.set(code, room);
    return { room, player: room.players[0] };
  }

  joinRoom(code, name, socketId) {
    const room = this.rooms.get(String(code));
    if (!room) throw new Error('Room not found');
    if (room.status !== 'lobby') throw new Error('This game has already started');
    if (room.players.length >= 4) throw new Error('Room is full');
    if (room.players.some((p) => p.connected && p.name.toLowerCase() === this.cleanName(name).toLowerCase())) {
      throw new Error('That name is already in use');
    }
    const playerId = crypto.randomUUID();
    const reconnectToken = crypto.randomBytes(16).toString('hex');
    const player = { playerId, socketId, name: this.cleanName(name), seat: room.players.length, ready: false, connected: true, reconnectToken, score: 0 };
    room.players.push(player);
    return { room, player };
  }

  cleanName(name) {
    const cleaned = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    return cleaned || 'Player';
  }

  findBySocket(socketId) {
    for (const room of this.rooms.values()) {
      const player = room.players.find((p) => p.socketId === socketId);
      if (player) return { room, player };
    }
    return null;
  }

  setReady(code, playerId, ready) {
    const room = this.rooms.get(code);
    if (!room) throw new Error('Room not found');
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player) throw new Error('Player not found');
    if (room.hostId === playerId) ready = true;
    player.ready = Boolean(ready);
  }

  start(code, playerId) {
    const room = this.rooms.get(code);
    if (!room) throw new Error('Room not found');
    if (room.hostId !== playerId) throw new Error('Only the host can start the game');
    const humanPlayers = room.players.filter((player) => !player.isBot);
    if (humanPlayers.length < 1 || humanPlayers.length > 4) throw new Error('The game requires 1 to 4 human players');
    if (room.botTimer) clearTimeout(room.botTimer);
    room.botTimer = null;
    if (room.dealTimer) clearTimeout(room.dealTimer);
    room.dealTimer = null;
    if (room.trickResolveTimer) clearTimeout(room.trickResolveTimer);
    room.trickResolveTimer = null;
    const occupiedSeats = new Set(room.players.map((player) => player.seat));
    let botNumber = 1;
    for (let seat = 0; seat < 4; seat += 1) {
      if (occupiedSeats.has(seat)) continue;
      room.players.push({
        playerId: `bot-${crypto.randomUUID()}`,
        name: `Bot ${botNumber}`,
        seat,
        ready: true,
        connected: true,
        isBot: true,
        score: 0
      });
      botNumber += 1;
    }
    room.status = 'playing';
    room.game = new GameEngine(Number(process.env.MATCH_LENGTH) || 5);
    room.game.start(room.players);
  }

  reconnect(code, playerId, reconnectToken, socketId) {
    const room = this.rooms.get(code);
    if (!room) throw new Error('Room not found');
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player || player.reconnectToken !== reconnectToken) throw new Error('Invalid reconnect credentials');
    player.socketId = socketId;
    player.connected = true;
    return { room, player };
  }

  disconnect(socketId) {
    const found = this.findBySocket(socketId);
    if (!found) return null;
    found.player.connected = false;
    found.player.socketId = null;
    return found;
  }

  lobbyState(room) {
    return {
      code: room.code,
      status: room.status,
      hostId: room.hostId,
      players: room.players.map((p) => ({
        playerId: p.playerId, name: p.name, seat: p.seat, ready: p.ready, connected: p.connected, isBot: Boolean(p.isBot)
      }))
    };
  }

  deleteRoom(room) {
    if (!room) return;
    if (room.botTimer) clearTimeout(room.botTimer);
    room.botTimer = null;
    if (room.dealTimer) clearTimeout(room.dealTimer);
    room.dealTimer = null;
    if (room.trickResolveTimer) clearTimeout(room.trickResolveTimer);
    room.trickResolveTimer = null;
    this.rooms.delete(room.code);
  }

  removeRoomIfEmpty(room) {
    if (room && room.players.every((p) => !p.connected)) this.deleteRoom(room);
  }
}

module.exports = RoomManager;
