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
let renderedHandSignature = null;
let dealAnimationRound = null;
let handRevealRound = null;
let dealCleanupTimer = null;
let renderedTrickKey = null;
let trickSweepTimer = null;
let trickCleanupTimer = null;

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

function getRelativePosition(seat, mySeat) {
  return (seat - mySeat + 4) % 4;
}

function getMySeat() {
  const me = gameState?.players.find((player) => player.playerId === session?.playerId);
  return Number.isInteger(me?.seat) ? me.seat : 0;
}

function positionName(relative) {
  return ['bottom', 'right', 'top', 'left'][relative];
}

function clearDealAnimation() {
  clearTimeout(dealCleanupTimer);
  dealCleanupTimer = null;
  document.querySelector('.deal-animation')?.remove();
}

function startDealAnimation() {
  if (!gameState.dealing || gameState.skipDealAnimation || dealAnimationRound === gameState.round) return;
  dealAnimationRound = gameState.round;
  try {
    const table = $('.table');
    const tableRect = table.getBoundingClientRect();
    const centerX = tableRect.left + tableRect.width / 2;
    const centerY = tableRect.top + tableRect.height / 2;
    const root = document.createElement('div');
    root.className = 'deal-animation';
    table.appendChild(root);

    const startSeat = Number.isInteger(gameState.roundStarterSeat) ? gameState.roundStarterSeat : 0;
    for (let index = 0; index < 52; index += 1) {
      const seat = (startSeat + index % 4) % 4;
      const player = gameState.players.find((item) => item.seat === seat);
      if (!player) continue;
      const position = $(`#position-${positionName(getRelativePosition(player.seat, getMySeat()))}`);
      const target = position.getBoundingClientRect();
      const card = document.createElement('div');
      card.className = 'deal-card';
      card.style.setProperty('--deal-x', `${target.left + target.width / 2 - centerX}px`);
      card.style.setProperty('--deal-y', `${target.top + target.height / 2 - centerY}px`);
      card.style.animationDelay = `${index * 32}ms`;
      root.appendChild(card);
    }

    const duration = Number.isFinite(gameState.dealAnimationMs) ? gameState.dealAnimationMs : 2000;
    dealCleanupTimer = setTimeout(clearDealAnimation, duration + 100);
  } catch (error) {
    console.warn('Deal animation failed:', error);
    clearDealAnimation();
  }
}

function clearTrickAnimationTimers() {
  clearTimeout(trickSweepTimer);
  clearTimeout(trickCleanupTimer);
  trickSweepTimer = null;
  trickCleanupTimer = null;
}

function startTrickCollection() {
  const winner = gameState.players.find((player) => player.playerId === gameState.trickWinner);
  const winnerPositionId = winner && `position-${positionName(getRelativePosition(winner.seat, getMySeat()))}`;
  const area = $('#played-area');
  if (!winnerPositionId || !area.children.length) return;

  const resolveAt = Number.isFinite(gameState.trickResolveAt)
    ? gameState.trickResolveAt
    : Date.now() + (gameState.resolveDelayMs || 2000);
  trickSweepTimer = setTimeout(() => {
    trickSweepTimer = null;
    const remaining = Math.max(0, resolveAt - Date.now());
    const duration = Math.min(450, Math.max(1, remaining - 25));
    try {
      const winnerPosition = $(`#${winnerPositionId}`);
      if (!winnerPosition) return;
      const target = winnerPosition.getBoundingClientRect();
      const areaBounds = area.getBoundingClientRect();
      const cards = [...area.querySelectorAll('.played-card')];
      if (!cards.length) return;
      for (const card of cards) {
        const bounds = card.getBoundingClientRect();
        card.style.position = 'absolute';
        card.style.left = `${bounds.left - areaBounds.left}px`;
        card.style.top = `${bounds.top - areaBounds.top}px`;
        card.style.right = 'auto';
        card.style.bottom = 'auto';
        card.style.width = `${bounds.width}px`;
        card.style.height = `${bounds.height}px`;
        card.style.transform = 'none';
        card.style.transition = `transform ${duration}ms ease-in-out, opacity ${duration}ms ease-in-out`;
        card.classList.add('collecting');
      }
      void cards[0].offsetWidth;
      requestAnimationFrame(() => {
        try {
          for (const card of cards) {
            const bounds = card.getBoundingClientRect();
            card.style.transform = `translate(${target.left + target.width / 2 - (bounds.left + bounds.width / 2)}px, ${target.top + target.height / 2 - (bounds.top + bounds.height / 2)}px) scale(.16)`;
            card.style.opacity = '0';
          }
        } catch (error) {
          console.warn('Trick collection animation failed:', error);
          cards.forEach((card) => card.remove());
        }
      });
      trickCleanupTimer = setTimeout(() => cards.forEach((card) => card.remove()), duration + 100);
    } catch (error) {
      console.warn('Trick collection animation failed:', error);
    }
  }, Math.max(0, resolveAt - Date.now() - 500));
}

