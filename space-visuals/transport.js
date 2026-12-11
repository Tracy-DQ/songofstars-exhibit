'use strict';

const scanLookahead = .115;
const attackLead = .014;
const playbackGain = 1.8;

function layoutNotes(stars) {
  const notes = stars.map(({star, point: [x,y]}) => ({
    id: star.id, x, midi: pitch(y), kind: timbres.indexOf(star.timbre), large: star.size === 'large',
  })).sort((a,b) => a.x - b.x || a.id.localeCompare(b.id));
  let previous = -Infinity;
  for (const note of notes) {
    const target = note.x * period;
    // Spread nearby attacks by up to 90 ms while following the scan.
    note.offset = Math.min(period - .001, target + .09, Math.max(target, previous + .034));
    previous = note.offset;
  }
  for (const [index,note] of notes.entries()) {
    const next = notes[index + 1]?.offset ?? notes[0].offset + period;
    note.release = Math.min(.38,Math.max(0,next - note.offset - .55) * .65);
  }
  return notes;
}

async function decodeObservation(context, id) {
  const response = await fetch(`./observations/${id}.mp3`);
  if (!response.ok) throw new Error(`Unable to load observation audio: ${response.status}`);
  const buffer = await context.decodeAudioData(await response.arrayBuffer());
  let peak = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    if (id === 'vela') {
      // Blend the excerpt tail into the beginning for long scans.
      const overlap = Math.min(Math.round(buffer.sampleRate * .12), Math.floor(samples.length / 2));
      for (let i = 0; i < overlap; i++) {
        const tail = samples.length - overlap + i;
        const blend = i / overlap;
        samples[tail] = samples[tail] * (1 - blend) + samples[i] * blend;
      }
    }
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  }
  return {buffer, peak};
}

class ScanTransport {
  origin = 0;
  elapsed = 0;
  running = false;
  started = false;
  changing = false;
  revision = 0;
  notes = [];
  bodies = [];
  recordings = new Map();
  failedRecordings = new Set();
  pending = new Map();
  active = new Set();
  lastPlayed = new Map();
  dustEnabled = true;
  observationsEnabled = false;
  dustLevels = [0,0];

  constructor({observationIds, sampleDust, redraw, setStatus}) {
    this.observationIds = observationIds;
    this.sampleDust = sampleDust;
    this.redraw = redraw;
    this.setStatus = setStatus;
  }

  scene(stars, bodies, blockedNotes) {
    this.notes = layoutNotes(stars);
    this.bodies = bodies;
    if (!this.running) return;
    this.commit(this.sound.context.currentTime);
    for (const id of blockedNotes) {
      const pending = this.pending.get(id);
      if (pending) {
        pending.cancel();
        this.pending.delete(id);
      }
    }
    for (const item of this.active) {
      if (blockedNotes.has(item.id)) {
        item.cancel();
        this.active.delete(item);
      }
    }
    this.schedule();
  }

  position() {
    if (!this.started) return null;
    const elapsed = this.running ? Math.max(0,this.sound.context.currentTime - this.origin) : this.elapsed;
    return elapsed % period / period;
  }

  async play() {
    if (this.running || this.changing) return;
    this.changing = true;
    const revision = ++this.revision;
    try {
      this.sound ??= new Sound();
      await this.sound.context.resume();
      if (this.sound.context.state !== 'running') throw new Error('AudioContext is not running');
      if (revision !== this.revision || document.hidden) return;
      const now = this.sound.context.currentTime;
      this.sound.master.gain.setTargetAtTime(playbackGain,now,.012);
      this.origin = now + .055 - this.elapsed;
      this.running = this.started = true;
      if (this.observationsEnabled) void this.loadObservations();
      this.schedule();
      this.timer = window.setInterval(() => this.schedule(),25);
      this.setStatus('playing');
      this.redraw();
    } catch (error) {
      this.pause();
      this.setStatus('error');
      console.error(error);
    } finally {
      this.changing = false;
    }
  }

  commit(now) {
    for (const [id, item] of this.pending) {
      if (item.at > now) continue;
      this.pending.delete(id);
      this.lastPlayed.set(id,{loop:item.loop,time:item.time});
      this.active.add(item);
    }
    for (const item of this.active) {
      if ((item.voice?.end ?? item.end) <= now) this.active.delete(item);
    }
  }

  pause() {
    ++this.revision;
    if (!this.running) return;
    const now = this.sound.context.currentTime;
    this.commit(now);
    this.elapsed = Math.max(this.elapsed,now - this.origin);
    this.running = false;
    window.clearInterval(this.timer);
    for (const item of this.pending.values()) item.cancel();
    this.pending.clear();
    for (const item of this.active) item.cancel();
    for (const item of this.active) {
      if (item.voice && !item.fading) this.lastPlayed.delete(item.id);
    }
    this.active.clear();
    this.sound.cloudLevel(0,0);
    this.dustLevels = [0,0];
    this.sound.master.gain.setTargetAtTime(0,now,.026);
    this.setStatus('paused');
    this.redraw();
  }

