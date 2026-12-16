const { spawn } = require('child_process');
const kill = require('tree-kill');
const net = require('net');
const { randomUUID } = require('crypto');
const BasePlugin = require('../BasePlugin');

class ImagePlugin extends BasePlugin {
  constructor(config = {}) {
    super(config);
    this._file = config.file;
    this.mpvProcess = null;
    this.ipcPath = null;
  }

  get file() {
    return this._file;
  }

  set file(file) {
    this._file = file;
  }

  async start() {
    if (!this._file || this.mpvProcess) return;

    const resolvedFile = this.resolveMediaAsset(this._file);
    const randomId = randomUUID().split('-')[3];
    this.ipcPath = process.platform === 'win32'
      ? `\\\\.\\pipe\\mpv-${this.id}-${randomId}`
      : `/tmp/mpv-${this.id}-${randomId}.sock`;

    const extraArgs = [];
    if (this.engine?.isFullscreen) {
      extraArgs.push('--fullscreen', `--fs-screen=${this.engine.fullscreenNum}`);
    }

    const mpvProcess = spawn('mpv', [
      resolvedFile,
      '--quiet',
      '--force-window=yes',
      '--ontop',
      '--no-audio',
      '--image-display-duration=inf',
      `--input-ipc-server=${this.ipcPath}`,
      ...extraArgs,
    ]);
    this.mpvProcess = mpvProcess;

    mpvProcess.stderr.on('data', data => {
      console.error(`[MPV ${this.id}]: ${data.toString()}`);
    });

    mpvProcess.on('error', error => {
      console.error(`[ImagePlugin] Failed to start MPV for cue ${this.id}:`, error);
      if (this.mpvProcess === mpvProcess) {
        this.mpvProcess = null;
        this.onComplete();
      }
    });

    mpvProcess.on('close', code => {
      if (this.mpvProcess !== mpvProcess) return;
      console.warn(`[ImagePlugin] MPV closed (Exit Code: ${code})`);
      this.mpvProcess = null;
      this.onComplete();
    });
  }

  async stop() {
    if (!this.mpvProcess) return;
    kill(this.mpvProcess.pid, 'SIGTERM', error => {
      if (error) console.error(`[ImagePlugin] Error stopping cue ${this.id}:`, error);
    });
  }

  sendIpcCommand(command) {
    if (!this.mpvProcess || !this.ipcPath) return;

    const client = net.connect(this.ipcPath, () => {
      client.write(`${JSON.stringify({ command })}\n`);
    });
    client.on('error', error => {
      console.error(`[ImagePlugin] IPC connection error for cue ${this.id}:`, error.message);
    });
    client.on('data', () => client.destroy());
  }

  async pause() {
    this.sendIpcCommand(['set_property', 'pause', true]);
  }

  async resume() {
    this.sendIpcCommand(['set_property', 'pause', false]);
  }

  async muteAudio() {}
  async resumeAudio() {}
  async stopAudioOnly() {}

  async stopVideoOnly() {
    return this.stop();
  }

  serialize() {
    return {
      ...super.serialize(),
      type: 'ImagePlugin',
      feeds: { video: true, audio: false },
      file: this._file,
    };
  }

  getUiColor() {
    return '#386641';
  }

  getUiIcon() {
    return '🖼️';
  }

  getUiConfig() {
    return {
      tabs: [
        ...super.getUiConfig().tabs,
        {
          label: 'Content',
          fields: [
            { key: 'file', label: 'Image File', type: 'filePicker', accept: 'image/*' },
          ],
        },
      ],
    };
  }
}

module.exports = ImagePlugin;
