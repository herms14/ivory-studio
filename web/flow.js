// Flow: the band follows the pianist. Pure logic with no audio or page access, so that
// work/flow-test.js can run it against real scores. Positions are quarter-note beats from the
// start of the practised range, the same units as the band plan.
const Flow = (() => {
  // The notes one player is responsible for, one step per attack.
  function steps(events, lo, end, mine = () => true) {
    let out = [],
      t = 0;
    for (let i = lo; i < end; i++) {
      let e = events[i],
        notes = e.notes || e.keys.map((n) => ({ n, length: e.beats })),
        own = notes.filter(mine);
      if (own.length)
        out.push({
          i,
          beat: t,
          keys: [...new Set(own.map((v) => v.n))],
          notes: own,
        });
      t += e.beats;
    }
    out.total = t;
    return out;
  }
  // Where is the player? A probability over every step of the score, updated on each note.
  // Wrong, extra and missing notes only dent it; a few notes from elsewhere move it there.
  class Follower {
    constructor(list, { loop = false } = {}) {
      this.list = list;
      this.loop = loop;
      this.cur = -1;
      this.hit = new Set();
      this.last = -1;
      this.confidence = 0;
      let n = list.length;
      this.p = new Float64Array(n).fill(0.25 / Math.max(1, n));
      if (n) this.p[0] += 0.75;
      this.fresh = true;
    }
    // like[j]: how well the sound fits step j (0..1). n is the MIDI note, or null for a microphone.
    update(t, like, n, spb) {
      let L = this.list,
        N = L.length,
        p = this.p,
        q = new Float64Array(N),
        dt = this.last < 0 ? 0 : t - this.last,
        sum = 0;
      if (!N) return null;
      if (this.fresh) {
        for (let j = 0; j < N; j++) q[j] = p[j] * like[j];
      } else {
        let near = dt < 0.09;
        for (let j = 0; j < N; j++) {
          let open =
            j !== this.cur ||
            n == null ||
            (!this.hit.has(n) && L[j].keys.includes(n));
          let v =
            p[j] *
            (near
              ? 0.9
              : n == null
                ? 0.1
                : j === this.cur && open
                  ? 0.55
                  : 0.12) *
            (open ? 1 : 0.15);
          for (let d = 1; d <= 14 && d <= j; d++) {
            let from = p[j - d];
            if (from < 1e-9) continue;
            let want = (L[j].beat - L[j - d].beat) * spb,
              off = Math.log((want + 0.05) / (dt + 0.05));
            v +=
              from *
              ((d === 1 ? 0.72 : d === 2 ? 0.09 : d === 3 ? 0.03 : 0.004) +
                0.16 * Math.exp((-off * off) / 0.18)) *
              (near ? 0.25 : 1);
          }
          for (let d = 1; d <= 3 && j + d < N; d++) v += p[j + d] * 0.01;
          if (this.loop && j < 2)
            v +=
              (p[N - 1] * 0.72 + (N > 2 ? p[N - 2] * 0.09 : 0)) * (j ? 0.1 : 1);
          q[j] = (v + 0.012 / N) * like[j];
        }
      }
      for (let v of q) sum += v;
      if (!(sum > 0)) return null;
      let best = 0;
      for (let j = 0; j < N; j++) {
        q[j] /= sum;
        if (q[j] > q[best]) best = j;
      }
      this.p = q;
      this.last = t;
      this.confidence = q[best];
      return best;
    }
    // A MIDI or on-screen note.
    note(n, t, spb) {
      let like = this.list.map((s) => {
        if (s.keys.includes(n)) return 1;
        let d = Math.min(...s.keys.map((k) => Math.abs(k - n)));
        return d <= 2 || d === 12 ? 0.03 : 0.008;
      });
      let best = this.update(t, like, n, spb);
      if (best == null || !this.list[best].keys.includes(n))
        return { kind: "wrong", j: this.cur };
      if (this.fresh && this.confidence < 0.2) {
        return { kind: "searching", j: -1 };
      }
      return this.settle(best, [n]);
    }
    // One attack heard by the microphone: a likelihood for each step instead of a pitch.
    sound(like, t, spb) {
      let best = this.update(t, like, null, spb);
      if (best == null || this.confidence < 0.25)
        return { kind: "searching", j: this.cur };
      return this.settle(best, this.list[best].keys);
    }
    settle(best, played) {
      let from = this.cur;
      // A far move needs real evidence before the band is dragged along.
      if (
        from >= 0 &&
        (best < from || best > from + 14) &&
        !(this.loop && best < 2 && from >= this.list.length - 2) &&
        this.confidence < 0.6
      )
        return { kind: "searching", j: from };
      this.fresh = false;
      if (best === from) {
        for (let n of played) this.hit.add(n);
        return { kind: "chord", j: best };
      }
      this.cur = best;
      this.hit = new Set(played);
      if (from >= 0 && this.loop && best < 2 && from >= this.list.length - 2)
        return { kind: "lap", j: best, from };
      if (from < 0 || best < from || best > from + 14)
        return { kind: from < 0 ? "start" : "jump", j: best, from };
      return { kind: "step", j: best, from };
    }
  }
  // When is now? Musical time runs at the player's tempo, slows once an expected note is
  // overdue, stops soon after, and snaps back to the player on the next note.
  class Clock {
    constructor(spb) {
      this.spb = spb;
      this.pos = 0;
      this.t = 0;
      this.next = Infinity;
      this.running = false;
      this.marks = 0;
      this.prev = null;
      this.rate = 1;
    }
    rateAt(pos) {
      let over = pos - this.next;
      return over < 0.1 ? 1 : Math.max(0, 1 - (over - 0.1) / 0.5);
    }
    advance(t) {
      let left = t - this.t;
      this.t = t;
      if (!this.running) return this.pos;
      while (left > 1e-9) {
        let dt = Math.min(left, 0.01);
        this.rate = this.rateAt(this.pos);
        this.pos += (dt * this.rate) / this.spb;
        left -= dt;
      }
      this.rate = this.rateAt(this.pos);
      return this.pos;
    }
    // The player struck the step at `beat` at time t; next is the following expected beat.
    // Returns how late the note was in seconds against the tempo in force, and how far off the band was.
    strike(beat, t, next, jump = false) {
      this.advance(Math.max(t, this.t));
      let out = { late: 0, error: null, pause: false },
        prev = this.prev;
      if (!jump && this.running && prev && beat > prev.beat) {
        let span = beat - prev.beat,
          took = t - prev.t,
          ratio = took / span / this.spb;
        out.late = took - span * this.spb;
        out.error = (this.pos - (this.t - t) / this.spb - beat) * this.spb;
        let early = this.marks < 4,
          hi = early ? 2.9 : 1.8,
          lo = early ? 0.35 : 0.55;
        if (ratio > hi && out.late > 0.25) out.pause = true;
        else if (ratio >= lo && ratio <= hi) {
          let w = 1 - Math.exp(-span / 1.3);
          if (early) w = Math.max(w, 0.65);
          this.spb = Math.max(0.23, Math.min(3, this.spb * ratio ** w));
          this.marks++;
        }
      }
      this.prev = { beat, t };
      this.running = true;
      this.next = next;
      this.pos = beat + Math.max(0, this.t - t) / this.spb;
      this.rate = 1;
      return out;
    }
  }
  // What the player remembers. Every clean pass doubles how long a bar lasts before it fades;
  // a stumble cuts it back. Strength is what remains today, from 0 to 1.
  const DAY = 86400000;
  function recall(m, now) {
    return m ? m.s * 2 ** (-(now - m.at) / DAY / m.half) : 0;
  }
  function learn(m, clean, now) {
    let s = recall(m, now),
      half = m?.half || 1;
    // Repeats within the same hour raise strength but do not count as long-term proof.
    let spaced = !m || now - m.at > 3600000;
    return clean
      ? {
          s: s + (1 - s) * 0.55,
          half: spaced && m ? Math.min(90, half * 2) : half,
          at: now,
          n: (m?.n || 0) + 1,
        }
      : {
          s: s * 0.45,
          half: Math.max(0.5, half * 0.6),
          at: now,
          n: (m?.n || 0) + 1,
        };
  }
  function clean(b) {
    return b.need > 0 && b.got / b.need >= 0.94 && !b.wrong && b.pause < 0.35;
  }
  // A stand-in pianist with rubato, uneven touch and phrase-end pauses, for the demo and the tests.
  function pianist(
    list,
    spb,
    rand = Math.random,
    { rubato = 0.16, jitter = 0.011, barBeats = 4, holds = true } = {},
  ) {
    let out = [],
      t = 0,
      drift = 0,
      phrase = barBeats * 4;
    list.forEach((s, k) => {
      if (k) {
        let span = s.beat - list[k - 1].beat,
          x = (s.beat % phrase) / phrase;
        drift = drift * 0.96 + (rand() - 0.5) * 0.03;
        // Gently forward in mid-phrase, broader into the cadence.
        let speed =
          1 +
          rubato *
            (x < 0.7
              ? -0.35 * Math.sin((Math.PI * x) / 0.7)
              : 2.2 * ((x - 0.7) / 0.3) ** 2 * 0.6) +
          drift;
        t += span * spb * Math.max(0.6, speed);
        if (
          holds &&
          Math.floor(s.beat / phrase) > Math.floor(list[k - 1].beat / phrase) &&
          Math.floor(s.beat / phrase) % 2 === 0
        )
          t += spb * 0.9;
      }
      let arc = Math.sin(Math.PI * ((s.beat % phrase) / phrase)),
        top = Math.max(...s.keys),
        at = t + (rand() + rand() - 1) * jitter;
      s.keys.forEach((n) => {
        let v = s.notes.find((v) => v.n === n);
        out.push({
          t: Math.max(0, at + rand() * 0.014),
          n,
          v: Math.round(
            Math.min(118, 46 + arc * 30 + (n === top ? 16 : 0) + rand() * 8),
          ),
          d: Math.max(0.12, (v?.length || 1) * spb * 0.96),
          beat: s.beat,
        });
      });
    });
    return out.sort((a, b) => a.t - b.t);
  }
  return { steps, Follower, Clock, recall, learn, clean, pianist, DAY };
})();
if (typeof module !== "undefined") module.exports = Flow;
