// Hands the microphone's samples to the page in small blocks, for the live sheet.
registerProcessor(
  "tap",
  class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.x = new Float32Array(4096);
      this.n = 0;
    }
    process([input]) {
      if (!input.length) return true;
      for (let i = 0; i < input[0].length; i++) {
        let v = 0;
        for (let c of input) v += c[i];
        this.x[this.n++] = v / input.length;
        if (this.n === 4096) {
          this.port.postMessage(this.x);
          this.x = new Float32Array(4096);
          this.n = 0;
        }
      }
      return true;
    }
  },
);
