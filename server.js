const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const RoomManager = require('./src/room/RoomManager');
const registerSocketHandlers = require('./src/socket/handlers');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : '*' }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const rooms = new RoomManager();
app.get('/health', (_req, res) => res.json({ ok: true }));
registerSocketHandlers(io, rooms);

const port = Number(process.env.PORT) || 3000;
server.listen(port, () => {
  console.log(`Call Break server listening on http://localhost:${port}`);
});
