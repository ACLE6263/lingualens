const { hasMeaningfulFrameChange } = require('./frame-signature');

const { strokesChanged } = require('./subtitles');

const DEFAULT_SCHEDULER = {
  setInterval: (callback, intervalMs) => setInterval(callback, intervalMs),
  clearInterval: (handle) => clearInterval(handle),
};

class LiveTranslationSession {
  constructor({
    captureFrame,
    processFrame,
    onResult = () => {},
    onStatus = () => {},
    onError = () => {},
    intervalMs = 1500,
    changeThreshold = 0.025,
    scheduler = DEFAULT_SCHEDULER,
    adaptive = false,
    subtitles = false,
  }) {
    this.captureFrame = captureFrame;
    this.processFrame = processFrame;
    this.onResult = onResult;
    this.onStatus = onStatus;
    this.onError = onError;
    this.intervalMs = intervalMs;
    this.changeThreshold = changeThreshold;
    this.scheduler = scheduler;
    this.adaptive = adaptive;
    this.subtitles = subtitles;
    this.idleCount = 0;
    this.filteredCount = 0;
    this.running = false;
    this.inFlight = false;
    this.bounds = null;
    this.previousSignature = null;
    this.intervalHandle = null;
    this.generation = 0;
  }

  start(bounds, { initialSignature = null } = {}) {
    if (this.running) this.stop();
    this.generation += 1;
    this.running = true;
    this.bounds = { ...bounds };
    this.previousSignature = initialSignature;
    this.idleCount = 0;
    this.filteredCount = 0;
    this.schedule(this.intervalMs);
    this.onStatus({ running: true, status: 'started' });
  }

  schedule(delay, elapsed = 0) {
    if (this.intervalHandle !== null) this.scheduler.clearInterval(this.intervalHandle);
    this.delay = delay;
    // Count the screenshot time toward the first interval after changing speed.
    const first = Math.max(1, delay - Math.floor(elapsed));
    this.intervalHandle = this.scheduler.setInterval(() => {
      if (!this.running) return;
      if (first !== delay) this.schedule(delay);
      this.refreshOnce(performance.now()).catch((error) => this.onError(error));
    }, first);
  }

  updateCadence(unchanged, startedAt) {
    this.idleCount = unchanged ? this.idleCount + 1 : 0;
    const backoff = this.adaptive && !this.subtitles && this.idleCount >= 3;
    const delay = this.intervalMs + (backoff ? Math.min(800, this.intervalMs) : 0);
    if (this.delay !== delay) {
      this.schedule(delay, startedAt === undefined ? 0 : performance.now() - startedAt);
    }
  }

  shouldProcess(signature) {
    const previous = this.previousSignature;
    if (!this.subtitles) return hasMeaningfulFrameChange(previous, signature, this.changeThreshold);
    if (previous && previous.width === signature.width && previous.height === signature.height
      && previous.data.equals(signature.data)) {
      this.filteredCount = 0;
      return false;
    }
    // Never permanently suppress a low-contrast change. Recheck the third different sample.
    if (this.filteredCount >= 2 || strokesChanged(previous, signature)) {
      this.filteredCount = 0;
      return true;
    }
    this.filteredCount++;
    return false;
  }

  stop() {
    const wasRunning = this.running;
    this.generation += 1;
    if (this.intervalHandle !== null) {
      this.scheduler.clearInterval(this.intervalHandle);
    }
    this.intervalHandle = null;
    this.running = false;
    this.bounds = null;
    this.previousSignature = null;
    if (wasRunning) this.onStatus({ running: false, status: 'stopped' });
  }

  setIntervalMs(intervalMs) {
    this.intervalMs = intervalMs;
    if (this.running) this.updateCadence(false);
  }

  isRunning() {
    return this.running;
  }

  async refreshOnce(startedAt) {
    if (!this.running) return { status: 'idle' };
    if (this.inFlight) return { status: 'busy' };

    const generation = this.generation;
    this.inFlight = true;
    try {
      const frame = await this.captureFrame(this.bounds);
      if (!this.running || generation !== this.generation) return { status: 'cancelled' };
      if (!frame?.signature) throw new Error('Captured frame has no signature.');
      if (!this.shouldProcess(frame.signature)) {
        this.updateCadence(true, startedAt);
        this.onStatus({ running: true, status: 'unchanged' });
        return { status: 'unchanged' };
      }

      this.updateCadence(false, startedAt);
      this.onStatus({ running: true, status: 'processing' });
      const result = await this.processFrame(frame, this.bounds, () => this.running && generation === this.generation);
      if (!this.running || generation !== this.generation) return { status: 'cancelled' };
      this.previousSignature = frame.signature;
      this.onResult(result, frame);
      this.onStatus({ running: true, status: 'updated' });
      return { status: 'updated', result };
    } catch (error) {
      // 会话已被 stop()/重启后，在途帧的失败属于过期事件，不再上报，
      // 否则 UI 会被改回"实时翻译运行中"而实际没有监听。
      if (!this.running || generation !== this.generation) return { status: 'cancelled' };
      throw error;
    } finally {
      this.inFlight = false;
    }
  }
}

module.exports = { LiveTranslationSession };