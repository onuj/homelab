// Runs on the audio thread. Turns microphone audio into 16 kHz mono, in 30 ms frames,
// and hands each frame to the page, which decides when someone is speaking.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000;   // input samples per output sample
    this.acc = 0; this.sum = 0; this.n = 0;
    this.out = new Float32Array(480); this.len = 0;
  }
  process(inputs) {
    const ch = inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.sum += ch[i]; this.n++; this.acc++;
      if (this.acc >= this.step) {
        this.acc -= this.step;
        this.out[this.len++] = this.sum / this.n;   // average the samples in between: a simple low-pass
        this.sum = 0; this.n = 0;
        if (this.len === this.out.length) { this.port.postMessage(this.out.slice()); this.len = 0; }
      }
    }
    return true;
  }
}
registerProcessor("capture", Capture);
