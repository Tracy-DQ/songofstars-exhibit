// Adapted from the project Web Audio implementation in music.ts.
const period = 12;
const scale = [
    48,
    50,
    52,
    55,
    57,
    60,
    62,
    64,
    67,
    69,
    72,
    74,
    76,
    79,
    81,
    84
];
const clamp = (value)=>Math.max(0, Math.min(1, value));
function pitch(y) {
    const target = 76 - 24 * clamp(y);
    return scale.reduce((nearest, note)=>Math.abs(note - target) < Math.abs(nearest - target) ? note : nearest);
}
function nextOnset(x, elapsed, lastLoop) {
    const offset = Math.min(Math.round(clamp(x) * period / .25) * .25, period - .25);
    const loop = Math.max(0, lastLoop + 1, Math.ceil((elapsed - offset) / period));
    return {
        loop,
        time: loop * period + offset
    };
}
const noteAttacks = [.045,.035,.09];
const notePartialLevels = [[.030,.006,.002],[.027,.007,.002],[.029,.006,.002]];

function noteEnvelope(kind, duration, age, strength) {
    if (age <= 0 || age >= duration) return 0;
    const attack = noteAttacks[kind];
    let power = 0;
    for (const [i, level] of notePartialLevels[kind].entries()) {
        const peak = level * strength;
        const end = duration * (i ? .65 : 1);
        const gain = age < attack ? peak * age / attack : age < end
            ? peak * (.0001 / peak) ** ((age - attack) / (end - attack)) : .0001;
        power += gain * gain / 2;
    }
    return Math.sqrt(power);
}

