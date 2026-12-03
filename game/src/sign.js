// Letters for the gantry board and the pit boards. A hand-set 5x7 pixel
// alphabet, drawn as quads so it needs no font files and no network.
//
// The board is built in its own space: x runs left to right, y runs bottom to
// top, and the face points towards +z, so a board facing you reads the right
// way round.

import { MeshBuilder } from './mesh.js';

const GLYPHS = {
  A: '.###./#...#/#...#/#####/#...#/#...#/#...#',
  B: '####./#...#/####./#...#/#...#/#...#/####.',
  C: '.###./#...#/#..../#..../#..../#...#/.###.',
  D: '####./#...#/#...#/#...#/#...#/#...#/####.',
  E: '#####/#..../#..../####./#..../#..../#####',
  F: '#####/#..../#..../####./#..../#..../#....',
  G: '.###./#...#/#..../#.###/#...#/#...#/.###.',
  H: '#...#/#...#/#...#/#####/#...#/#...#/#...#',
  I: '#####/..#../..#../..#../..#../..#../#####',
  J: '..###/...#./...#./...#./...#./#..#./.##..',
  K: '#...#/#..#./#.#../##.../#.#../#..#./#...#',
  L: '#..../#..../#..../#..../#..../#..../#####',
  M: '#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#',
  N: '#...#/##..#/##..#/#.#.#/#..##/#..##/#...#',
  O: '.###./#...#/#...#/#...#/#...#/#...#/.###.',
  P: '####./#...#/#...#/####./#..../#..../#....',
  Q: '.###./#...#/#...#/#...#/#.#.#/#..#./.##.#',
  R: '####./#...#/#...#/####./#.#../#..#./#...#',
  S: '.####/#..../#..../.###./....#/....#/####.',
  T: '#####/..#../..#../..#../..#../..#../..#..',
  U: '#...#/#...#/#...#/#...#/#...#/#...#/.###.',
  V: '#...#/#...#/#...#/#...#/#...#/.#.#./..#..',
  W: '#...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#',
  X: '#...#/#...#/.#.#./..#../.#.#./#...#/#...#',
  Y: '#...#/#...#/.#.#./..#../..#../..#../..#..',
  Z: '#####/....#/...#./..#../.#.../#..../#####',
  0: '.###./#...#/#..##/#.#.#/##..#/#...#/.###.',
  1: '..#../.##../..#../..#../..#../..#../.###.',
  2: '.###./#...#/....#/...#./..#../.#.../#####',
  3: '#####/...#./..#../...#./....#/#...#/.###.',
  4: '...#./..##./.#.#./#..#./#####/...#./...#.',
  5: '#####/#..../####./....#/....#/#...#/.###.',
  6: '..##./.#.../#..../####./#...#/#...#/.###.',
  7: '#####/....#/...#./..#../..#../..#../..#..',
  8: '.###./#...#/#...#/.###./#...#/#...#/.###.',
  9: '.###./#...#/#...#/.####/....#/...#./.##..',
  ' ': '...../...../...../...../...../...../.....',
  '-': '...../...../...../#####/...../...../.....',
  '.': '...../...../...../...../...../.##../.##..',
  '/': '....#/....#/...#./..#../.#.../#..../#....',
};

const CELL = 5;
const ROWS = 7;

// Build the text as quads in the xy plane, facing +z, centred on the origin.
export function buildSign(text, height, colour, background) {
  const builder = new MeshBuilder();
  const upper = String(text).toUpperCase();
  const cell = height / ROWS;
  const width = upper.length * CELL * cell;
  let x = -width / 2;

  if (background) {
    const board = new MeshBuilder();
    // The board is a slab, so it has thickness and does not look like paper.
    board.box([-width / 2 - cell, -cell, -0.06], [width / 2 + cell, height + cell, 0.06], background);
    builder.append(board);
  }

  for (const character of upper) {
    const glyph = GLYPHS[character] || GLYPHS[' '];
    const rows = glyph.split('/');
    for (let row = 0; row < ROWS; row += 1) {
      const line = rows[row];
      for (let column = 0; column < CELL; column += 1) {
        if (line[column] !== '#') continue;
        const x0 = x + column * cell;
        const y0 = height - (row + 1) * cell;
        builder.quad(
          [x0, y0, 0.075],
          [x0 + cell, y0, 0.075],
          [x0 + cell, y0 + cell, 0.075],
          [x0, y0 + cell, 0.075],
          colour,
        );
      }
    }
    x += CELL * cell;
  }
  return builder;
}

// A board with more than one line of text on it: the panel is as wide as
// the longest line, and the lines are stacked from the bottom up.
export function buildSignPanel(lines, height, colour, background, gap = 0.4) {
  const builder = new MeshBuilder();
  const rows = (Array.isArray(lines) ? lines : [lines]).map((line) => String(line).toUpperCase());
  const cell = height / ROWS;
  const widths = rows.map((line) => line.length * CELL * cell);
  const panelWidth = Math.max(...widths);
  const totalHeight = rows.length * height + (rows.length - 1) * height * gap;

  if (background) {
    const board = new MeshBuilder();
    board.box([-panelWidth / 2 - cell, -cell, -0.07], [panelWidth / 2 + cell, totalHeight + cell, 0.07], background);
    builder.append(board);
  }

  rows.forEach((line, index) => {
    const label = buildSign(line, height, colour, null);
    const bottom = totalHeight - (index + 1) * height - index * height * gap;
    builder.append(label, [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, bottom, 0.075, 1,
    ]);
  });
  return builder;
}

// A pit board with a driver's name and number, standing on the infield.
export function buildPitBoard(name, number, height, colour) {
  const builder = new MeshBuilder();
  const board = new MeshBuilder();
  board.box([-3.4, 0, -0.12], [3.4, height, 0.12], [0.1, 0.11, 0.13, 1]);
  builder.append(board);
  const label = buildSign(`${number} ${name}`, height * 0.6, colour, null);
  const shift = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, height * 0.2, 0.14, 1,
  ];
  builder.append(label, shift);
  return builder;
}
