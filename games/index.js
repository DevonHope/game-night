'use strict';
// Every game module registered here gets a card in "Play together" on the home page.
const games = ['wordheist', 'punchline', 'fakeout', 'samebrain', 'truths', 'letterrush', 'wordsprint', 'quartets', 'liarsdice', 'dotsboxes',
  'duckoff', 'inkrun', 'wobble', 'eyewitness']
  .map((id) => require(`./${id}`));
module.exports = Object.fromEntries(games.map((g) => [g.id, g]));
