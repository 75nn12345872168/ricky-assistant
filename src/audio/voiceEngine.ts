function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToInt16Array(base64: string): Int16Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

export class VoiceEngine {
  private captureCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private muted = false;
  private inputAmplitude = 0;

  private playbackCtx: AudioContext | null = null;
  private playbackGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserData: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(256 * 4));
  private nextPlayTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private speakingChangeCb: ((speaking: boolean) => void) | null = null;
  private isSpeakingNow = false;

  public onSpeakingChange(cb: (speaking: boolean) => void): void {
    this.speakingChangeCb = cb;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.inputAmplitude = 0;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public async startCapture(onChunk: (base64Pcm16k: string) => void): Promise<void> {
    await this.stopCapture();
    this.ensurePlaybackContext();

    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    this.captureCtx = new AudioContext({ latencyHint: 'interactive' });
    if (this.captureCtx.state === 'suspended') {
      await this.captureCtx.resume();
    }

    const workletUrl = new URL('./pcm-capture-worklet.js', window.location.href).href;
    await this.captureCtx.audioWorklet.addModule(workletUrl);

    this.sourceNode = this.captureCtx.createMediaStreamSource(this.mediaStream);
    this.workletNode = new AudioWorkletNode(this.captureCtx, 'pcm-capture-processor');

    this.workletNode.port.onmessage = (event: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      if (this.muted) {
        this.inputAmplitude = 0;
        return;
      }
      const { pcm, rms } = event.data;
      this.inputAmplitude = Math.min(1, rms * 4.5);
      onChunk(arrayBufferToBase64(pcm));
    };

    // Route through a silent gain node so the audio graph pulls samples without echoing to speakers
    const silentGain = this.captureCtx.createGain();
    silentGain.gain.value = 0;
    this.sourceNode.connect(this.workletNode);
    this.workletNode.connect(silentGain);
    silentGain.connect(this.captureCtx.destination);
  }

  public async stopCapture(): Promise<void> {
    this.inputAmplitude = 0;
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.captureCtx) {
      await this.captureCtx.close().catch(() => undefined);
      this.captureCtx = null;
    }
  }

  private ensurePlaybackContext(): AudioContext {
    if (!this.playbackCtx || this.playbackCtx.state === 'closed') {
      this.playbackCtx = new AudioContext({ sampleRate: 24000, latencyHint: 'interactive' });
      this.playbackGain = this.playbackCtx.createGain();
      this.playbackGain.gain.value = 1.0;

      this.analyser = this.playbackCtx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.25;
      this.analyserData = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));

      this.playbackGain.connect(this.analyser);
      this.analyser.connect(this.playbackCtx.destination);
      this.nextPlayTime = this.playbackCtx.currentTime;
    }
    if (this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume();
    }
    return this.playbackCtx;
  }

  private updateSpeakingState(): void {
    const speaking = this.activeSources.size > 0;
    if (speaking !== this.isSpeakingNow) {
      this.isSpeakingNow = speaking;
      this.speakingChangeCb?.(speaking);
    }
  }

  public enqueuePcm24k(base64Pcm24k: string): void {
    const ctx = this.ensurePlaybackContext();
    if (!this.playbackGain) return;

    const pcm16 = base64ToInt16Array(base64Pcm24k);
    if (pcm16.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, pcm16.length, 24000);
    const channelData = audioBuffer.getChannelData(0);
    for (let i = 0; i < pcm16.length; i++) {
      channelData[i] = pcm16[i] / 32768;
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.playbackGain);

    const now = ctx.currentTime;
    if (this.nextPlayTime < now + 0.01) {
      this.nextPlayTime = now + 0.02;
    }

    const startAt = this.nextPlayTime;
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    this.updateSpeakingState();

    source.onended = () => {
      this.activeSources.delete(source);
      source.disconnect();
      this.updateSpeakingState();
    };

    source.start(startAt);
  }

  public interrupt(): void {
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeSources.clear();
    if (this.playbackCtx) {
      this.nextPlayTime = this.playbackCtx.currentTime;
    }
    this.updateSpeakingState();
  }

  public getOutputAmplitude(): number {
    if (!this.analyser || this.activeSources.size === 0) {
      return 0;
    }
    this.analyser.getFloatTimeDomainData(this.analyserData);
    let sumSq = 0;
    for (let i = 0; i < this.analyserData.length; i++) {
      const sample = this.analyserData[i];
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / this.analyserData.length);
    return Math.min(1, rms * 3.8);
  }

  public getInputAmplitude(): number {
    return this.muted ? 0 : this.inputAmplitude;
  }

  public async dispose(): Promise<void> {
    this.interrupt();
    await this.stopCapture();
    if (this.playbackCtx) {
      await this.playbackCtx.close().catch(() => undefined);
      this.playbackCtx = null;
      this.playbackGain = null;
      this.analyser = null;
    }
  }
}
