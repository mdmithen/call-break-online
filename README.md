# Call Break Online

A real-time 4-player Call Break game built with Node.js, Express, and Socket.IO.

## Features

- Private 6-digit rooms with a 4-player limit
- Host-controlled lobby and ready states
- Server-authoritative dealing, bidding, turns, trick resolution, and scoring
- Per-player card privacy
- Reconnection by saved room credentials
- Responsive casino-style card table
- Configurable match length and port

## Scoring Variant

Each round, a player scores `+bid` for winning exactly their bid or one overtrick. For any other
trick count, they score `-bid`. The match ends when any player's total reaches 29 points.

Set `TARGET_SCORE` to change the default 29-point target. `MATCH_LENGTH` can optionally set a
safety cap on the number of rounds; it is unset by default.

## Local Development

Requirements: Node.js 18 or newer.

```bash
npm install
npm start
```

Open `http://localhost:3000`. Open three more browser tabs/devices and join the same room code.

For development reloads:

```bash
npm run dev
```

## Environment Variables

- `PORT`: HTTP port, default `3000`
- `TARGET_SCORE`: match-ending score target, default `29`
- `MATCH_LENGTH`: optional maximum rounds per match; unset by default
- `CORS_ORIGIN`: comma-separated allowed origins, or `*` for unrestricted development

## Multiplayer Flow

1. The host creates a room and shares its 6-digit code.
2. Up to three additional players can join and optionally press Ready.
3. The host starts when ready; empty seats are filled with bots.
4. Bidding proceeds through seats 1–4.
5. Players follow suit, or play a trump/other suit if unable to follow.
6. After 13 tricks, the round score is shown.
7. The host starts the next round until match end.

Cards are shuffled with Node.js cryptographic random values and never sent to opposing player views. Every bid and played card is validated against the server game state.

## Bot Mode

The host can start with one to four human players, without waiting for Ready states. Empty seats are filled with server-controlled bots for the match; bots bid from their own hands and use the same legal-card rules as human players.

## Tests

```bash
npm test
npm run test:e2e
```

`test:e2e` starts an isolated server on port `3101`, creates a room with four Socket.IO clients, reconnects one player, bids, plays all 13 tricks, and verifies synchronized end-of-match scores.

## Render Deployment

1. Push the project to GitHub.
2. Create a Render Web Service.
3. Set build command to `npm install`.
4. Set start command to `npm start`.
5. Configure `NODE_VERSION=18`, optional `TARGET_SCORE`/`MATCH_LENGTH`, and optional `CORS_ORIGIN`.
6. Deploy and use the Render HTTPS URL.

Render supports WebSockets; keep session affinity enabled for normal Socket.IO operation.

## Static Frontend with Separate Backend

The recommended deployment is a single Render Web Service because it serves both the frontend and Socket.IO backend. A separate Vercel frontend is not required.
