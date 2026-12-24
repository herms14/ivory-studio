const fs = require("fs"),
  assert = require("node:assert/strict");
let read = (f) => fs.readFileSync("web/" + f, "utf8");
let inline = read("main.js");
let els = {},
  document = {
    getElementById(id) {
      return (els[id] ??= {
        options: Array.from({ length: 8 }, () => ({})),
        checked: id === "matchPiano",
        selectedIndex: id === "piece" ? 7 : 0,
        value: id === "bpm" ? 120 : 72,
        hidden: true,
        dataset: {},
        style: {},
        classList: {
          add() {},
          remove() {},
          toggle() {},
          contains() {
            return false;
          },
        },
        children: [],
        replaceChildren() {
          this.children = [];
        },
        add() {},
        append(x) {
          this.children.push(x);
        },
      });
    },
    createElement() {
      return { style: {}, classList: { add() {}, toggle() {} }, dataset: {} };
    },
  };
let localStorage = {
    getItem() {
      return null;
    },
  },
  addEventListener = () => {},
  Option = function () {},
  initBrowser = () => {},
  job;
let setTimeout = (fn) => (job = fn),
  clearTimeout = () => (job = null),
  attacks = [];
class AudioContext {
  currentTime = 0;
  resume() {
    return Promise.resolve();
  }
  close() {}
  unit() {
    let a = {
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
    };
    return {
      connect(x) {
        return x;
      },
      frequency: { ...a },
      gain: a,
      Q: {},
      stop() {},
      start(t) {
        attacks.push([this.type, this.frequency.value, t]);
      },
    };
  }
  createOscillator() {
    return this.unit();
  }
  createGain() {
    return this.unit();
  }
  createBiquadFilter() {
    return this.unit();
  }
}
eval(
  ["timing", "duet", "sax", "follow", "music", "band"]
    .map((n) => read(n + ".js"))
    .join("\n") +
    "\n" +
    inline +
    `
assert.equal($('violinLine').value,'Part 1')
let same={beats:1,notes:[{line:'Part 1 / staff 1 / voice 1',n:60},{line:'Part 2 / staff 1 / voice 1',n:60}]}
assert.deepEqual(splitDuet([same],'Part 1')[0].keys,[60])
playDuet();assert(duet);let audio=ctx;let start=duet.start;assert(start-audio.currentTime>=5,'5-second lead before the music')
audio.currentTime=start;job();hit(48,true);hit(64,true);assert.equal(duet.played,2)
for(let i=1;i<=160;i++){audio.currentTime=start+i*.05;job()}
let strings=attacks.filter(a=>a[0]==='sawtooth')
assert.equal(strings.length,16)
assert.equal(attacks.length,36)
assert.deepEqual(strings.map(a=>Math.round(69+12*Math.log2(a[1]/440))),duetDemo().map(e=>e.keys[0]))
assert.equal(duet,null)
for(let bpm of [30,60,90,150,200,240,15]){
 $('violinBpm').value=bpm;setViolinTempo();playDuet()
 let expected=60/Math.max(30,Math.min(200,bpm))
 assert.equal(duet.unit,expected)
 assert.equal(duet.pulse,expected)
 assert.equal(duet.targets[2].t,2*expected)
 assert.equal(ms(),500)
 let t=duet.start,base=attacks.length
 ctx.currentTime=t;job();ctx.currentTime=t+expected;job()
 let starts=attacks.slice(base).filter(e=>e[0]==='sawtooth')
 assert(Math.abs(starts[1][2]-starts[0][2]-expected)<.00001)
 stopPlay()
}
$('matchPiano').checked=true;$('bpm').value=84;syncViolinTempo()
assert.equal($('violinBpm').value,84)
console.log('Violin tempo, bounds, scheduled attacks, count-in, MIDI timing and piano sync passed')
console.log('Pass: 4 clicks, 16 violin notes with vibrato, no automatic piano, two matched MIDI notes, shared pitch split.')
`,
);
