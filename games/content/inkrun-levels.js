'use strict';
// Ink Run levels, on a 1000 x 700 page (y runs down). The marble drops from the spout at x;
// blocks are [x, y, width, height] from their top left; stars are [x, y]; the cup is
// [centre x, top y]; ink is the length of line you get. `solve` is one way through, which
// test/smoke.js rolls to prove that every level can be done. Levels are also played mirrored.
module.exports = [
  { spout: 160, blocks: [], stars: [[330, 330], [520, 410], [700, 490]], cup: [840, 610], ink: 620,
    solve: [[157, 290, 628, 415]] },
  { spout: 420, blocks: [[400, 340, 200, 40]], stars: [[330, 300], [260, 420], [400, 530]], cup: [560, 610], ink: 560,
    solve: [[434, 276, 386, 298], [269, 451, 422, 519]] },
  { spout: 120, blocks: [[480, 380, 40, 320]], stars: [[300, 250], [500, 300], [700, 420]], cup: [820, 610], ink: 600,
    solve: [[119, 175, 570, 306]] },
  { spout: 850, blocks: [[300, 240, 260, 36], [560, 470, 250, 36]], stars: [[680, 300], [470, 430], [260, 520]], cup: [150, 610], ink: 660,
    solve: [[853, 307, 355, 438]] },
  { spout: 500, blocks: [[340, 420, 320, 40]], stars: [[640, 270], [780, 400], [820, 520]], cup: [880, 610], ink: 420,
    solve: [[497, 189, 648, 265]] },
  { spout: 200, blocks: [[380, 0, 36, 260], [600, 430, 36, 270]], stars: [[300, 330], [500, 370], [740, 480]], cup: [850, 610], ink: 540,
    solve: [[198, 274, 557, 401]] },
  { spout: 100, blocks: [[250, 330, 180, 36], [570, 330, 180, 36]], stars: [[340, 250], [500, 290], [660, 390]], cup: [500, 610], ink: 520,
    solve: [[98, 209, 406, 253]] },
  { spout: 880, blocks: [[700, 400, 36, 180], [420, 160, 36, 180]], stars: [[780, 230], [560, 330], [330, 430]], cup: [140, 610], ink: 780,
    solve: [[882, 245, 369, 404]] },
];
