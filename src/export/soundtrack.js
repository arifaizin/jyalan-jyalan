const SAMPLE_RATE = 48000;
const BEAT = 60 / 104;
const BAR = BEAT * 4;
const VOLUME = 1.6;
// Dmaj9, Bm7, Gmaj9, A9sus as MIDI notes: [bass, ...chord]
const CHORDS = [
  [38, 62, 66, 69, 73, 76],
  [35, 59, 62, 66, 69, 74],
  [43, 59, 62, 66, 69, 74],
  [45, 57, 62, 64, 69, 76],
];
const ARPEGGIO = [0, 2, 4, 1, 3, 2, 4, 3];

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/**
 * Composes the music and sound effects in code, timed to the journey. Nothing is sampled, so
 * there is no third-party audio to license.
 * @returns {Promise<AudioBuffer>}
 */
export async function renderSoundtrack(journey) {
  const { durationSec, tStart, tEnd, introHold, zoomSec, longMoves } = journey;
  const ctx = new OfflineAudioContext(2, Math.ceil(durationSec * SAMPLE_RATE), SAMPLE_RATE);

  const master = ctx.createGain();
  master.connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(VOLUME, 0.25);
  master.gain.setValueAtTime(VOLUME, durationSec - 1);
  master.gain.linearRampToValueAtTime(0, durationSec);

  const music = ctx.createGain();
  music.gain.value = 0.75;
  music.connect(master);

  const echo = ctx.createDelay(1);
  const feedback = ctx.createGain();
  echo.delayTime.value = BEAT * 0.75;
  feedback.gain.value = 0.32;
  echo.connect(feedback).connect(echo);
  echo.connect(music);

  const noise = ctx.createBuffer(1, SAMPLE_RATE * 2, SAMPLE_RATE);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;

  function tone(type, freq, at, { peak, attack, decay, outputs }) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime(peak, at + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    osc.connect(env);
    for (const out of outputs) env.connect(out);
    osc.start(at);
    osc.stop(at + attack + decay + 0.02);
    return osc;
  }

  function noiseSweep(type, at, length, fromHz, toHz, peak, out) {
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();
    src.buffer = noise;
    src.loop = true;
    filter.type = type;
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(fromHz, at);
    filter.frequency.exponentialRampToValueAtTime(toHz, at + length);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(peak, at + length * 0.45);
    env.gain.exponentialRampToValueAtTime(0.0001, at + length);
    src.connect(filter).connect(env).connect(out);
    src.start(at);
    src.stop(at + length);
  }

  const padFilter = ctx.createBiquadFilter();
  padFilter.type = 'lowpass';
  padFilter.frequency.setValueAtTime(500, 0);
  padFilter.frequency.linearRampToValueAtTime(1500, tStart + 2);
  padFilter.connect(music);

  // Music: the pad plays throughout; arpeggio, bass and drums only while travelling.
  for (let bar = 0; bar * BAR < durationSec; bar += 1) {
    const barAt = bar * BAR;
    const [bass, ...notes] = CHORDS[bar % CHORDS.length];
    for (const n of notes) {
      tone('triangle', hz(n), barAt, { peak: 0.055, attack: 0.35, decay: BAR, outputs: [padFilter] });
      tone('sawtooth', hz(n) * 1.004, barAt, { peak: 0.016, attack: 0.5, decay: BAR, outputs: [padFilter] });
    }
    for (let step = 0; step < 8; step += 1) {
      const at = barAt + (step * BEAT) / 2;
      if (at < tStart || at >= tEnd) continue;
      const pluck = hz(notes[ARPEGGIO[step]] + 12);
      tone('triangle', pluck, at, { peak: 0.1, attack: 0.004, decay: 0.28, outputs: [music, echo] });
      if (step % 2 === 0) {
        const kick = tone('sine', 120, at, { peak: 0.42, attack: 0.002, decay: 0.2, outputs: [music] });
        kick.frequency.exponentialRampToValueAtTime(44, at + 0.09);
      } else {
        noiseSweep('highpass', at, 0.06, 7000, 9000, 0.05, music);
      }
      if (step === 0 || step === 3 || step === 6) {
        tone('triangle', hz(bass), at, { peak: 0.22, attack: 0.008, decay: 0.42, outputs: [music] });
      }
    }
  }

  // Effects: whoosh on camera moves and long trips, chime on arrival.
  const whoosh = (at, length, peak) => noiseSweep('bandpass', at, length, 350, 2400, peak, master);
  const chime = (at, notes, peak) =>
    notes.forEach((n, i) =>
      tone('sine', hz(n), at + i * 0.07, { peak, attack: 0.004, decay: 0.9, outputs: [master, echo] })
    );
  whoosh(introHold, zoomSec + 0.2, 0.3);
  whoosh(tEnd, zoomSec + 0.2, 0.3);
  for (const move of longMoves) {
    whoosh(move.from, Math.max(0.5, move.to - move.from), 0.16);
    chime(move.to, [81, 86], 0.07);
  }
  chime(tEnd + zoomSec, [74, 78, 81, 86], 0.12);

  return ctx.startRendering();
}
