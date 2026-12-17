const { randomUUID } = require('crypto');
const { resolveInsideDirectory } = require('./safe-path');

class BasePlugin {
  constructor(config = {}) {
    if (
      config.id !== undefined &&
      (typeof config.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(config.id))
    ) {
      throw new Error('Cue ID must contain only letters, numbers, underscores, or hyphens.');
    }
    this.id = config.id || `cue-${randomUUID().split('-').slice(0, 2).join('-')}`;
    this.type = config.type || 'UnknownPlugin';
    this.name = config.name || 'New Cue';
    this.triggerType = config.triggerType || 'manually';
    this.delay = Number.parseInt(config.delay, 10) || 0;
    this.loop = Boolean(config.loop);
    this.feeds = config.feeds || { audio: true, video: true };
    this.duration = config.duration;
    this.stopAudio = config.stopAudio;
    this.stopVideo = config.stopVideo;
    this.engine = null;
    this.mediaRoot = null;
    this.showRoot = null;
    this.triggeredAt = null;
    this.startedAt = null;
    this.pausedAt = null;
    this.timeoutid = null;
    this.stopAt = null;
  }

  setEngine(engine) {
    this.engine = engine;
    // Register the cue if the engine supports it.
    if (this.engine.registerCue) {
      this.engine.registerCue(this);
    }
  }

  setStackContext({ mediaRoot, showRoot }) {
    this.mediaRoot = mediaRoot;
    this.showRoot = showRoot;
  }

  resolveMediaAsset(filename) {
    if (!filename) return '';

    if (!this.mediaRoot) {
      throw new Error(`Cannot resolve media asset without a media directory (${this.id}).`);
    }

    return resolveInsideDirectory(this.mediaRoot, filename);
  }

  // Shared internal method.
  async _executeStart() {
    if (this.stopAudio) await this.engine.stopAllAudio();
    if (this.stopVideo) await this.engine.stopAllVideo();
    this.engine.notifyCueStarted(this);
    this.startedAt = Date.now();
    this.timeoutid = null;
    this.pausedAt = null;
    this.stopAt = null;
    this.triggeredAt = null;
    return await this.start();
  }

  onComplete() {
    if (this.engine && !this.stopAt) {
      console.log(`[${this.name}] Execution terminated`);
      this.engine.notifyCueComplete(this);
    }
  }

  async previousStarted() {
    if (this.triggerType === 'with_previous') {
      console.log(`[${this.name}] Action scheduled: starting with previous cue (delay: ${this.delay}ms)`);
      this.timeoutid = setTimeout(() => this._executeStart(), this.delay);
      this.triggeredAt = Date.now();
    }
  }

  async previousCompleted() {
    if (this.triggerType === 'after_previous') {
      console.log(`[${this.name}] Action scheduled: starting after previous cue (delay: ${this.delay}ms)`);
      this.timeoutid = setTimeout(() => this._executeStart(), this.delay);
      this.triggeredAt = Date.now();
    }
  }

  // Called by the API to force-start the cue.
  async forceStart() {
    console.log(`[${this.name}] Forced start : starting immediately.`);
    if (this.timeoutid) { clearTimeout(this.timeoutid); this.timeoutid = null; this.triggeredAt = null; this.pausedAt = null; }
    return await this._executeStart();
  }


  async start() {
    throw new Error('start() must be implemented by plugin subclasses.');
  }

  async stop() {
    throw new Error('stop() must be implemented by plugin subclasses.');
  }

  async pause() {
    throw new Error('pause() must be implemented by plugin subclasses.');
  }

  async resume() {
    throw new Error('resume() must be implemented by plugin subclasses.');
  }

  async stopAudioOnly() {
    //optional handler
    return this.stop();
  }

  async stopVideoOnly() {
    //optional handler
    return this.stop();
  }

  async setFullscreen() {
    //optional handler
    return;
  }


  async triggerStop() {
    if (this.startedAt) {
      try {
        await this.stop();
      } finally {
        this.stopAt = Date.now();
        this.startedAt = null;
      }
    } else {
      clearTimeout(this.timeoutid);
      this.timeoutid = null;
      this.triggeredAt = null;
      this.pausedAt = null;
    }
    console.log(`[${this.name}] Stop Signal executed`);
  }


  async triggerPause() {
    if (this.startedAt) {
      await this.pause();
    } else {
      clearTimeout(this.timeoutid);
      this.timeoutid = null;
      this.pausedAt = Date.now();
    }
    console.log(`[${this.name}] Pause Signal executed`);
  }


  async triggerResume() {
    if (this.pausedAt) {
      const elapsed = Math.max(0, this.pausedAt - this.triggeredAt);
      const newDelay = Math.max(0, this.delay - elapsed);
      this.triggeredAt = Date.now() - elapsed;
      this.timeoutid = setTimeout(() => this._executeStart(), newDelay);
      this.pausedAt = null;
    } else {
      await this.resume();
    }
    console.log(`[${this.name}] Resume Signal executed`);
  }


  serialize() {
    return {
      id: this.id,
      type: this.type,
      name: this.name,
      triggerType: this.triggerType,
      delay: this.delay,
      loop: this.loop,
      stopVideo: this.stopVideo,
      stopAudio: this.stopAudio,
      duration: this.duration,
      feeds: this.feeds,
    };
  }

  setConfigFields(key, value) {
    const field = typeof key === 'string' &&
      !['__proto__', 'prototype', 'constructor'].includes(key) &&
      this.getUiConfig().tabs
        .flatMap(tab => tab.fields)
        .find(configField => configField.key === key);
    if (!field || field.readonly) {
      throw new Error('Invalid or read-only configuration field.');
    }
    this[key] = value;
  }

  getConfigFields(key) {
    return this[key];
  }

  getUiColor() {
    return '#636363';
  }

  getUiIcon() {
    return '';
  }

  getUiConfig() {
    return {
      tabs: [
        {
          label: 'General',
          fields: [
            {
              key: 'name',
              label: 'Name',
              type: 'text',
            },
            {
              key: 'stopVideo',
              label: 'Stop Video',
              type: 'toggle'
            },
            {
              key: 'stopAudio',
              label: 'Stop Audio',
              type: 'toggle'
            },
            {
              key: 'triggerType',
              label: 'Trigger',
              type: 'select',
              options: [
                { value: 'manually', label: 'Manually' },
                { value: 'with_previous', label: 'With Previous' },
                { value: 'after_previous', label: 'After Previous' },
              ],
            },
            {
              key: 'duration',
              label: 'Duration (ms)',
              type: 'number',
              min: 0,
              readonly: true,
            },
            {
              key: 'delay',
              label: 'Delay (ms)',
              type: 'number',
              min: 0,
            },
          ]
        }
      ]
    };
  }

}

module.exports = BasePlugin;
