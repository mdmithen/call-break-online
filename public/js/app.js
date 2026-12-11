const socket = io();
const $ = (selector) => document.querySelector(selector);
const screens = {
  menu: $('#menu'), join: $('#join-screen'), rules: $('#rules-screen'),
  lobby: $('#lobby'), game: $('#game')
};

let session = JSON.parse(localStorage.getItem('call-break-session') || 'null');
let roomState = null;
let gameState = null;
let pendingPlayId = null;
let previousHistoryLength = 0;

function showOnly(name) {
  Object.values(screens).forEach((screen) => screen.classList.remove('active'));
  if (screens[name]) screens[name].classList.add('active');
}

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('active');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('active'), 2600);
}

function saveSession() {
  localStorage.setItem('call-break-session', JSON.stringify(session));
}

function renderLobby() {
  if (!roomState) return;
  $('#lobby-code').textContent = roomState.code;
  const grid = $('#seat-grid');
  grid.innerHTML = '';
  for (let seat = 0; seat < 4; seat += 1) {
    const player = roomState.players.find((p) => p.seat === seat);
    const el = document.createElement('div');
    el.className = `seat${player ? '' : ' empty'}${player?.ready ? ' ready' : ''}`;
    el.innerHTML = player
      ? `<div class="seat-avatar">${escapeHtml(player.name).charAt(0).toUpperCase()}</div>
         <h3>${escapeHtml(player.name)}</h3>
         ${roomState.hostId === player.playerId ? '<div class="host-tag">HOST</div>' : ''}
         <div class="seat-status">${player.connected ? (player.ready ? 'READY' : 'NOT READY') : 'DISCONNECTED'}</div>`
      : `<div class="seat-avatar">+</div><h3>Open Seat</h3><div class="seat-status">Waiting</div>`;
    grid.appendChild(el);
  }
  const count = roomState.players.length;
  $('#lobby-status').textContent = count < 4 ? `${count}/4 players joined` : 'Table is full';
  const me = roomState.players.find((p) => p.playerId === session?.playerId);
  $('#ready-btn').textContent = me?.ready ? 'Unready' : 'Ready';
  $('#ready-btn').style.display = roomState.hostId === session?.playerId ? 'none' : '';
  $('#start-btn').disabled = !(roomState.status === 'lobby' && roomState.hostId === session?.playerId);
  $('#start-btn').style.display = roomState.hostId === session?.playerId ? '' : 'none';
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[char]);
}

