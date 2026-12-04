'use strict';
// Every game module registered here gets a card on the home page.
const games = ['wordheist', 'punchline', 'fakeout', 'samebrain'].map((id) => require(`./${id}`));
module.exports = Object.fromEntries(games.map((g) => [g.id, g]));
