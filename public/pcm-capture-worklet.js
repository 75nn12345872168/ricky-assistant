// AudioWorkletProcessor that downsamples incoming mic audio to 16kHz 16-bit PCM
// and posts compact buffers + real-time RMS amplitude back to the main thread.
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    this.chunkSize = 640; // 40ms at 16kHz -> ultra-low latency
    this.buffer = new Int16Array(this.chunkSize);
    this.bufferIndex = 0;
    this.phase = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channel = input[0];
    const ratio = sampleRate / this.targetSampleRate;
    let sumSq = 0;

    for (let i = 0; i < channel.length; i++) {
      sumSq += channel[i] * channel[i];
    }
    const rms = Math.sqrt(sumSq / channel.length);

    while (this.phase < channel.length) {
      const idx = Math.floor(this.phase);
      const nextIdx = Math.min(idx + 1, channel.length - 1);
      const frac = this.phase - idx;
      const sample = channel[idx] * (1 - frac) + channel[nextIdx] * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this.buffer[this.bufferIndex++] =
        clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);

      if (this.bufferIndex >= this.chunkSize) {
        const copy = new Int16Array(this.buffer);
        this.port.postMessage({ pcm: copy.buffer, rms }, [copy.buffer]);
        this.bufferIndex = 0;
      }

      this.phase += ratio;
    }

    this.phase -= channel.length;
    return true;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
