// Ears: follow an acoustic piano through the microphone. The score says what could come next, so
// this only decides which step an attack fits best; it never has to name notes from scratch.
const Ears = (() => {
  const tables = new Map();
  function table(n) {
    if (tables.has(n)) return tables.get(n);
    let t = {
      cos: new Float32Array(n / 2),
      sin: new Float32Array(n / 2),
      win: new Float32Array(n),
    };
    for (let i = 0; i < n / 2; i++) {
      t.cos[i] = Math.cos((2 * Math.PI * i) / n);
      t.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    for (let i = 0; i < n; i++)
      t.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    tables.set(n, t);
    return t;
  }
  function spectrum(x, from, n) {
    let { cos, sin, win } = table(n),
      re = new Float32Array(n),
      im = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++) {
      re[j] = (x[from + i] || 0) * win[i];
      let b = n >> 1;
      while (j & b) {
        j ^= b;
        b >>= 1;
      }
      j |= b;
    }
    for (let size = 2; size <= n; size *= 2) {
      let half = size / 2,
        step = n / size;
      for (let s = 0; s < n; s += size)
        for (let k = 0; k < half; k++) {
          let c = cos[k * step],
            d = sin[k * step],
            a = s + k,
            b = a + half,
            r = re[b] * c + im[b] * d,
            m = im[b] * c - re[b] * d;
          re[b] = re[a] - r;
          im[b] = im[a] - m;
          re[a] += r;
          im[a] += m;
        }
    }
    let out = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) out[i] = Math.hypot(re[i], im[i]) / n;
    return out;
  }
  const LOW = 28,
    HIGH = 112,
    BINS = HIGH - LOW + 1;
  function semitones(mag, sr, n) {
    let out = new Float32Array(BINS);
    for (let k = 0; k < BINS; k++) {
      let f = 440 * 2 ** ((k + LOW - 69) / 12),
        a = (f * 2 ** (-0.5 / 12) * n) / sr,
        b = (f * 2 ** (0.5 / 12) * n) / sr,
        m = 0;
      for (let i = Math.max(1, Math.ceil(a)); i <= b && i < mag.length; i++)
        m = Math.max(m, mag[i]);
      if (!m) {
        let c = (f * n) / sr,
          i = Math.floor(c);
        m = (mag[i] || 0) * (1 - c + i) + (mag[i + 1] || 0) * (c - i);
      }
      out[k] = m;
    }
    return out;
  }
  const OVERTONES = [
    [0, 1],
    [12, 0.75],
    [19, 0.5],
    [24, 0.38],
    [28, 0.26],
    [31, 0.2],
    [34, 0.14],
    [36, 0.12],
  ];
  function template(keys) {
    let v = new Float32Array(BINS);
    for (let n of keys)
      for (let [d, w] of OVERTONES) {
        let k = n + d - LOW;
        if (k >= 0 && k < BINS) v[k] += w * (n < 45 && d === 0 ? 0.4 : 1);
      }
    return unit(v.map(Math.sqrt));
  }
  function unit(v) {
    let s = 0;
    for (let x of v) s += x * x;
    s = Math.sqrt(s) || 1;
    return v.map((x) => x / s);
  }
  const LONG = 4096,
    SHORT = 1024;
  class Listener {
    constructor(sr) {
      this.sr = sr;
      this.prev = null;
      this.flux = [];
      this.onset = null;
      this.lastOnset = -1;
      this.level = 0;
      this.old = [];
      this.peak = 0;
      this.gain = 0;
      this.frames = 0;
      this.x = new Float32Array(LONG);
    }
    // x holds the most recent LONG samples, ending at time t. Returns the new sound shortly after an attack.
    push(input, t) {
      // Microphones differ by 40 dB or more, so measure against the loudest recent sound.
      let top = 0;
      for (let i = LONG - SHORT; i < LONG; i++)
        top = Math.max(top, Math.abs(input[i]));
      this.peak = Math.max(top, this.peak * 0.9997, 0.0075);
      let gain = Math.max(1, 0.3 / this.peak),
        x = this.x;
      for (let i = 0; i < LONG; i++) x[i] = input[i] * gain;
      let rms = 0;
      for (let i = LONG - SHORT; i < LONG; i++) rms += x[i] * x[i];
      this.level = Math.sqrt(rms / SHORT);
      let mag = spectrum(x, LONG - SHORT, SHORT),
        flux = 0;
      // Both frames at the current gain: otherwise the first loud note, which lowers it, hides itself.
      if (this.prev)
        for (let i = 2; i < mag.length * 0.4; i++)
          flux += Math.max(
            0,
            Math.log1p(3000 * mag[i]) - Math.log1p(3000 * this.prev[i] * gain),
          );
      this.prev = mag.map((v) => v / gain);
      // Background measured at a much higher gain says nothing about this level.
      if (gain < this.gain * 0.6) this.flux = [];
      this.gain = gain;
      this.frames++;
      let sorted = this.flux.slice().sort((a, b) => a - b),
        mid = sorted[sorted.length >> 1] || 0;
      this.flux.push(flux);
      if (this.flux.length > 50) this.flux.shift();
      // The long view from just before the attack is what was already ringing.
      this.old.push({ t, x: Float32Array.from(input) });
      while (this.old.length > 1 && this.old[1].t <= t - 0.022)
        this.old.shift();
      if (
        !this.onset &&
        this.frames > 8 &&
        this.level > 0.0025 &&
        flux > mid * 2.1 + 9 &&
        t - this.lastOnset > 0.075
      ) {
        this.onset = { t: t - 0.008, before: this.old[0].x };
        this.lastOnset = t;
      }
      if (this.onset && t - this.onset.t >= 0.07) {
        // Compare before and after at the same gain, whatever level the attack has set.
        let { t: at } = this.onset,
          before = semitones(
            spectrum(
              this.onset.before.map((v) => v * gain),
              0,
              LONG,
            ),
            this.sr,
            LONG,
          ),
          now = semitones(spectrum(x, 0, LONG), this.sr, LONG);
        this.onset = null;
        return {
          t: at,
          sound: unit(
            now.map((v, k) => Math.sqrt(Math.max(0, v - before[k] * 0.9))),
          ),
        };
      }
      return null;
    }
  }
  // Likelihood of each step for one heard attack.
  function match(sound, templates) {
    let score = templates.map((v) => {
        let s = 0;
        for (let k = 0; k < BINS; k++) s += v[k] * sound[k];
        return s;
      }),
      top = Math.max(...score);
    return {
      top,
      like: score.map((s) => Math.max(0.0005, Math.exp(16 * (s - top)))),
    };
  }
  return { Listener, template, match, LONG };
})();
if (typeof module !== "undefined") module.exports = Ears;
