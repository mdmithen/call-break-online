const { createDeck } = require('./deck');
const { scoreRound } = require('./scoring');

class GameEngine {
  constructor(matchLength = 0, targetScore = Number(process.env.TARGET_SCORE) || 29) {
    this.matchLength = Number.isInteger(matchLength) && matchLength > 0 ? matchLength : 0;
    this.targetScore = Number.isInteger(targetScore) && targetScore > 0 ? targetScore : 29;
    this.round = 0;
    this.phase = 'waiting';
    this.spadesBroken = false;
    this.dealing = false;
    this.dealAnimationMs = 2000;
    this.resolveDelayMs = 2000;
  }

  start(players) {
    this.round = 1;
    this.phase = 'bidding';
    this.dealing = false;
    this.roundStarterIndex = 0;
    this.trick = [];
    this.trickResolving = false;
    this.trickWinner = null;
    this.trickNumber = 1;
    this.history = [];
    this.players = players
      .map((p, index) => ({
        ...p,
        seat: Number.isInteger(p.seat) ? p.seat : index,
        hand: [],
        bid: null,
        tricks: 0,
        score: p.score || 0,
        seatOrder: index
      }))
      .sort((a, b) => a.seat - b.seat || a.seatOrder - b.seatOrder)
      .map(({ seatOrder, ...player }) => player);
    this.deal();
  }

  getRoundStarterIndex() {
    if (!Number.isInteger(this.roundStarterIndex) ||
        this.roundStarterIndex < 0 ||
        this.roundStarterIndex >= this.players.length) return 0;
    return this.roundStarterIndex;
  }

  deal() {
    const deck = createDeck();
    this.spadesBroken = false;
    this.players.forEach((p) => { p.hand = []; p.bid = null; p.tricks = 0; });
    deck.forEach((card, index) => this.players[index % 4].hand.push(card));
    for (const player of this.players) {
      player.hand.sort((a, b) => {
        const suitOrder = { clubs: 0, diamonds: 1, hearts: 2, spades: 3 };
        return suitOrder[a.suit] - suitOrder[b.suit] || a.value - b.value;
      });
    }
    this.phase = 'bidding';
    this.currentBiddingIndex = this.getRoundStarterIndex();
    this.currentPlayerIndex = this.currentBiddingIndex;
    this.bidsSubmitted = 0;
    this.trickResolving = false;
    this.trickWinner = null;
  }

  currentBidderId() {
    return this.players[this.currentBiddingIndex]?.playerId;
  }

  beginDealing() {
    this.dealing = true;
  }

  finishDealing() {
    this.dealing = false;
  }

  submitBid(playerId, bid) {
    if (this.dealing) throw new Error('Cards are still being dealt');
    if (this.trickResolving) throw new Error('The trick is resolving');
    if (this.phase !== 'bidding') throw new Error('Bidding is not active');
    if (this.players[this.currentBiddingIndex].playerId !== playerId) throw new Error('It is not your turn to bid');
    if (!Number.isInteger(bid) || bid < 1 || bid > 13) throw new Error('Bid must be between 1 and 13');
    this.players[this.currentBiddingIndex].bid = bid;
    this.bidsSubmitted += 1;
    this.currentBiddingIndex = (this.currentBiddingIndex + 1) % this.players.length;
    if (this.bidsSubmitted >= this.players.length) {
      this.phase = 'playing';
      this.currentPlayerIndex = this.getRoundStarterIndex();
      this.trick = [];
      this.trickNumber = 1;
    }
  }

  getPlayer(playerId) {
    return this.players.find((p) => p.playerId === playerId);
  }

  getLegalCards(playerId) {
    if (this.trickResolving) throw new Error('The trick is resolving');
    if (this.phase !== 'playing') throw new Error('The game is not in the playing phase');
    const playerIndex = this.players.findIndex((p) => p.playerId === playerId);
    if (playerIndex !== this.currentPlayerIndex) throw new Error('It is not your turn');
    const player = this.players[playerIndex];
    if (this.trick.length === 0) {
      const nonSpades = player.hand.filter((card) => card.suit !== 'spades');
      return !this.spadesBroken && nonSpades.length ? nonSpades : [...player.hand];
    }
    const leadSuit = this.trick[0].card.suit;
    const followingCards = player.hand.filter((card) => card.suit === leadSuit);
    if (followingCards.length === 0) return [...player.hand];
    const highestLeadSuitValue = Math.max(
      ...this.trick
        .filter((play) => play.card.suit === leadSuit)
        .map((play) => play.card.value)
    );
    const beatingCards = followingCards.filter((card) => card.value > highestLeadSuitValue);
    return beatingCards.length ? beatingCards : followingCards;
  }

  estimateBotBid(playerId) {
    const player = this.getPlayer(playerId);
    if (!player?.isBot) throw new Error('Player is not a bot');
    let estimate = 0;
    for (const card of player.hand) {
      if (card.rank === 'A') estimate += 1;
      else if (card.rank === 'K') estimate += 0.6;
      if (card.suit === 'spades' && card.value >= 11) estimate += 0.5;
    }
    const suitCounts = new Map();
    for (const card of player.hand) suitCounts.set(card.suit, (suitCounts.get(card.suit) || 0) + 1);
    estimate += [...suitCounts.values()].filter((count) => count >= 5).length * 0.5;
    return Math.max(1, Math.min(13, Math.round(estimate)));
  }

