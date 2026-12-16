const assert = require('assert').strict;
const Blackout = require('../src/Blackout');
const processMocks = require('./mocks');
const { test } = require('./support');

test('Blackout starts only one MPV process and stops it on request', () => {
  processMocks.reset();
  const blackout = new Blackout({ toggleFullscreen() {} });

  blackout._showBlackout(['--fs-screen=2']);
  blackout._showBlackout();

  assert.equal(processMocks.spawned.length, 1);
  assert.ok(processMocks.spawned[0].args.includes('--background-color=#000000'));
  assert.ok(processMocks.spawned[0].args.includes('--fs-screen=2'));

  blackout._hideBlackout();
  assert.equal(processMocks.killed.length, 1);
  assert.equal(blackout.mpvProcess, null);
});

test('Blackout notifies the engine when its player closes', () => {
  processMocks.reset();
  const fullscreenChanges = [];
  const blackout = new Blackout({
    toggleFullscreen(active, screen) {
      fullscreenChanges.push({ active, screen });
    },
    fullscreenNum: 3,
  });

  blackout._showBlackout();
  processMocks.spawned[0].process.emit('close', 0);

  assert.equal(blackout.mpvProcess, null);
  assert.deepEqual(fullscreenChanges, [{ active: false, screen: 3 }]);
});
