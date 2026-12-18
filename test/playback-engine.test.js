const assert = require('assert').strict;
const PlaybackEngine = require('../src/PlaybackEngine');
const { test } = require('./support');

function createCue(id, calls = []) {
  return {
    id,
    name: id,
    type: `${id}Type`,
    peakValue: 0.5,
    volume: 0.75,
    engine: null,
    attachWebSocketServer(server) {
      this.wsServer = server;
    },
    async forceStart() {
      calls.push(`${id}:forceStart`);
    },
    async previousStarted() {
      calls.push(`${id}:previousStarted`);
    },
    async previousCompleted() {
      calls.push(`${id}:previousCompleted`);
    },
    async triggerStop() {
      calls.push(`${id}:stop`);
    },
    async triggerPause() {
      calls.push(`${id}:pause`);
    },
    async triggerResume() {
      calls.push(`${id}:resume`);
    },
    async stopAudioOnly() {
      calls.push(`${id}:stopAudio`);
    },
    async stopVideoOnly() {
      calls.push(`${id}:stopVideo`);
    },
    setFullscreen(active) {
      calls.push(`${id}:fullscreen:${active}`);
    },
    getUiIcon() {
      return `${id}-icon`;
    },
  };
}

function createEngine() {
  const events = [];
  const sent = [];
  const wss = {
    broadcast(message) {
      events.push(message);
    },
    clients: [
      { readyState: 1, send(message) { sent.push(message); } },
      { readyState: 0, send() { throw new Error('Should not send to a closed client'); } },
    ],
  };
  return { engine: new PlaybackEngine(wss), events, sent };
}

test('PlaybackEngine registers cues and tracks start and completion sequencing', async () => {
  const calls = [];
  const { engine, events } = createEngine();
  const first = createCue('first', calls);
  const next = createCue('next', calls);
  engine.setContext({ cues: [first, next] });

  engine.registerCue(first);
  engine.notifyCueStarted(first);
  await Promise.resolve();

  assert.equal(first.engine, engine);
  assert.equal(first.wsServer, engine.wss);
  assert.equal(engine.LastCue, first);
  assert.equal(engine.activeCues.get('first'), first);
  assert.equal(engine.loadedCues.get('next'), next);
  assert.ok(calls.includes('next:previousStarted'));
  assert.equal(events[0].type, 'cue:started');

  engine.notifyCueComplete(first);
  await Promise.resolve();
  assert.equal(engine.activeCues.has('first'), false);
  assert.ok(calls.includes('next:previousCompleted'));
  assert.equal(events.find(event => event.type === 'cue:complete').id, 'first');
  assert.deepEqual(events.filter(event => event.type === 'engine:active_cues').map(event => event.cues), [
    [{ id: 'first', type: 'firstType', displayName: 'first', icon: 'first-icon' }],
    [],
  ]);
});

test('PlaybackEngine stops, pauses, and resumes the appropriate cues', async () => {
  const calls = [];
  const { engine, events } = createEngine();
  const active = createCue('active', calls);
  const loaded = createCue('loaded', calls);
  engine.activeCues.set(active.id, active);
  engine.loadedCues.set(loaded.id, loaded);

  await engine.pauseAll();
  await engine.resumeAll();
  await engine.stopAll();

  assert.ok(calls.includes('active:pause'));
  assert.ok(calls.includes('loaded:pause'));
  assert.ok(calls.includes('active:resume'));
  assert.ok(calls.includes('active:stop'));
  assert.ok(calls.includes('loaded:stop'));
  assert.equal(engine.activeCues.size, 0);
  assert.equal(engine.loadedCues.size, 0);
  assert.ok(events.some(event => event.type === 'engine:all_paused'));
  assert.ok(events.some(event => event.type === 'engine:all_resumed'));
  assert.ok(events.some(event => event.type === 'engine:all_stopped'));
  assert.deepEqual(events.filter(event => event.type === 'engine:active_cues').map(event => event.cues), [
    [],
  ]);
});

