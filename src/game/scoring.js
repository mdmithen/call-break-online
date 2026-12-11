function calculateRoundScore(bid, tricks) {
  return tricks === bid || tricks === bid + 1 ? bid : -bid;
}

function scoreRound(players) {
  return players.map((player) => {
    const bid = player.bid;
    const won = player.tricks;
    const roundScore = calculateRoundScore(bid, won);
    player.score = (player.score || 0) + roundScore;
    return { playerId: player.playerId, bid, won, roundScore, score: player.score };
  });
}

module.exports = { calculateRoundScore, scoreRound };
