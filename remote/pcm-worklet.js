// ---
// name: pcm-worklet.js
// description: Downmix microphone input to 50 ms frames of mono 16 kHz signed PCM.
// version: 1.23.0
// updated: 2026.12.25
// ---
class PiMic extends AudioWorkletProcessor {
  phase = 0;
  sum = 0;
  count = 0;
  frame = new Int16Array(800);
  offset = 0;

  process([input]) {
    if (!input?.length) return true;
    for (let i = 0; i < input[0].length; i++) {
      for (const channel of input) this.sum += channel[i];
      this.count += input.length;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      const sample = Math.max(-1, Math.min(1, this.sum / this.count));
      this.frame[this.offset++] = Math.round(sample * 32767);
      this.count = this.sum = 0;
      if (this.offset === this.frame.length) {
        this.port.postMessage(this.frame, [this.frame.buffer]);
        this.frame = new Int16Array(800);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("pi-mic", PiMic);