  setDust(enabled) {
    this.dustEnabled = enabled;
    if (!enabled) {
      this.dustLevels = [0,0];
      this.sound?.cloudLevel(0,0);
    }
  }

  loadObservations() {
    const {context} = this.sound;
    for (const id of this.observationIds) {
      if (this.recordings.has(id)) continue;
      const request = decodeObservation(context,id).then(recording => {
        this.recordings.set(id,recording);
        this.failedRecordings.delete(id);
        if (this.observationsEnabled) {
          this.setStatus('observations-error',[...this.failedRecordings]);
          this.schedule();
        }
      }, error => {
        this.recordings.delete(id);
        this.failedRecordings.add(id);
        if (this.observationsEnabled) this.setStatus('observations-error',[...this.failedRecordings]);
        console.error(error);
      });
      this.recordings.set(id,request);
    }
  }

  setObservations(enabled) {
    this.observationsEnabled = enabled;
    if (!this.sound) return;
    if (enabled) {
      this.loadObservations();
      return;
    }
    this.setStatus('observations-error');
    for (const [id, item] of this.pending) {
      if (!item.voice) continue;
      item.cancel();
      this.pending.delete(id);
    }
    for (const item of this.active) {
      if (item.voice && !item.fading) {
        item.fading = true;
        this.lastPlayed.delete(item.id);
        item.cancel();
      }
    }
  }

  schedule() {
    if (!this.running) return;
    const now = this.sound.context.currentTime;
    this.commit(now);
    const elapsed = now - this.origin;
    const loop = Math.max(0,Math.floor(elapsed / period));
    const scan = Math.max(0,elapsed) % period / period;
    if (this.dustEnabled) {
      this.dustLevels = this.sampleDust(scan);
      this.sound.cloudLevel(...this.dustLevels);
    }
    for (const [id, last] of this.lastPlayed) {
      if (last.loop < loop - 1) this.lastPlayed.delete(id);
    }

    const upcoming = [];
    for (const note of this.notes) {
      const last = this.lastPlayed.get(note.id);
      const onset = nextOnset(note.offset / period,elapsed + attackLead,last?.loop ?? -1);
      if (onset.time - (last?.time ?? -Infinity) >= .32) upcoming.push({...note,...onset});
    }
    if (this.observationsEnabled) {
      for (const body of this.bodies) {
        const recording = this.recordings.get(body.id);
        if (!recording?.buffer) continue;
        const lastLoop = this.lastPlayed.get(body.id)?.loop ?? -1;
        const entry = (loop + body.left) * period;
        const exit = (loop + body.right) * period;
        const inside = lastLoop < loop && elapsed >= entry && elapsed + .16 < exit;
        const pending = this.pending.get(body.id);
        const onset = inside
          ? {loop,time:pending?.loop === loop ? pending.time : elapsed + attackLead + .004}
          : nextOnset(body.left,elapsed + attackLead,lastLoop);
        upcoming.push({...body,...onset,recording});
      }
    }

    const desired = new Map(upcoming.map(item => [item.id,item]));
    for (const [id, item] of this.pending) {
      const next = desired.get(id);
      if (item.at - now <= attackLead) continue;
      if (next && next.loop === item.loop && Math.abs(next.time - item.time) < .011 &&
          next.midi === item.midi && Math.abs((next.right ?? 0) - (item.right ?? 0)) < .012) continue;
      item.cancel();
      this.pending.delete(id);
    }
    for (const item of this.active) {
      if (!item.voice || item.fading) continue;
      const body = this.bodies.find(body => body.id === item.id);
      if (!body || scan < body.left - .055 || scan > body.right + .025) {
        item.fading = true;
        item.cancel();
      } else {
        item.voice.fit(this.origin + (item.loop + body.right) * period);
      }
    }

    for (const item of upcoming) {
      const {id,time,kind,midi,x,large,recording} = item;
      const at = this.origin + time;
      if (at > now + scanLookahead || this.pending.has(id)) continue;
      if (recording) {
        const end = this.origin + (item.loop + item.right) * period;
        const level = id === 'vela' ? 1.9 : .48;
        const voice = this.sound.track(recording.buffer,recording.peak,level,at,end,end - at);
        this.pending.set(id,{...item,at,voice,cancel:() => voice.cancel(.11)});
      } else {
        const duration = (large ? [1.14,.79,1.04] : [.77,.56,.81])[kind] + item.release;
        const strength = (large ? 1 : .82) * [1,.92,.83][kind];
        const cancel = this.sound.note(midi,kind,duration,at,strength,.36 * (x * 2 - 1));
        this.pending.set(id,{...item,at,duration,strength,end:at + duration,cancel});
      }
    }
  }
}