  chooseBotCard(playerId) {
    const player = this.getPlayer(playerId);
    if (!player?.isBot) throw new Error('Player is not a bot');
    const legalCards = this.getLegalCards(playerId);
    if (this.trick.length === 0) {
      const needsTricks = player.tricks < player.bid;
      return [...legalCards].sort((a, b) => needsTricks
        ? (Number(b.suit === 'spades') - Number(a.suit === 'spades')) || b.value - a.value
        : a.value - b.value)[0];
    }
    const winningCards = legalCards.filter((card) =>
      this.getTrickWinner([...this.trick, { playerId, card }]).playerId === playerId
    );
    return [...(winningCards.length ? winningCards : legalCards)].sort((a, b) => a.value - b.value)[0];
  }

  playCard(playerId, cardId) {
    const legalCards = this.getLegalCards(playerId);
    const playerIndex = this.currentPlayerIndex;
    const player = this.players[playerIndex];
    const cardIndex = player.hand.findIndex((card) => card.id === cardId);
    if (cardIndex === -1) throw new Error('Card is not in your hand');
    const card = player.hand[cardIndex];
    if (!legalCards.some((legalCard) => legalCard.id === cardId)) {
      if (this.trick.length === 0 && !this.spadesBroken && card.suit === 'spades' &&
          player.hand.some((handCard) => handCard.suit !== 'spades')) {
        throw new Error('Spades cannot be led until spades are broken.');
      }
      const leadSuit = this.trick[0]?.card.suit;
      const followingCards = player.hand.filter((handCard) => handCard.suit === leadSuit);
      if (followingCards.length && card.suit === leadSuit &&
          legalCards.some((legalCard) => legalCard.value > card.value)) {
        throw new Error(`You must beat the highest ${leadSuit} card if possible`);
      }
      if (followingCards.length) throw new Error(`You must follow ${leadSuit}`);
      throw new Error('That card is not a legal play');
    }
    if (card.suit === 'spades') this.spadesBroken = true;
    player.hand.splice(cardIndex, 1);
    this.trick.push({ playerId, seat: player.seat, card });
    if (this.trick.length < 4) {
      this.currentPlayerIndex = (this.currentPlayerIndex + 1) % 4;
      return { complete: false };
    }
    this.trickResolving = true;
    this.trickWinner = this.getTrickWinner(this.trick).playerId;
    return { complete: false, resolving: true };
  }

  resolveTrick() {
    if (!this.trickResolving) return null;
    const winner = this.getTrickWinner(this.trick);
    const winnerIndex = this.players.findIndex((p) => p.playerId === winner.playerId);
    this.players[winnerIndex].tricks += 1;
    const result = {
      complete: true,
      winnerId: winner.playerId,
      cards: this.trick.map((p) => ({ playerId: p.playerId, card: p.card }))
    };
    this.history.push(result);
    this.trick = [];
    this.trickResolving = false;
    this.trickWinner = null;
    this.trickNumber += 1;
    this.currentPlayerIndex = winnerIndex;
    if (this.trickNumber > 13) this.completeRound();
    return result;
  }

  getTrickWinner(trick) {
    const leadSuit = trick[0].card.suit;
    let winner = trick[0];
    for (const play of trick.slice(1)) {
      const winnerIsTrump = winner.card.suit === 'spades';
      const playIsTrump = play.card.suit === 'spades';
      if (playIsTrump && !winnerIsTrump) winner = play;
      else if (playIsTrump === winnerIsTrump) {
        if (play.card.suit === (playIsTrump ? 'spades' : leadSuit) && play.card.value > winner.card.value) winner = play;
      }
    }
    return winner;
  }

  completeRound() {
    const roundResults = scoreRound(this.players);
    this.roundResults = roundResults;
    this.phase = 'round-end';
    const targetReached = this.players.some((player) => player.score >= this.targetScore);
    const safetyCapReached = this.matchLength > 0 && this.round >= this.matchLength;
    if (targetReached || safetyCapReached) {
      this.phase = 'match-end';
    }
  }

  nextRound() {
    if (this.phase !== 'round-end') throw new Error('Round cannot advance yet');
    this.round += 1;
    this.trickNumber = 1;
    this.trick = [];
    this.history = [];
    this.roundStarterIndex = (this.getRoundStarterIndex() + 1) % this.players.length;
    this.deal();
  }

  getPublicState(viewerId, { skipDealAnimation = false } = {}) {
    const roundStarter = this.players[this.getRoundStarterIndex()];
    return {
      round: this.round,
      matchLength: this.matchLength || null,
      targetScore: this.targetScore,
      phase: this.phase,
      spadesBroken: this.spadesBroken,
      dealing: this.dealing && !skipDealAnimation,
      skipDealAnimation: this.dealing && skipDealAnimation,
      dealAnimationMs: this.dealAnimationMs,
      resolveDelayMs: this.resolveDelayMs,
      trickResolveAt: this.trickResolving ? this.trickResolveAt || null : null,
      roundStarterId: roundStarter?.playerId,
      roundStarterSeat: roundStarter?.seat,
      currentBidderId: this.phase === 'bidding' && !this.dealing ? this.currentBidderId() : null,
      currentPlayerId: this.phase === 'playing' && !this.trickResolving
        ? this.players[this.currentPlayerIndex]?.playerId
        : null,
      trickNumber: this.trickNumber,
      trick: this.trick.map((p) => ({ playerId: p.playerId, seat: p.seat, card: p.card })),
      trickResolving: this.trickResolving,
      trickWinner: this.trickResolving ? this.trickWinner : null,
      history: this.history,
      players: this.players.map((p) => ({
        playerId: p.playerId,
        name: p.name,
        seat: p.seat,
        isBot: Boolean(p.isBot),
        bid: p.bid,
        tricks: p.tricks,
        score: p.score,
        cardsRemaining: p.hand.length,
        hand: p.playerId === viewerId && (!this.dealing || skipDealAnimation) ? p.hand : undefined
      }))
    };
  }
}

module.exports = GameEngine;
