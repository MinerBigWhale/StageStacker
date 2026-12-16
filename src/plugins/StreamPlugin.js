const { spawn } = require('child_process');
const kill = require('tree-kill');
const net = require('net');
const { randomUUID } = require('crypto');
const BasePlugin = require('../BasePlugin');

const supportedProtocols = new Set([
  'http:',
  'https:',
  'rtmp:',
  'rtp:',
  'rtsp:',
  'srt:',
  'udp:',
]);

class StreamPlugin extends BasePlugin {
  constructor(config = {}) {
    super(config);
    this.type = config.type || this.constructor.name;
    this._url = config.url;
    this.muted = Boolean(config.muted);
    this.mpvProcess = null;
    this.ipcPath = null;
  }

  get url() {
    return this._url;
  }

  set url(url) {
    const normalizedUrl = typeof url === 'string' ? url.trim() : url;
    if (normalizedUrl) this.validateUrl(normalizedUrl);
    this._url = normalizedUrl;
  }

  validateUrl(url = this._url) {
    if (typeof url !== 'string' || !url.trim()) {
      throw new Error('A stream URL is required.');
    }

    const normalizedUrl = url.trim();
    let parsedUrl;
    try {
      parsedUrl = new URL(normalizedUrl);
    } catch {
      throw new Error('Enter a valid stream URL.');
    }

    if (!supportedProtocols.has(parsedUrl.protocol)) {
      throw new Error(`Unsupported stream URL protocol: ${parsedUrl.protocol}`);
    }

    return normalizedUrl;
  }

  getMpvOptions() {
    return ['--ytdl=yes', '--hwdec=auto-safe'];
  }

  async start() {
    if (this.mpvProcess || !this._url) return;

    const url = this.validateUrl();
    const randomId = randomUUID().split('-')[3];
    this.ipcPath = process.platform === 'win32'
      ? `\\\\.\\pipe\\mpv-${this.id}-${randomId}`
      : `/tmp/mpv-${this.id}-${randomId}.sock`;

    const extraArgs = [];
    if (this.loop) extraArgs.push('--loop=inf');
    if (this.muted) extraArgs.push('--no-audio');
    if (this.engine?.isFullscreen) {
      extraArgs.push('--fullscreen', `--fs-screen=${this.engine.fullscreenNum}`);
    }

    const player = spawn('mpv', [
      '--quiet',
      '--force-window=yes',
      '--ontop',
      `--input-ipc-server=${this.ipcPath}`,
      ...this.getMpvOptions(),
      ...extraArgs,
      url,
    ], { windowsHide: true });

    this.mpvProcess = player;
    let completed = false;
    const finish = () => {
      if (completed) return;
      completed = true;
      if (this.mpvProcess === player) this.mpvProcess = null;
      this.onComplete();
    };

    player.stderr.on('data', data => {
      console.error(`[MPV ${this.id}]: ${data.toString()}`);
    });

    player.on('error', error => {
      console.error(`[${this.type}] Failed to start MPV for cue ${this.id}:`, error);
      finish();
    });

    player.on('close', code => {
      console.warn(`[${this.type}] MPV closed (Exit Code: ${code})`);
      finish();
    });
  }

  async stop() {
    if (!this.mpvProcess || !this.mpvProcess.pid) return;

    kill(this.mpvProcess.pid, 'SIGTERM', error => {
      if (error) console.error(`[${this.type}] Error stopping cue ${this.id}:`, error);
    });
  }

  sendIpcCommand(command) {
    if (!this.mpvProcess || !this.ipcPath) return;

    const client = net.connect(this.ipcPath, () => {
      client.write(`${JSON.stringify({ command })}\n`);
    });
    client.on('error', error => {
      console.error(`[${this.type}] IPC error for cue ${this.id}:`, error.message);
    });
    client.on('data', () => client.destroy());
  }

  async pause() {
    this.sendIpcCommand(['set_property', 'pause', true]);
  }

  async resume() {
    this.sendIpcCommand(['set_property', 'pause', false]);
  }

  async muteAudio() {
    this.sendIpcCommand(['set_property', 'mute', true]);
  }

  async resumeAudio() {
    this.sendIpcCommand(['set_property', 'mute', false]);
  }

  async stopAudioOnly() {
    this.sendIpcCommand(['set_property', 'mute', true]);
  }

  async stopVideoOnly() {
    return this.stop();
  }

  serialize() {
    return {
      ...super.serialize(),
      type: this.type,
      feeds: { video: true, audio: !this.muted },
      url: this._url,
      muted: this.muted,
      loop: this.loop,
    };
  }

  getUiColor() {
    return '#059900';
  }

  getUiIcon() {
    return '🌐';
  }

  getUiConfig() {
    return {
      tabs: [
        ...super.getUiConfig().tabs,
        {
          label: 'Stream',
          fields: [
            { key: 'url', label: 'Stream / video URL', type: 'text' },
            { key: 'loop', label: 'Loop', type: 'toggle' },
            { key: 'muted', label: 'Muted', type: 'toggle' },
          ],
        },
      ],
    };
  }
}

module.exports = StreamPlugin;
