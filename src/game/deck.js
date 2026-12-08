const suits = ['clubs', 'diamonds', 'hearts', 'spades'];
const ranks = [
  ['2', 2], ['3', 3], ['4', 4], ['5', 5], ['6', 6], ['7', 7], ['8', 8],
  ['9', 9], ['10', 10], ['J', 11], ['Q', 12], ['K', 13], ['A', 14]
];

function secureShuffle(cards) {
  for (let i = cards.length - 1; i > 0; i -= 1) {
    const limit = 0x100000000 - (0x100000000 % (i + 1));
    let random;
    do {
      const value = new Uint32Array(1);
      require('crypto').randomFillSync(value);
      random = value[0];
    } while (random >= limit);
    const j = random % (i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

function createDeck() {
  const deck = [];
  for (const suit of suits) {
    for (const [rank, value] of ranks) {
      deck.push({ suit, rank, value, id: `${rank}-${suit}` });
    }
  }
  return secureShuffle(deck);
}

module.exports = { createDeck, secureShuffle, suits, ranks };
