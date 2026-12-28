import type { CatEvent } from "./brain.ts";
import type { Voice } from "./coats.ts";

/** Toàn bộ âm thanh được tổng hợp bằng WebAudio, không dùng file ghi âm nào. */
export class Sounds {
  volume = 0.4;
  enabled = true;
  voice: Voice = "meow";
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  play(event: CatEvent) {
    if (!this.enabled || this.volume <= 0) return;
    const ctx = this.open();
    if (!ctx) return;
    const t = ctx.currentTime + 0.01;
    switch (event) {
      case "swat": return this.whoosh(t, 0.09, 1900, 0.16);
      case "pounce": return this.whoosh(t, 0.2, 1100, 0.24);
      case "tap": return this.whoosh(t, 0.03, 2600, 0.05);
      case "kick": return this.thump(t, 230, 0.12, 0.3);
      case "thud": return this.thump(t, 120, 0.2, 0.6);
      case "meow": return this.speak(t, 1, 0.35);
      case "wake": return this.speak(t, 0.45, 0.2);
      case "yawn": return this.meow(t + 0.35, 430, 0.8, 0.12);
      case "purr": return this.purr(t, 2.3);
      case "dizzy": return this.wobble(t, 1.1);
    }
  }

  private open() {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
      } catch {
        this.enabled = false; // máy không có thiết bị âm thanh
        return null;
      }
      this.out = this.ctx.createGain();
      this.out.connect(this.ctx.destination);
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 3, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    this.out!.gain.value = this.volume;
    return this.ctx;
  }

  private envelope(t: number, attack: number, length: number, peak: number) {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    g.connect(this.out!);
    return g;
  }

  private filteredNoise(t: number, length: number, type: BiquadFilterType, hz: number, q: number) {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx!.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    filter.Q.value = q;
    src.connect(filter);
    src.start(t, Math.random() * 0.4, length);
    return filter;
  }

  private whoosh(t: number, length: number, hz: number, peak: number) {
    const f = this.filteredNoise(t, length, "bandpass", hz, 1.4);
    f.frequency.exponentialRampToValueAtTime(hz * 0.4, t + length);
    f.connect(this.envelope(t, length * 0.3, length, peak));
  }

  private thump(t: number, hz: number, length: number, peak: number) {
    const osc = this.ctx!.createOscillator();
    osc.frequency.setValueAtTime(hz, t);
    osc.frequency.exponentialRampToValueAtTime(hz * 0.4, t + length);
    osc.connect(this.envelope(t, 0.005, length, peak));
    osc.start(t);
    osc.stop(t + length);
  }

  private meow(t: number, hz: number, length: number, peak: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    const f = hz * (0.94 + Math.random() * 0.12);
    osc.frequency.setValueAtTime(f * 0.75, t);
    osc.frequency.linearRampToValueAtTime(f * 1.12, t + length * 0.3);
    osc.frequency.linearRampToValueAtTime(f * 0.68, t + length);
    // Hai cộng hưởng trượt từ "m-i" sang "a-o"
    const env = this.envelope(t, length * 0.15, length, peak);
    for (const [from, peakHz, to, q] of [[500, 1250, 650, 4], [2100, 2700, 1300, 7]] as const) {
      const formant = ctx.createBiquadFilter();
      formant.type = "bandpass";
      formant.Q.value = q;
      formant.frequency.setValueAtTime(from, t);
      formant.frequency.linearRampToValueAtTime(peakHz, t + length * 0.4);
      formant.frequency.linearRampToValueAtTime(to, t + length);
      osc.connect(formant).connect(env);
    }
    osc.start(t);
    osc.stop(t + length);
  }

  /** Tiếng kêu theo loài. `size` 1 = kêu to đủ câu, nhỏ hơn = ừ hử một tiếng. */
  private speak(t: number, size: number, peak: number) {
    switch (this.voice) {
      case "meow": return this.meow(t, size < 1 ? 760 : 620, 0.55 * size, peak);
      case "bleat": return this.meow(t, 340, 0.5 * size, peak);
      case "yip": return this.meow(t, 980, 0.24 * size + 0.05, peak);
      case "bark":
        for (let i = 0; i < (size < 1 ? 1 : 2); i++) {
          this.meow(t + i * 0.24, 300, 0.15, peak * 1.3);
          this.whoosh(t + i * 0.24, 0.1, 900, peak * 0.7);
        }
        return;
      case "squeak":
        for (let i = 0; i < (size < 1 ? 1 : 3); i++) this.chirp(t + i * 0.11, peak * 0.4);
        return;
    }
  }

  private chirp(t: number, peak: number) {
    const osc = this.ctx!.createOscillator();
    osc.frequency.setValueAtTime(2100, t);
    osc.frequency.exponentialRampToValueAtTime(3100, t + 0.04);
    osc.frequency.exponentialRampToValueAtTime(2300, t + 0.08);
    osc.connect(this.envelope(t, 0.012, 0.085, peak));
    osc.start(t);
    osc.stop(t + 0.09);
  }

  private purr(t: number, length: number) {
    const ctx = this.ctx!;
    const f = this.filteredNoise(t, length, "lowpass", 260, 2);
    const pulse = ctx.createGain();
    pulse.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.type = "triangle";
    lfo.frequency.value = 24;
    const depth = ctx.createGain();
    depth.gain.value = 0.5;
    lfo.connect(depth).connect(pulse.gain);
    f.connect(pulse).connect(this.envelope(t, 0.3, length, 0.9));
    lfo.start(t);
    lfo.stop(t + length);
  }

  private wobble(t: number, length: number) {
    const osc = this.ctx!.createOscillator();
    osc.type = "triangle";
    for (let i = 0; i <= 12; i++) {
      osc.frequency.linearRampToValueAtTime((i % 2 ? 640 : 460) - i * 20, t + (i / 12) * length);
    }
    osc.connect(this.envelope(t, 0.05, length, 0.12));
    osc.start(t);
    osc.stop(t + length);
  }
}
