const EventEmitter = require('events');
const Blackout = require('./Blackout');


class PlaybackEngine extends EventEmitter {
  constructor(wss = null) {
    super();
    this.wss = wss;
    this.activeCues = new Map();
    this.loadedCues = new Map();
    this.context = null; 
    this.isFullscreen = false;
    this.fullscreenNum = null;
    this.blackout = new Blackout(this);
    this.LastCue = 0;
    this.peakInterval = null;
  }

  toggleFullscreen(Active=true, ScrennNum = 1) {
      this.isFullscreen = Active;
      if (this.isFullscreen) {
          this.fullscreenNum = ScrennNum;
          this.blackout._showBlackout(['--fs-screen=' + this.fullscreenNum]);
      } else {
          this.blackout._hideBlackout(); 
      }    
      
      this.activeCues.forEach(cue => {
        cue.setFullscreen(this.isFullscreen);
      });

      this.wss.broadcast({ type: 'engine:fullscreen', active: this.isFullscreen, screenNum: this.fullscreenNum });
  }

  // index.js passes the global object containing the .cues list.
  setContext(context) {
    this.context = context;
  }

  /**
   * Registers a cue and gives it access to the engine.
   */
  registerCue(cue) {
    cue.engine = this;
    if (cue.attachWebSocketServer && this.wss) {
      cue.attachWebSocketServer(this.wss);
    }
  }

  getActiveCueSummary() {
    return [...this.activeCues.values()].map(cue => ({
      id: cue.id,
      type: cue.type,
      displayName: cue.name,
      icon: typeof cue.getUiIcon === 'function' ? cue.getUiIcon() : '',
    }));
  }

  broadcastActiveCues() {
    this.wss?.broadcast({
      type: 'engine:active_cues',
      cues: this.getActiveCueSummary(),
    });
  }

  removeActiveCue(cueId) {
    if (!this.activeCues.delete(cueId)) return false;
    this.broadcastActiveCues();
    return true;
  }

  /**
   * Manually triggers a cue.
   */
  async triggerCue(cue) {
    if (!cue) throw new Error('Cannot start a missing cue.');

    console.log(`[Engine] Triggering: ${cue.name} (${cue.id})`);
    this.loadedCues.set(cue.id, cue);
    try {
      return await cue.forceStart(); 
    } catch (err) {
      this.loadedCues.delete(cue.id);
      console.error(`[Engine] Error triggering cue ${cue.name} (${cue.id}):`, err);
      throw err;
    }
  }