class Sound {
    context = new AudioContext();
    dry = this.context.createGain();
    wet = this.context.createConvolver();
    output = this.context.createDynamicsCompressor();
    master = this.context.createGain();
    constructor(){
        const { context, dry, wet, output } = this;
        const length = Math.floor(context.sampleRate * 0.8);
        const impulse = context.createBuffer(2, length, context.sampleRate);
        for(let channel = 0; channel < 2; channel++){
            const samples = impulse.getChannelData(channel);
            for(let i = 0; i < length; i++){
                samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 4;
            }
        }
        wet.buffer = impulse;
        const mix = context.createGain();
        mix.gain.value = 0.16;
        wet.connect(mix).connect(output);
        dry.connect(output).connect(this.master).connect(context.destination);
        output.threshold.value = -15;
        output.ratio.value = 8;
    }
    cloudGains;
    cloudLevel(xray, infrared) {
        const { context } = this;
        if (!this.cloudGains && xray === 0 && infrared === 0) return;
        this.cloudGains ??= [
            0,
            1
        ].map((band)=>{
            const gain = context.createGain();
            gain.gain.value = 0;
            gain.connect(this.output);
            const frequencies = band === 0 ? [
                261.63,
                392,
                523.25
            ] : [
                65.406,
                98,
                130.81
            ];
            for (const [i, frequency] of frequencies.entries()){
                const tone = context.createOscillator();
                const partial = context.createGain();
                tone.type = band === 1 && i === 0 ? 'triangle' : 'sine';
                tone.frequency.value = frequency;
                tone.detune.value = i === 1 ? -3 : 0;
                partial.gain.value = [
                    1,
                    .30,
                    .12
                ][i];
                tone.connect(partial).connect(gain);
                tone.start();
            }
            return gain;
        });
        this.cloudGains[0].gain.setTargetAtTime(xray * .020, context.currentTime, .15);
        this.cloudGains[1].gain.setTargetAtTime(infrared * .028, context.currentTime, .19);
    }
    track(buffer, peak, level, at, exit, spanDuration) {
        const { context } = this;
        const source = context.createBufferSource();
        const fade = context.createGain();
        const volume = context.createGain();
        source.buffer = buffer;
        source.loop = true;
        source.loopStart = .12;
        const meter = context.createAnalyser();
        meter.fftSize = 1024;
        meter.smoothingTimeConstant = .76;
        const spectrum = new Float32Array(meter.frequencyBinCount);
        const samples = new Float32Array(meter.fftSize);
        source.connect(fade).connect(volume).connect(meter).connect(this.output);
        const volumeFor = (value)=>value * 0.11 / Math.max(peak, 0.1);
        volume.gain.value = volumeFor(level);
        const boundedRate = (rate)=>Math.max(0.85, Math.min(1.25, rate));
        const rateFor = (duration)=>boundedRate(1 / Math.sqrt(duration));
        let rate = rateFor(spanDuration);
        let end = at;
        let fadeOut = at;
        let exitLimit = exit;
        const attack = Math.min(1, (exit - at) * .25);
        fade.gain.setValueAtTime(0, at);
        fade.gain.linearRampToValueAtTime(1, at + attack);
        source.playbackRate.setValueAtTime(rate, at);
        source.start(at);
        source.onended = ()=>meter.disconnect();
        function setEnd(time, limit) {
            end = limit;
            fadeOut = Math.min(end, Math.max(time, at + attack, end - Math.min(1, (end - at) * .25)));
            if (fadeOut > time + 0.001) fade.gain.linearRampToValueAtTime(1, fadeOut);
            fade.gain.linearRampToValueAtTime(0, end);
            source.stop(end);
        }
        function holdFade(time) {
            const level = time < at + attack ? (time - at) / attack : time > fadeOut ? (end - time) / (end - fadeOut) : 1;
            if (typeof fade.gain.cancelAndHoldAtTime === 'function') {
                fade.gain.cancelAndHoldAtTime(time);
            } else {
                fade.gain.cancelScheduledValues(time);
                fade.gain.setValueAtTime(level, time);
            }
        }
        setEnd(at, exit);
        return {
            get end () {
                return end;
            },
            fit (limit) {
                const now = context.currentTime;
                if (now < at || now >= end || limit <= now || Math.abs(limit - exitLimit) < 0.001) return;
                exitLimit = limit;
                rate = rateFor(limit - at);
                source.playbackRate.setValueAtTime(rate, now);
                holdFade(now);
                setEnd(now, limit);
            },
            level () {
                meter.getFloatTimeDomainData(samples);
                let sum = 0;
                for (const sample of samples)sum += sample * sample;
                return Math.sqrt(sum / samples.length);
            },
            dominantFrequency () {
                meter.getFloatFrequencyData(spectrum);
                const binWidth = context.sampleRate / meter.fftSize;
                const first = Math.max(1, Math.ceil(65 / binWidth));
                const last = Math.min(spectrum.length - 2, Math.floor(4200 / binWidth));
                let strongest = first;
                for (let i = first + 1; i <= last; i++) {
                    if (spectrum[i] > spectrum[strongest]) strongest = i;
                }
                const peak = spectrum[strongest];
                if (peak <= -92) return 0;
                const before = spectrum[strongest - 1];
                const after = spectrum[strongest + 1];
                const curve = before - 2 * peak + after;
                const offset = Number.isFinite(curve) && curve < 0
                    ? Math.max(-.5, Math.min(.5, .5 * (before - after) / curve)) : 0;
                return (strongest + offset) * binWidth;
            },
            setLevel (value) {
                volume.gain.setTargetAtTime(volumeFor(value), context.currentTime, 0.025);
            },
            cancel (fadeSeconds = .04) {
                const now = context.currentTime;
                if (now >= end) return;
                if (now < at) {
                    end = now;
                    source.stop(now);
                    volume.disconnect();
                    return;
                }
                holdFade(now);
                end = Math.min(now + fadeSeconds, end);
                fadeOut = now;
                fade.gain.linearRampToValueAtTime(0, end);
                source.stop(end);
            }
        };
    }
    note(midi, kind, duration, at, strength = 1, pan = 0) {
        const { context } = this;
        const voice = context.createGain();
        const position = context.createStereoPanner();
        position.pan.value = pan;
        voice.connect(position);
        position.connect(this.dry);
        position.connect(this.wet);
        const frequency = 440 * 2 ** ((midi - 69) / 12);
        const end = at + duration;
        const partials = [
            [
                1,
                2,
                4
            ],
            [
                1,
                2,
                3
            ],
            [
                1,
                2,
                4
            ]
        ][kind];
        const levels = notePartialLevels[kind];
        const oscillators = partials.map((ratio, index)=>{
            const oscillator = context.createOscillator();
            const envelope = context.createGain();
            oscillator.frequency.value = frequency * ratio;
            oscillator.type = kind === 1 && index === 0 ? 'triangle' : 'sine';
            if (kind === 2 && index > 0) {
                oscillator.frequency.setValueAtTime(frequency * ratio * 1.006, at);
                oscillator.frequency.exponentialRampToValueAtTime(frequency * ratio, end);
            }
            envelope.gain.setValueAtTime(0, at);
            const attack = at + noteAttacks[kind];
            envelope.gain.linearRampToValueAtTime(levels[index] * strength, attack);
            envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration * (index ? 0.65 : 1));
            oscillator.connect(envelope).connect(voice);
            oscillator.start(at);
            oscillator.stop(end);
            return oscillator;
        });
        oscillators[0].onended = () => {
            voice.disconnect();
            position.disconnect();
        };
        return ()=>{
            const now = context.currentTime;
            if (now >= end) return;
            if (now < at) {
                for (const oscillator of oscillators)oscillator.stop(now);
                voice.disconnect();
                return;
            }
            const stop = Math.min(now + 0.035, end);
            voice.gain.setValueAtTime(1, now);
            voice.gain.linearRampToValueAtTime(0, stop);
            for (const oscillator of oscillators)oscillator.stop(stop);
        };
    }
}
