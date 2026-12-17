const assert = require('assert').strict;
const os = require('os');
const path = require('path');
const BasePlugin = require('../src/BasePlugin');
const { test, withFakeClock } = require('./support');

test('BasePlugin applies cue defaults and serializes configured values', () => {
  const cue = new BasePlugin({
    id: 'cue-1',
    type: 'AudioPlugin',
    name: 'Intro',
    triggerType: 'after_previous',
    delay: '1500ms',
    loop: true,
    duration: 12,
  });

  assert.equal(cue.id, 'cue-1');
  assert.equal(cue.type, 'AudioPlugin');
  assert.equal(cue.name, 'Intro');
  assert.equal(cue.delay, 1500);
  assert.equal(cue.loop, true);
  assert.equal(cue.duration, 12);
  assert.deepEqual(cue.serialize(), {
    id: 'cue-1',
    type: 'AudioPlugin',
    name: 'Intro',
    triggerType: 'after_previous',
    delay: 1500,
    loop: true,
    stopVideo: undefined,
    stopAudio: undefined,
    duration: 12,
    feeds: { audio: true, video: true },
  });
});

test('BasePlugin rejects cue IDs that cannot be used safely by routes and IPC resources', () => {
  for (const id of ['../outside', 'cue/1', 'line\nbreak', 123]) {
    assert.throws(() => new BasePlugin({ id }), /Cue ID must contain only/);
  }
});

test('BasePlugin resolves relative assets from stack context and preserves absolute paths', () => {
  const mediaRoot = path.join(os.tmpdir(), 'shows', 'media');
  const absoluteAsset = path.join(mediaRoot, 'clip.mp4');
  const cue = new BasePlugin();
  cue.setStackContext({ mediaRoot, showRoot: path.dirname(mediaRoot) });

  assert.equal(cue.resolveMediaAsset('intro.mp4'), path.resolve(mediaRoot, 'intro.mp4'));
  assert.equal(cue.resolveMediaAsset(absoluteAsset), absoluteAsset);
  assert.equal(cue.resolveMediaAsset(''), '');
  assert.throws(() => cue.resolveMediaAsset('../outside.mp4'), /inside the allowed directory/);
  assert.throws(
    () => cue.resolveMediaAsset(path.join(os.tmpdir(), 'outside.mp4')),
    /inside the allowed directory/
  );
});

test('BasePlugin exposes editable general fields and config accessors', () => {
  const cue = new BasePlugin({ name: 'Before' });
  const generalTab = cue.getUiConfig().tabs[0];

  assert.equal(generalTab.label, 'General');
  assert.deepEqual(generalTab.fields.map(field => field.key), [
    'name', 'stopVideo', 'stopAudio', 'triggerType', 'duration', 'delay',
  ]);
  cue.setConfigFields('name', 'After');
  assert.equal(cue.getConfigFields('name'), 'After');
});

test('BasePlugin only modifies declared writable configuration fields', () => {
  const cue = new BasePlugin({ name: 'Before' });
  const originalEngine = cue.engine;

  for (const key of ['engine', 'constructor', '__proto__', 'setConfigFields']) {
    assert.throws(() => cue.setConfigFields(key, 'overwritten'), /Invalid or read-only/);
  }
  assert.throws(() => cue.setConfigFields('duration', 5), /Invalid or read-only/);

  assert.equal(cue.name, 'Before');
  assert.equal(cue.engine, originalEngine);
  assert.equal(cue.duration, undefined);
  assert.equal(cue.constructor, BasePlugin);
});

test('BasePlugin registers with an engine and starts after stop signals', async () => {
  const events = [];
  class ProbePlugin extends BasePlugin {
    async start() {
      events.push('start');
      return 'started';
    }
  }

  const cue = new ProbePlugin({ stopAudio: true, stopVideo: true });
  cue.setEngine({
    registerCue(registeredCue) {
      events.push(registeredCue === cue ? 'register' : 'wrong cue');
    },
    stopAllAudio() {
      events.push('stop audio');
    },
    stopAllVideo() {
      events.push('stop video');
    },
    notifyCueStarted(startedCue) {
      events.push(startedCue === cue ? 'started' : 'wrong cue');
    },
  });

  assert.equal(await cue._executeStart(), 'started');
  assert.deepEqual(events, ['register', 'stop audio', 'stop video', 'started', 'start']);
  assert.ok(cue.startedAt);
});

test('BasePlugin schedules linked cues using the configured millisecond delay', async () => {
  await withFakeClock(async ({ scheduled, setNow }) => {
    const cue = new BasePlugin({ triggerType: 'with_previous', delay: 750 });
    setNow(4000);

    await cue.previousStarted();

    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].delay, 750);
    assert.equal(cue.triggeredAt, 4000);
  });
});

test('BasePlugin resumes a paused delayed cue with only the remaining delay', async () => {
  await withFakeClock(async ({ scheduled, cleared, setNow }) => {
    const cue = new BasePlugin({ delay: 5000 });
    cue.timeoutid = { pending: true };
    cue.triggeredAt = 1000;

    setNow(3000);
    await cue.triggerPause();
    assert.equal(cue.pausedAt, 3000);
    assert.deepEqual(cleared, [{ pending: true }]);

    setNow(5000);
    await cue.triggerResume();

    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].delay, 3000);
    assert.equal(cue.triggeredAt, 3000);
    assert.equal(cue.pausedAt, null);
  });
});

test('BasePlugin resets stop state even when the plugin stop operation fails', async () => {
  class FailingStopPlugin extends BasePlugin {
    async stop() {
      throw new Error('Player failed to stop');
    }
  }

  const cue = new FailingStopPlugin();
  cue.startedAt = Date.now();

  await assert.rejects(cue.triggerStop(), /Player failed to stop/);
  assert.equal(cue.startedAt, null);
  assert.ok(cue.stopAt);
});