function suitSymbol(suit) {
  return { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' }[suit] || '';
}

function cardFaceHtml(card) {
  const suit = suitSymbol(card.suit);
  return `<span class="card-corner"><span class="card-rank">${escapeHtml(card.rank)}</span><span class="corner-suit">${suit}</span></span>
    <span class="card-center${['J', 'Q', 'K'].includes(card.rank) ? ' court-card' : ''}" aria-hidden="true">
      <span class="card-suit">${suit}</span>
      ${['J', 'Q', 'K'].includes(card.rank) ? `<span class="court-rank">${escapeHtml(card.rank)}</span>` : ''}
    </span>
    <span class="card-corner bottom-corner" aria-hidden="true"><span class="card-rank">${escapeHtml(card.rank)}</span><span class="corner-suit">${suit}</span></span>`;
}

function cardHtml(card) {
  if (!card) return '';
  const red = card.suit === 'hearts' || card.suit === 'diamonds';
  return `<div class="card${red ? ' red' : ''}" aria-label="${escapeHtml(card.rank)} of ${escapeHtml(card.suit)}">
    ${cardFaceHtml(card)}
  </div>`;
}

function relativeSeat(seat) {
  if (!gameState) return 0;
  const me = gameState.players.find((p) => p.playerId === session.playerId);
  if (!me) return seat;
  return (seat - me.seat + 4) % 4;
}

function positionName(relative) {
  return ['bottom', 'right', 'top', 'left'][relative];
}

function renderGame() {
  if (!gameState) return;
  showOnly('game');
  if (gameState.history.length > previousHistoryLength) {
    const area = $('#played-area');
    area.classList.remove('trick-won');
    void area.offsetWidth;
    area.classList.add('trick-won');
    clearTimeout(renderGame.trickTimer);
    renderGame.trickTimer = setTimeout(() => area.classList.remove('trick-won'), 900);
  }
  previousHistoryLength = gameState.history.length;
  $('#game-code').textContent = session.code;
  $('#round-label').textContent = `Round ${gameState.round}/${gameState.matchLength}`;
  $('#trick-label').textContent = `Trick ${Math.min(gameState.trickNumber, 13)}`;

  ['top', 'bottom', 'left', 'right'].forEach((name) => { $(`#position-${name}`).innerHTML = ''; });
  for (const player of gameState.players) {
    const rel = relativeSeat(player.seat);
    const position = $(`#position-${positionName(rel)}`);
    const active = gameState.phase === 'playing' && gameState.currentPlayerId === player.playerId;
    position.className = `player-position ${positionName(rel)}${active ? ' active' : ''}`;
    position.innerHTML = `<div class="position-avatar" aria-hidden="true">${escapeHtml(player.name.charAt(0).toUpperCase())}</div>
      <div class="position-details"><div class="position-name">${escapeHtml(player.name)}${player.isBot ? ' <span class="bot-tag">BOT</span>' : ''}${player.playerId === gameState.roundStarterId ? ' <span class="bot-tag">STARTER</span>' : ''}</div>
      <div class="position-stats">Bid ${player.bid ?? '—'} · Won ${player.tricks} · ${player.cardsRemaining} cards</div></div>`;
  }

  const area = $('#played-area');
  area.innerHTML = '';
  for (const play of gameState.trick) {
    const player = gameState.players.find((p) => p.playerId === play.playerId);
    const rel = relativeSeat(player.seat);
    const el = document.createElement('div');
    el.className = `played-card${gameState.trickResolving && gameState.trickWinner === play.playerId ? ' trick-winner' : ''}`;
    el.dataset.seat = rel;
    el.innerHTML = cardHtml(play.card);
    area.appendChild(el);
  }

  const hand = $('#hand');
  hand.innerHTML = '';
  const me = gameState.players.find((p) => p.playerId === session.playerId);
  const isMyTurn = gameState.phase === 'playing' && !gameState.trickResolving && gameState.currentPlayerId === session.playerId;
  if (me?.hand) {
    me.hand.forEach((card, index) => {
      const el = document.createElement('button');
      const red = card.suit === 'hearts' || card.suit === 'diamonds';
      const locked = !isMyTurn || pendingPlayId !== null;
      el.type = 'button';
      el.className = `card hand-card${red ? ' red' : ''}${locked ? ' disabled' : ''}`;
      el.setAttribute('aria-label', `${card.rank} of ${card.suit}`);
      el.style.setProperty('--deal-index', index);
      el.disabled = locked;
      el.innerHTML = cardFaceHtml(card);
      el.addEventListener('click', () => {
        if (!isMyTurn || pendingPlayId !== null) return;
        pendingPlayId = card.id;
        el.classList.add('selected');
        hand.querySelectorAll('.hand-card').forEach((otherCard) => {
          otherCard.disabled = true;
          otherCard.classList.add('disabled');
        });
        el.classList.add('playing');
        socket.emit('game:play', { cardId: card.id }, (res) => {
          if (!res.ok) {
            pendingPlayId = null;
            toast(res.error);
            renderGame();
          }
        });
      });
      hand.appendChild(el);
    });
  }

  const bidPanel = $('#bid-panel');
  bidPanel.innerHTML = '';
  const bidding = gameState.phase === 'bidding' && gameState.currentBidderId === session.playerId;
  bidPanel.className = `bid-panel${bidding ? ' active' : ''}`;
  if (bidding) {
    for (let bid = 1; bid <= 13; bid += 1) {
      const button = document.createElement('button');
      button.textContent = bid;
      button.addEventListener('click', () => socket.emit('game:bid', { bid }, (res) => {
        if (!res.ok) toast(res.error);
      }));
      bidPanel.appendChild(button);
    }
  }

  const message = $('#action-message');
  message.innerHTML = '';
  if (gameState.phase === 'bidding') {
    const bidder = gameState.players.find((p) => p.playerId === gameState.currentBidderId);
    message.textContent = gameState.currentBidderId === session.playerId ? 'Choose your bid' : `${bidder?.name || 'Player'} is bidding`;
  } else if (gameState.phase === 'playing') {
    const player = gameState.players.find((p) => p.playerId === gameState.currentPlayerId);
    message.textContent = gameState.trickResolving
      ? 'Trick resolving'
      : gameState.currentPlayerId === session.playerId ? 'Your turn — play a card' : `${player?.name || 'Player'} is playing`;
  } else if (gameState.phase === 'round-end') {
    const host = gameState.players.find((p) => p.playerId === session.playerId);
    message.innerHTML = 'Round complete';
    if (roomState?.hostId === session.playerId) {
      const button = document.createElement('button');
      button.className = 'primary-btn';
      button.style.marginLeft = '10px';
      button.textContent = 'Next Round';
      button.onclick = () => socket.emit('game:next-round', {}, (res) => { if (!res.ok) toast(res.error); });
      message.appendChild(button);
    }
  } else if (gameState.phase === 'match-end') {
    const winner = [...gameState.players].sort((a, b) => b.score - a.score)[0];
    message.textContent = `Match complete — ${winner.name} wins`;
  }

  const score = $('#score-panel');
  score.innerHTML = `<div class="eyebrow">SCORES</div>` + gameState.players.map((p) =>
    `<div class="score-row"><span>${escapeHtml(p.name)}${p.isBot ? ' <span class="bot-tag">BOT</span>' : ''}</span><span>${p.bid ?? '—'} / ${p.tricks}</span><strong>${p.score}</strong></div>`
  ).join('');
}

$('#create-room').addEventListener('click', () => {
  const name = prompt('Enter your name', 'Player')?.trim();
  if (!name) return;
  socket.emit('room:create', { name }, (res) => {
    if (!res.ok) return toast(res.error);
    session = { code: res.code, playerId: res.playerId, reconnectToken: res.reconnectToken };
    saveSession();
    roomState = res.room;
    showOnly('lobby');
    renderLobby();
  });
});
$('#show-join').addEventListener('click', () => screens.join.classList.add('active'));
$('#show-rules').addEventListener('click', () => screens.rules.classList.add('active'));
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => button.closest('.modal-screen').classList.remove('active')));

