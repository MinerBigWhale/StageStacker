const assert = require('assert').strict;
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const StackManager = require('../src/StackManager');
const StreamPlugin = require('../src/plugins/StreamPlugin');
const { test } = require('./support');

StackManager.registerCueClasses({ StreamPlugin });

async function withTempDirectory(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'stagestacker-test-'));
  try {
    await run(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('StackManager creates a show and adds registered cues with stack context', async () => {
  const root = path.resolve(os.tmpdir(), 'stage-stack-test');
  const stack = await StackManager.createNewStack('Unit Test Show', root);
  const cue = StackManager.addCue(stack, 'StreamPlugin', root);

  assert.equal(stack.showConfig.name, 'Unit Test Show');
  assert.equal(stack.cues.length, 1);
  assert.equal(cue.type, 'StreamPlugin');
  assert.equal(cue.name, 'New StreamPlugin Cue');
  assert.equal(cue.mediaRoot, root);
  assert.throws(() => StackManager.addCue(stack, 'MissingPlugin', root), /Unknown cue type/);
  assert.throws(() => StackManager.resolveMediaPath(root, '../outside.mp4'), /inside the allowed directory/);
});

test('StackManager rejects media paths that escape through a symbolic link', async () => {
  await withTempDirectory(async root => {
    const mediaRoot = path.join(root, 'media');
    const outsideRoot = path.join(root, 'outside');
    fs.mkdirSync(mediaRoot);
    fs.mkdirSync(outsideRoot);
    const linkPath = path.join(mediaRoot, 'linked');
    try {
      fs.symlinkSync(outsideRoot, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return;
      throw error;
    }

    assert.throws(
      () => StackManager.resolveMediaPath(mediaRoot, path.join('linked', 'secret.mp4')),
      /inside the allowed directory/
    );
  });
});

test('StackManager moves cues without changing order for out-of-range destinations', () => {
  const stack = { cues: ['first', 'second', 'third'] };

  StackManager.moveCue(stack, 0, 2);
  assert.deepEqual(stack.cues, ['second', 'third', 'first']);

  StackManager.moveCue(stack, 1, -1);
  StackManager.moveCue(stack, 1, 3);
  assert.deepEqual(stack.cues, ['second', 'third', 'first']);
});

test('StackManager deletes a cue by ID and leaves other cues intact', () => {
  const first = { id: 'first' };
  const second = { id: 'second' };
  const stack = { cues: [first, second] };

  assert.equal(StackManager.deleteCue(stack, 'first'), first);
  assert.deepEqual(stack.cues, [second]);
  assert.equal(StackManager.deleteCue(stack, 'missing'), null);
});

test('StackManager refuses to recursively delete a directory as a stack file', async () => {
  await withTempDirectory(async root => {
    const stackDirectory = path.join(root, 'protected.stack');
    const sentinel = path.join(stackDirectory, 'keep.txt');
    fs.mkdirSync(stackDirectory);
    fs.writeFileSync(sentinel, 'keep');

    await assert.rejects(StackManager.deleteStack(stackDirectory), /regular file/);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep');
  });
});

test('StackManager saves and reloads a stack archive and temporary show', async () => {
  await withTempDirectory(async root => {
    const stack = await StackManager.createNewStack('Archive Test', root);
    const cue = StackManager.addCue(stack, 'StreamPlugin', root);
    cue.url = 'https://example.test/live.m3u8';

    const archivePath = path.join(root, 'archive.stack');
    await StackManager.saveShowToStack(stack, archivePath);
    const archivedConfig = JSON.parse(new AdmZip(archivePath).readAsText('show.json'));
    assert.equal(archivedConfig.filename, 'archive.stack');
    const extractRoot = path.join(root, 'extracted');
    fs.mkdirSync(extractRoot);

    const loaded = await StackManager.loadShowFromStack(archivePath, extractRoot);
    assert.equal(loaded.showConfig.name, 'Archive Test');
    assert.equal(loaded.showConfig.filename, 'archive.stack');
    assert.equal(loaded.cues.length, 1);
    assert.equal(loaded.cues[0].url, 'https://example.test/live.m3u8');
    assert.equal(loaded.cues[0].mediaRoot, extractRoot);

    const tempRoot = path.join(root, 'temp');
    fs.mkdirSync(tempRoot);
    await StackManager.saveShowToTemp(loaded, tempRoot);
    const tempConfig = JSON.parse(fs.readFileSync(path.join(tempRoot, 'show.json'), 'utf8'));
    assert.equal(tempConfig.filename, 'archive.stack');
    const restored = StackManager.loadShowFromTemp(tempRoot);
    assert.equal(restored.showConfig.name, 'Archive Test');
    assert.equal(restored.cues[0].url, 'https://example.test/live.m3u8');

    assert.equal(await StackManager.deleteStack(archivePath), true);
    assert.equal(await StackManager.deleteStack(archivePath), false);
  });
});

test('StackManager rejects archives without a show definition', async () => {
  await withTempDirectory(async root => {
    const invalidArchive = path.join(root, 'invalid.stack');
    const zip = new AdmZip();
    zip.addFile('readme.txt', Buffer.from('not a show archive'));
    zip.writeZip(invalidArchive);

    await assert.rejects(
      StackManager.extractStack(invalidArchive, path.join(root, 'extract')),
      /show\.json missing/
    );
  });
});
