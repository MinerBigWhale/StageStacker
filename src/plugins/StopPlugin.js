const BasePlugin = require('../BasePlugin');

class StopPlugin extends BasePlugin {
  async start() {
    this.onComplete();
  }

  async stop() {}
  async pause() {}
  async resume() {}
  async stopAudioOnly() {}
  async stopVideoOnly() {}

  serialize() {
    return {
      ...super.serialize(),
      type: 'StopPlugin',
    };
  }

  getUiColor() {
    return '#a61c1c';
  }

  getUiIcon() {
    return '🛑';
  }
}

module.exports = StopPlugin;
