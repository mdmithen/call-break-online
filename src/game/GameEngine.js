const { createDeck } = require('./deck');
const { scoreRound } = require('./scoring');

class GameEngine {
  constructor(matchLength = 5) {
    this.matchLength = matchLength;
    this.round = 0;
    this.phase = 'waiting';
  }

  start(players) {
    this.round = 1;
    this.phase = 'bidding';
    this.currentBiddingIndex = 0;
    this.currentPlayerIndex = 0;
    this.trick = [];
    this.trickNumber = 1;
    this.history = [];
    this.players = players.map((p) => ({
      ...p, hand: [], bid: null, tricks: 0, score: p.score || 0
    }));
    this.deal();
  }

  deal() {
    const deck = createDeck();
    this.players.forEach((p) => { p.hand = []; p.bid = null; p.tricks = 0; });
    deck.forEach((card, index) => this.players[index % 4].hand.push(card));
    for (const player of this.players) {
      player.hand.sort((a, b) => {
        const suitOrder = { clubs: 0, diamonds: 1, hearts: 2, spades: 3 };
        return suitOrder[a.suit] - suitOrder[b.suit] || a.value - b.value;
      });
    }
    this.phase = 'bidding';
    this.currentBiddingIndex = 0;
  }

  currentBidderId() {
    return this.players[this.currentBiddingIndex]?.playerId;
  }

  submitBid(playerId, bid) {
    if (this.phase !== 'bidding') throw new Error('Bidding is not active');
    if (this.players[this.currentBiddingIndex].playerId !== playerId) throw new Error('It is not your turn to bid');
    if (!Number.isInteger(bid) || bid < 1 || bid > 13) throw new Error('Bid must be between 1 and 13');
    this.players[this.currentBiddingIndex].bid = bid;
    this.currentBiddingIndex += 1;
    if (this.currentBiddingIndex >= this.players.length) {
      this.phase = 'playing';
      this.currentPlayerIndex = 0;
      this.trick = [];
      this.trickNumber = 1;
    }
  }

  getPlayer(playerId) {
    return this.players.find((p) => p.playerId === playerId);
  }

  playCard(playerId, cardId) {
    if (this.phase !== 'playing') throw new Error('The game is not in the playing phase');
    const playerIndex = this.players.findIndex((p) => p.playerId === playerId);
    if (playerIndex !== this.currentPlayerIndex) throw new Error('It is not your turn');
    const player = this.players[playerIndex];
    const cardIndex = player.hand.findIndex((card) => card.id === cardId);
    if (cardIndex === -1) throw new Error('Card is not in your hand');
    const card = player.hand[cardIndex];
    if (this.trick.length === 0) {
      // Leading card has no follow-suit restriction.
    } else {
      const leadSuit = this.trick[0].card.suit;
      const hasLeadSuit = player.hand.some((c) => c.suit === leadSuit);
      if (hasLeadSuit && card.suit !== leadSuit) throw new Error(`You must follow ${leadSuit}`);
    }
    player.hand.splice(cardIndex, 1);
    this.trick.push({ playerId, card });
    if (this.trick.length < 4) {
      this.currentPlayerIndex = (this.currentPlayerIndex + 1) % 4;
      return { complete: false };
    }
    return this.completeTrick();
  }

  completeTrick() {
    const leadSuit = this.trick[0].card.suit;
    let winner = this.trick[0];
    for (const play of this.trick.slice(1)) {
      const winnerIsTrump = winner.card.suit === 'spades';
      const playIsTrump = play.card.suit === 'spades';
      if (playIsTrump && !winnerIsTrump) winner = play;
      else if (playIsTrump === winnerIsTrump) {
        if (play.card.suit === (playIsTrump ? 'spades' : leadSuit) && play.card.value > winner.card.value) winner = play;
      }
    }
    const winnerIndex = this.players.findIndex((p) => p.playerId === winner.playerId);
    this.players[winnerIndex].tricks += 1;
    const result = {
      complete: true,
      winnerId: winner.playerId,
      cards: this.trick.map((p) => ({ playerId: p.playerId, card: p.card }))
    };
    this.history.push(result);
    this.trick = [];
    this.trickNumber += 1;
    this.currentPlayerIndex = winnerIndex;
    if (this.trickNumber > 13) this.completeRound();
    return result;
  }

  completeRound() {
    const roundResults = scoreRound(this.players);
    this.roundResults = roundResults;
    this.phase = 'round-end';
    if (this.round >= this.matchLength) {
      this.phase = 'match-end';
    }
  }

  nextRound() {
    if (this.phase !== 'round-end') throw new Error('Round cannot advance yet');
    this.round += 1;
    this.trickNumber = 1;
    this.trick = [];
    this.history = [];
    this.currentPlayerIndex = (this.round - 1) % 4;
    this.currentBiddingIndex = this.currentPlayerIndex;
    this.deal();
  }

  getPublicState(viewerId) {
    return {
      round: this.round,
      matchLength: this.matchLength,
      phase: this.phase,
      currentBidderId: this.phase === 'bidding' ? this.currentBidderId() : null,
      currentPlayerId: this.phase === 'playing' ? this.players[this.currentPlayerIndex]?.playerId : null,
      trickNumber: this.trickNumber,
      trick: this.trick.map((p) => ({ playerId: p.playerId, card: p.card })),
      history: this.history,
      players: this.players.map((p) => ({
        playerId: p.playerId,
        name: p.name,
        seat: p.seat,
        bid: p.bid,
        tricks: p.tricks,
        score: p.score,
        cardsRemaining: p.hand.length,
        hand: p.playerId === viewerId ? p.hand : undefined
      }))
    };
  }
}

module.exports = GameEngine;