$('#join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = $('#join-name').value.trim();
  const code = $('#join-code').value.trim();
  if (!name || !/^\d{6}$/.test(code)) return toast('Enter a name and 6-digit code');
  socket.emit('room:join', { name, code }, (res) => {
    if (!res.ok) return toast(res.error);
    session = { code: res.code, playerId: res.playerId, reconnectToken: res.reconnectToken };
    saveSession();
    roomState = res.room;
    screens.join.classList.remove('active');
    showOnly('lobby');
    renderLobby();
  });
});

$('#join-code').addEventListener('input', (event) => {
  event.target.value = event.target.value.replace(/\D/g, '').slice(0, 6);
});
$('#ready-btn').addEventListener('click', () => {
  const me = roomState?.players.find((p) => p.playerId === session?.playerId);
  socket.emit('room:ready', { ready: !me?.ready }, (res) => { if (!res.ok) toast(res.error); });
});
$('#start-btn').addEventListener('click', () => {
  socket.emit('room:start', {}, (res) => { if (!res.ok) toast(res.error); });
});
$('#copy-code').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(roomState.code); toast('Room code copied'); }
  catch { toast(`Room code: ${roomState.code}`); }
});
$('#exit-game').addEventListener('click', () => {
  socket.emit('room:leave', {}, () => {});
  localStorage.removeItem('call-break-session');
  session = null;
  gameState = null;
  roomState = null;
  pendingPlayId = null;
  previousHistoryLength = 0;
  showOnly('menu');
});

socket.on('room:update', (room) => {
  roomState = room;
  if (room.status === 'lobby') {
    showOnly('lobby');
    renderLobby();
  }
});
socket.on('game:started', () => toast('The game has started'));
socket.on('game:update', (state) => {
  if (pendingPlayId && !state.players.find((p) => p.playerId === session?.playerId)?.hand?.some((card) => card.id === pendingPlayId)) {
    pendingPlayId = null;
  }
  gameState = state;
  renderGame();
});
socket.on('disconnect', () => toast('Connection lost — reconnecting'));
socket.on('connect', () => {
  if (session?.code && session?.playerId && session?.reconnectToken) {
    socket.emit('room:reconnect', session, (res) => {
      if (!res.ok) {
        localStorage.removeItem('call-break-session');
        session = null;
        toast(res.error);
        showOnly('menu');
      }
    });
  }
});
