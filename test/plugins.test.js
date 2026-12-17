const assert = require('assert').strict;
const ffmpeg = require('fluent-ffmpeg');
const os = require('os');
const path = require('path');
const AudioPlugin = require('../src/plugins/AudioPlugin');
const BlankPlugin = require('../src/plugins/BlankPlugin');
const ImagePlugin = require('../src/plugins/ImagePlugin');
const StopPlugin = require('../src/plugins/StopPlugin');
const StreamPlugin = require('../src/plugins/StreamPlugin');
const VideoPlugin = require('../src/plugins/VideoPlugin');
const { test } = require('./support');
const processMocks = require('./mocks');

const mediaRoot = path.resolve(os.tmpdir(), 'media');

test('cue plugins serialize their own media fields and expose UI configuration', () => {
  const audio = new AudioPlugin({ id: 'audio', file: 'music.mp3', loop: true });
  const video = new VideoPlugin({ id: 'video', file: 'clip.mp4', muted: true });
  const image = new ImagePlugin({ id: 'image', file: 'poster.png' });
  const stream = new StreamPlugin({ id: 'stream', url: 'https://example.test/live.m3u8' });
  const stop = new StopPlugin({ id: 'stop' });

  assert.equal(audio.serialize().type, 'AudioPlugin');
  assert.equal(audio.serialize().file, 'music.mp3');
  assert.ok(audio.getUiConfig().tabs.some(tab => tab.label === 'Audio Content'));

  assert.equal(video.serialize().type, 'VideoPlugin');
  assert.equal(video.serialize().muted, true);
  assert.ok(video.getUiConfig().tabs.some(tab => tab.label === 'Media Info'));

  assert.equal(image.serialize().type, 'ImagePlugin');
  assert.equal(image.serialize().file, 'poster.png');
  assert.ok(image.getUiConfig().tabs.some(tab => tab.label === 'Content'));

  assert.equal(stream.serialize().type, 'StreamPlugin');
  assert.equal(stream.serialize().url, 'https://example.test/live.m3u8');
  assert.ok(stream.getUiConfig().tabs.some(tab => tab.label === 'Stream'));

  assert.equal(stop.serialize().type, 'StopPlugin');
});

test('StreamPlugin validates URLs when loaded from show configuration', () => {
  assert.throws(
    () => new StreamPlugin({ url: 'javascript:alert(1)' }),
    /Unsupported stream URL protocol/
  );
});

test('Stop and blank cues complete immediately when started', async () => {
  for (const Plugin of [StopPlugin, BlankPlugin]) {
    let completed = 0;
    const cue = new Plugin();
    cue.engine = {
      notifyCueComplete() {
        completed += 1;
      },
    };

    await cue.start();
    assert.equal(completed, 1);
  }
});

test('MPV-backed plugins launch with media-specific arguments and stop safely', async () => {
  processMocks.reset();

  const audio = new AudioPlugin({ id: 'audio', file: 'music.mp3', loop: true });
  audio.mediaRoot = mediaRoot;
  await audio.start();
  const audioLaunch = processMocks.spawned[processMocks.spawned.length - 1];
  assert.equal(audioLaunch.command, 'mpv');
  assert.ok(audioLaunch.args.includes(path.join(mediaRoot, 'music.mp3')));
  assert.ok(audioLaunch.args.includes('--'));
  assert.equal(audioLaunch.args[audioLaunch.args.length - 1], path.join(mediaRoot, 'music.mp3'));
  assert.ok(audioLaunch.args.includes('--no-video'));
  assert.ok(audioLaunch.args.includes('--loop=inf'));

  const video = new VideoPlugin({ id: 'video', file: 'clip.mp4', muted: true, subtitles: true });
  video.mediaRoot = mediaRoot;
  video.engine = {
    isFullscreen: true,
    fullscreenNum: 2,
    notifyCueComplete() {},
  };
  await video.start();
  const videoLaunch = processMocks.spawned[processMocks.spawned.length - 1];
  assert.ok(videoLaunch.args.includes('--no-audio'));
  assert.ok(videoLaunch.args.includes('--sid=auto'));
  assert.ok(videoLaunch.args.includes('--fs-screen=2'));
  assert.ok(videoLaunch.args.includes('--'));
  assert.equal(videoLaunch.args[videoLaunch.args.length - 1], path.join(mediaRoot, 'clip.mp4'));

  const image = new ImagePlugin({ id: 'image', file: 'poster.png' });
  image.mediaRoot = mediaRoot;
  await image.start();
  const imageLaunch = processMocks.spawned[processMocks.spawned.length - 1];
  assert.ok(imageLaunch.args.includes('--no-audio'));
  assert.ok(imageLaunch.args.includes('--image-display-duration=inf'));
  assert.ok(imageLaunch.args.includes('--'));
  assert.equal(imageLaunch.args[imageLaunch.args.length - 1], path.join(mediaRoot, 'poster.png'));

  const stream = new StreamPlugin({ id: 'stream', url: 'https://youtube.com/watch?v=abc123' });
  await stream.start();
  const streamLaunch = processMocks.spawned[processMocks.spawned.length - 1];
  assert.ok(streamLaunch.args.includes('--ytdl=yes'));
  assert.ok(streamLaunch.args.includes('--'));
  assert.equal(streamLaunch.args[streamLaunch.args.length - 1], 'https://youtube.com/watch?v=abc123');

  await Promise.all([audio.stop(), video.stop(), image.stop(), stream.stop()]);
  assert.equal(processMocks.killed.length, 4);
  assert.ok(processMocks.killed.every(item => item.signal === 'SIGTERM'));

  for (const launch of processMocks.spawned) launch.process.emit('close', 0);
  await Promise.all([audio.stop(), video.stop()]);
});