  async runCueAction(cue, action, callback) {
    try {
      await callback();
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[Engine] ${action} failed for cue ${cue.name} (${cue.id}):`, error);
      return { cueId: cue.id, message };
    }
  }


  notifyCueStarted(cue) {
    this.wss.broadcast({ type: 'cue:started', id: cue.id });
    console.log(`[Engine] Cue ${cue.id} Started`);
    this.loadedCues.delete(cue.id);
    this.activeCues.set(cue.id, cue);
    this.broadcastActiveCues();
    this.LastCue = cue;
    const index = this.context.cues.findIndex(c => c.id === cue.id);
    const nextCue = this.context.cues[index + 1];
    if (nextCue) {
      nextCue.previousStarted().catch(error => {
        console.error(`[Engine] Failed to schedule cue ${nextCue.name} (${nextCue.id}):`, error);
      });
      this.loadedCues.set(nextCue.id, nextCue);
    }
  }

  notifyCueComplete(cue) {
    this.wss.broadcast({ type: 'cue:complete', id: cue.id });
    console.log(`[Engine] Cue ${cue.id} Completed`);
    this.removeActiveCue(cue.id);

    const index = this.context.cues.findIndex(c => c.id === cue.id);
    const nextCue = this.context.cues[index + 1];
    if (nextCue) {
      nextCue.previousCompleted().catch(error => {
        console.error(`[Engine] Failed to schedule cue ${nextCue.name} (${nextCue.id}):`, error);
      });
      this.loadedCues.set(nextCue.id, nextCue);
    }
  }

  async stopAll() {
    const activeCues = [...this.activeCues.values()];
    const cues = new Map([...this.loadedCues, ...this.activeCues]);
    this.loadedCues.clear();
    if (this.activeCues.size > 0) {
      this.activeCues.clear();
      this.broadcastActiveCues();
    }
    const results = await Promise.all([...cues.values()].map(cue => (
      this.runCueAction(cue, 'Stop', () => cue.triggerStop())
    )));
    activeCues.forEach(cue => {
      this.wss.broadcast({ type: 'cue:stop', id: cue.id });
    });
    console.log('[Engine] All cues stopped');
    this.wss.broadcast({ type: 'engine:all_stopped' });
    return results.filter(Boolean);
  }
  
  async stopAllAudio() {
    const results = await Promise.all([...this.activeCues.values()].map(cue => (
      this.runCueAction(cue, 'Stop audio', () => cue.stopAudioOnly())
    )));
    console.log('[Engine] Audio cues stopped');
    return results.filter(Boolean);
  }
  
  async stopAllVideo() {
    const results = await Promise.all([...this.activeCues.values()].map(cue => (
      this.runCueAction(cue, 'Stop video', () => cue.stopVideoOnly())
    )));
    console.log('[Engine] Video cues stopped');
    return results.filter(Boolean);
  }

  async pauseAll() {
    const cues = new Map([...this.loadedCues, ...this.activeCues]);
    const results = await Promise.all([...cues.values()].map(cue => (
      this.runCueAction(cue, 'Pause', () => cue.triggerPause())
    )));
    console.log('[Engine] All cues paused');
    this.wss.broadcast({ type: 'engine:all_paused' });
    return results.filter(Boolean);
  }

  async resumeAll() {
    const results = await Promise.all([...this.activeCues.values()].map(cue => (
      this.runCueAction(cue, 'Resume', () => cue.triggerResume())
    )));
    console.log('[Engine] All cues resumed');
    this.wss.broadcast({ type: 'engine:all_resumed' });
    return results.filter(Boolean);
  }

  async forceNext(){
    const errors = await this.stopAll();
    const cues = this.context?.cues;
    if (!Array.isArray(cues) || cues.length === 0) {
      return {
        success: false,
        errors: [...errors, { cueId: null, message: 'No cues are loaded.' }],
      };
    }

    const lastCueId = this.LastCue?.id;
    const lastIndex = lastCueId
      ? cues.findIndex(cue => cue.id === lastCueId)
      : -1;
    const nextCue = cues[lastIndex + 1];
    if (!nextCue) {
      return {
        success: false,
        errors: [...errors, { cueId: null, message: 'No next cue is available.' }],
      };
    }

    let startFailed = false;
    try {
      await this.triggerCue(nextCue);
    } catch (error) {
      startFailed = true;
      errors.push({
        cueId: nextCue.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return { success: !startFailed, errors, nextCueId: nextCue.id };
  }

  broadcast(message) {
    if (!this.wss) return;
    const payload = JSON.stringify(message);
    this.wss.clients.forEach(client => {
      if (client.readyState === 1) client.send(payload);
    });
  }

  startPeakBroadcast() {
    if (!this.wss || this.peakInterval) return;
    this.peakInterval = setInterval(() => {
      this.broadcastPeakLevels([]);
    }, 250);
  }

  stopPeakBroadcast() {
    if (!this.peakInterval) return;
    clearInterval(this.peakInterval);
    this.peakInterval = null;
  }

  broadcastPeakLevels(payload = []) {
    if (!this.wss) return;
    const levels = [...payload];
    this.activeCues.forEach(cue => {
      levels.push({ cue: cue.id, peaks: cue.peakValue, volume: cue.volume });
    });
    this.wss.broadcast({ event: 'audio_peak', timestamp: Date.now(), payload: levels });
  }
}

module.exports = PlaybackEngine;
