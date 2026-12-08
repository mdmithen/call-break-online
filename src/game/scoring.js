function scoreRound(players) {
  return players.map((player) => {
    const bid = player.bid;
    const won = player.tricks;
    let roundScore;
    if (won >= bid) {
      roundScore = bid * 10 + (won - bid);
    } else {
      roundScore = -bid * 10;
    }
    player.score = (player.score || 0) + roundScore;
    return { playerId: player.playerId, bid, won, roundScore, score: player.score };
  });
}

module.exports = { scoreRound };