function playHandCard(cardId, element) {
  const isMyTurn = gameState && !gameState.dealing && !gameState.skipDealAnimation &&
    gameState.phase === 'playing' && !gameState.trickResolving &&
    gameState.currentPlayerId === session?.playerId;
  if (!isMyTurn || pendingPlayId !== null) return;
  pendingPlayId = cardId;
  renderedHandSignature = null;
  element.classList.add('selected', 'playing');
  $('#hand').querySelectorAll('.hand-card').forEach((otherCard) => {
    otherCard.disabled = true;
    otherCard.classList.add('disabled');
  });
  socket.emit('game:play', { cardId }, (res) => {
    if (!res.ok) {
      pendingPlayId = null;
      toast(res.error);
      renderGame();
    }
  });
}

function renderGame() {
  if (!gameState) return;
  showOnly('game');
  if (gameState.skipDealAnimation) {
    dealAnimationRound = gameState.round;
    handRevealRound = gameState.round;
  }
  if (!gameState.dealing) clearDealAnimation();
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
  $('#round-label').textContent = gameState.matchLength
    ? `Round ${gameState.round}/${gameState.matchLength}`
    : `Round ${gameState.round}`;
  $('#trick-label').textContent = `Trick ${Math.min(gameState.trickNumber, 13)}`;

  ['top', 'bottom', 'left', 'right'].forEach((name) => { $(`#position-${name}`).innerHTML = ''; });
  for (const player of gameState.players) {
    const rel = getRelativePosition(player.seat, getMySeat());
    const position = $(`#position-${positionName(rel)}`);
    const activePlayerId = gameState.dealing || gameState.skipDealAnimation || gameState.trickResolving
      ? null
      : gameState.phase === 'bidding' ? gameState.currentBidderId
        : gameState.phase === 'playing' ? gameState.currentPlayerId : null;
    const isTurn = activePlayerId === player.playerId;
    const active = isTurn && gameState.phase === 'playing';
    const trickWinner = gameState.trickResolving && gameState.trickWinner === player.playerId;
    position.className = `player-position ${positionName(rel)}${active ? ' active' : ''}${trickWinner ? ' trick-winner-position' : ''}`;
    position.innerHTML = `<div class="position-avatar" aria-hidden="true">${escapeHtml(player.name.charAt(0).toUpperCase())}</div>
      <div class="position-details"><div class="position-name${isTurn ? ' turn-glow' : ''}">${escapeHtml(player.name)}${player.isBot ? ' <span class="bot-tag">BOT</span>' : ''}${player.playerId === gameState.roundStarterId ? ' <span class="bot-tag">STARTER</span>' : ''}</div>
      <div class="position-stats">Bid ${player.bid ?? '—'} · Won ${player.tricks} · ${player.cardsRemaining} cards</div></div>`;
  }
  if (gameState.dealing) startDealAnimation();

  const area = $('#played-area');
  const trickKey = `${gameState.round}:${gameState.trickNumber}:${gameState.trickResolving}:${gameState.trickWinner || ''}:${gameState.trick.map((play) => `${play.playerId}:${play.card.id}`).join('|')}`;
  if (trickKey !== renderedTrickKey) {
    clearTrickAnimationTimers();
    area.innerHTML = '';
    renderedTrickKey = trickKey;
    for (const play of gameState.trick) {
      const player = gameState.players.find((p) => p.playerId === play.playerId);
      const seat = Number.isInteger(play.seat) ? play.seat : player?.seat;
      if (!Number.isInteger(seat)) continue;
      const rel = getRelativePosition(seat, getMySeat());
      const el = document.createElement('div');
      const isWinner = gameState.trickResolving && gameState.trickWinner === play.playerId;
      el.className = `played-card${isWinner ? ' trick-winner' : gameState.trickResolving ? ' trick-dim' : ''}`;
      el.dataset.seat = rel;
      el.innerHTML = cardHtml(play.card);
      area.appendChild(el);
    }
    if (gameState.trickResolving) startTrickCollection();
  }

  const hand = $('#hand');
  const animateHand = !gameState.dealing && !gameState.skipDealAnimation &&
    dealAnimationRound === gameState.round && handRevealRound !== gameState.round;
  if (animateHand) handRevealRound = gameState.round;
  const me = gameState.players.find((p) => p.playerId === session.playerId);
  const isMyTurn = !gameState.dealing && !gameState.skipDealAnimation &&
    gameState.phase === 'playing' && !gameState.trickResolving && gameState.currentPlayerId === session.playerId;
  const handCards = !gameState.dealing ? me?.hand || [] : [];
  const handSignature = [
    session.playerId,
    gameState.round,
    gameState.phase,
    gameState.dealing,
    gameState.skipDealAnimation,
    handCards.map((card) => card.id).join(','),
    isMyTurn,
    pendingPlayId
  ].join('|');
  if (handSignature !== renderedHandSignature) {
    const existing = new Map([...hand.querySelectorAll('.hand-card')].map((card) => [card.dataset.cardId, card]));
    const orderedCards = [];
    const locked = !isMyTurn || pendingPlayId !== null;
    handCards.forEach((card, index) => {
      let el = existing.get(card.id);
      if (el) {
        existing.delete(card.id);
      } else {
        el = document.createElement('button');
        el.type = 'button';
        el.className = 'card hand-card';
        el.dataset.cardId = card.id;
        el.setAttribute('aria-label', `${card.rank} of ${card.suit}`);
        el.innerHTML = cardFaceHtml(card);
        el.addEventListener('click', () => playHandCard(el.dataset.cardId, el));
      }
      const red = card.suit === 'hearts' || card.suit === 'diamonds';
      el.classList.toggle('red', red);
      el.classList.toggle('disabled', locked);
      el.classList.toggle('selected', pendingPlayId === card.id);
      el.classList.toggle('playing', pendingPlayId === card.id);
      el.disabled = locked;
      el.style.setProperty('--deal-index', index);
      if (animateHand) {
        el.classList.remove('deal-reveal');
        el.addEventListener('animationend', () => el.classList.remove('deal-reveal'), { once: true });
        void el.offsetWidth;
        el.classList.add('deal-reveal');
      }
      orderedCards.push(el);
    });
    existing.forEach((card) => card.remove());
    orderedCards.forEach((card, index) => {
      const current = hand.children[index];
      if (current !== card) hand.insertBefore(card, current || null);
    });
    renderedHandSignature = handSignature;
  }

  const bidPanel = $('#bid-panel');
  bidPanel.innerHTML = '';
  const bidding = !gameState.dealing && !gameState.skipDealAnimation &&
    gameState.phase === 'bidding' && gameState.currentBidderId === session.playerId;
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
  if (gameState.dealing || gameState.skipDealAnimation) {
    message.textContent = 'Dealing cards…';
  } else if (gameState.phase === 'bidding') {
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
  renderedHandSignature = null;
  dealAnimationRound = null;
  handRevealRound = null;
  renderedTrickKey = null;
  clearDealAnimation();
  clearTrickAnimationTimers();
  $('#played-area').innerHTML = '';
  showOnly('menu');
});

socket.on('room:update', (room) => {
  roomState = room;
  if (room.status === 'lobby') {
    showOnly('lobby');
    renderLobby();
  }
});
socket.on('game:started', () => {
  renderedHandSignature = null;
  dealAnimationRound = null;
  handRevealRound = null;
  renderedTrickKey = null;
  clearDealAnimation();
  clearTrickAnimationTimers();
  toast('The game has started');
});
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