test('audio and video stop methods are safe before playback starts', async () => {
  await assert.doesNotReject(() => new AudioPlugin().stop());
  await assert.doesNotReject(() => new VideoPlugin().stop());
});

test('audio and video metadata use ffprobe results and resolve media paths', async () => {
  const originalProbe = ffmpeg.ffprobe;
  const probes = [];
  ffmpeg.ffprobe = (filename, callback) => {
    probes.push(filename);
    callback(null, {
      format: { duration: '61.5', bit_rate: '128000', tags: { title: 'Test' } },
      streams: [
        {
          codec_type: 'video',
          codec_long_name: 'H.264',
          width: 1280,
          height: 720,
          display_aspect_ratio: '16:9',
          r_frame_rate: '30/1',
        },
        {
          codec_type: 'audio',
          codec_long_name: 'AAC',
          sample_rate: '48000',
          channels: 2,
          channel_layout: 'stereo',
          bit_rate: '128000',
        },
      ],
    });
  };

  try {
    const audio = new AudioPlugin({ file: 'music.mp3' });
    audio.mediaRoot = mediaRoot;
    await audio.getMetadata();
    assert.equal(audio.duration, 61.5);
    assert.match(audio.metadata, /Title: Test/);
    assert.match(audio.metadata, /Bit Rate: 128 kbps/);

    const video = new VideoPlugin({ file: 'clip.mp4' });
    video.mediaRoot = mediaRoot;
    await video.getMetadata();
    assert.equal(video.duration, 61.5);
    assert.match(video.metadata, /Dimensions: 1280x720/);
    assert.match(video.metadata, /Frame Rate: 30\.00/);
    assert.match(video.metadata, /Bit Rate: 128 kbps/);
    assert.deepEqual(probes, [
      path.join(mediaRoot, 'music.mp3'),
      path.join(mediaRoot, 'clip.mp4'),
    ]);

    ffmpeg.ffprobe = (filename, callback) => callback(null, {
      format: { bit_rate: 'N/A' },
      streams: [
        { codec_type: 'audio', bit_rate: 'N/A' },
        { codec_type: 'video', r_frame_rate: '30/1' },
      ],
    });
    const audioWithInvalidBitRate = new AudioPlugin({ file: 'unknown-rate.mp3' });
    audioWithInvalidBitRate.mediaRoot = mediaRoot;
    await audioWithInvalidBitRate.getMetadata();
    assert.match(audioWithInvalidBitRate.metadata, /Bit Rate: unknown/);

    const videoWithInvalidBitRate = new VideoPlugin({ file: 'unknown-rate.mp4' });
    videoWithInvalidBitRate.mediaRoot = mediaRoot;
    await videoWithInvalidBitRate.getMetadata();
    assert.match(videoWithInvalidBitRate.metadata, /Bit Rate: unknown/);

    ffmpeg.ffprobe = (filename, callback) => callback(null, {
      format: {},
      streams: [{
        codec_type: 'video',
        r_frame_rate: 'globalThis.__stageStackerMetadataInjection = true',
      }],
    });
    globalThis.__stageStackerMetadataInjection = false;
    const unsafeMetadataVideo = new VideoPlugin({ file: 'unsafe.mp4' });
    unsafeMetadataVideo.mediaRoot = mediaRoot;
    await unsafeMetadataVideo.getMetadata();
    assert.equal(globalThis.__stageStackerMetadataInjection, false);
    assert.match(unsafeMetadataVideo.metadata, /Frame Rate: unknown/);
    delete globalThis.__stageStackerMetadataInjection;
  } finally {
    ffmpeg.ffprobe = originalProbe;
  }
});

test('player spawn errors complete the cue once and clear the process reference', async () => {
  processMocks.reset();
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    for (const Plugin of [AudioPlugin, VideoPlugin, ImagePlugin, StreamPlugin]) {
      const config = Plugin === StreamPlugin
        ? { url: 'https://example.test/live.m3u8' }
        : { file: 'media.file' };
      const cue = new Plugin(config);
      cue.mediaRoot = mediaRoot;
      cue.engine = { completeCount: 0, notifyCueComplete() { this.completeCount += 1; } };
      if (Plugin === VideoPlugin) cue.engine.isFullscreen = false;

      await cue.start();
      const player = cue.mpvProcess;
      player.emit('error', new Error('MPV unavailable'));
      player.emit('close', -2);

      assert.equal(cue.mpvProcess, null);
      assert.equal(cue.engine.completeCount, 1);
    }
  } finally {
    console.error = originalConsoleError;
  }
});