test('PlaybackEngine stops audio or video feeds independently', async () => {
  const calls = [];
  const { engine } = createEngine();
  const cue = createCue('active', calls);
  engine.activeCues.set(cue.id, cue);

  await engine.stopAllAudio();
  await engine.stopAllVideo();

  assert.ok(calls.includes('active:stopAudio'));
  assert.ok(calls.includes('active:stopVideo'));
});

test('PlaybackEngine forceNext stops current cues and starts the next cue', async () => {
  const calls = [];
  const { engine } = createEngine();
  const current = createCue('current', calls);
  const next = createCue('next', calls);
  engine.setContext({ cues: [current, next] });
  engine.LastCue = current;
  engine.activeCues.set(current.id, current);

  await engine.forceNext();

  assert.ok(calls.includes('current:stop'));
  assert.ok(calls.includes('next:forceStart'));
});

test('PlaybackEngine continues stopping cues and starts the next cue after a stop failure', async () => {
  const calls = [];
  const { engine } = createEngine();
  const current = createCue('current', calls);
  const other = createCue('other', calls);
  const next = createCue('next', calls);
  current.triggerStop = async () => {
    calls.push('current:stop');
    throw new Error('Player failed to stop');
  };
  engine.setContext({ cues: [current, next] });
  engine.LastCue = current;
  engine.activeCues.set(current.id, current);
  engine.activeCues.set(other.id, other);

  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const result = await engine.forceNext();

    assert.equal(result.success, true);
    assert.equal(result.nextCueId, next.id);
    assert.deepEqual(result.errors, [{ cueId: current.id, message: 'Player failed to stop' }]);
    assert.ok(calls.includes('current:stop'));
    assert.ok(calls.includes('other:stop'));
    assert.ok(calls.includes('next:forceStart'));
    assert.equal(engine.activeCues.size, 0);
  } finally {
    console.error = originalConsoleError;
  }
});

test('PlaybackEngine toggles fullscreen and broadcasts only to open clients', () => {
  const calls = [];
  const { engine, events, sent } = createEngine();
  const cue = createCue('active', calls);
  engine.activeCues.set(cue.id, cue);
  engine.blackout._showBlackout = args => calls.push(`show:${args[0]}`);
  engine.blackout._hideBlackout = () => calls.push('hide');

  engine.toggleFullscreen(true, 2);
  engine.toggleFullscreen(false, 2);
  engine.broadcast({ type: 'test:event' });

  assert.deepEqual(calls, ['show:--fs-screen=2', 'active:fullscreen:true', 'hide', 'active:fullscreen:false']);
  assert.equal(events[0].screenNum, 2);
  assert.equal(events[1].active, false);
  assert.equal(sent.length, 1);
  assert.equal(JSON.parse(sent[0]).type, 'test:event');
});

test('PlaybackEngine broadcasts peak levels as a structured event and manages its interval', () => {
  const { engine, events } = createEngine();
  const cue = createCue('audio');
  engine.activeCues.set(cue.id, cue);
  const providedLevels = [{ cue: 'other', peaks: 0.25 }];

  engine.broadcastPeakLevels(providedLevels);

  assert.equal(events[0].event, 'audio_peak');
  assert.equal(events[0].payload.length, 2);
  assert.deepEqual(providedLevels, [{ cue: 'other', peaks: 0.25 }]);

  const originalSetInterval = global.setInterval;
  const originalClearInterval = global.clearInterval;
  let intervalCallback;
  let intervalDelay;
  let clearedInterval;
  try {
    global.setInterval = (callback, delay) => {
      intervalCallback = callback;
      intervalDelay = delay;
      return 'peak-interval';
    };
    global.clearInterval = interval => {
      clearedInterval = interval;
    };

    engine.startPeakBroadcast();
    assert.equal(intervalDelay, 250);
    intervalCallback();
    assert.equal(events[1].event, 'audio_peak');
    engine.stopPeakBroadcast();
    assert.equal(clearedInterval, 'peak-interval');
    assert.equal(engine.peakInterval, null);
  } finally {
    global.setInterval = originalSetInterval;
    global.clearInterval = originalClearInterval;
  }
});
