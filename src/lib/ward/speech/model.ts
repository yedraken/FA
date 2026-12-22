// Runs the offline voice (Supertonic 2, 8-bit) with ONNX Runtime. Text goes in as plain characters, so there is no
// pronunciation dictionary to ship. Used by the voice worker, and directly by the tests.

import type * as Ort from "onnxruntime-web";
import files from "./model-files.json";
import { RATE } from "./dsp";
import type { Persona } from "./casting";

const CHUNK = 512 * 6;
const LATENT = 24 * 6;
const TTL = 50 * 256;
const DP = 8 * 16;
const SPEAKERS = 10;

export const MODEL_FILES: { name: string; bytes: number }[] = files.files;
export const MODEL_VERSION: string = files.version;

type Sessions = Record<"duration_predictor" | "text_encoder" | "vector_estimator" | "vocoder", Ort.InferenceSession>;

export class VoiceModel {
  private constructor(
    private ort: typeof Ort,
    private s: Sessions,
    private chars: Int32Array,
    private styles: Float32Array,
  ) {}

  static async load(ort: typeof Ort, read: (name: string) => Promise<ArrayBuffer>): Promise<VoiceModel> {
    const open = async (name: string) => ort.InferenceSession.create(new Uint8Array(await read(`${name}.int8.onnx`)), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    // One at a time: a phone shouldn't have to hold every file and every session's working memory at once.
    const s = {
      duration_predictor: await open("duration_predictor"),
      text_encoder: await open("text_encoder"),
      vector_estimator: await open("vector_estimator"),
      vocoder: await open("vocoder"),
    };
    // voice.bin: six 64-bit sizes, then the ten speakers' style tables
    return new VoiceModel(ort, s, new Int32Array(await read("unicode_indexer.bin")), new Float32Array(await read("voice.bin"), 48));
  }

  private ids(text: string): BigInt64Array {
    const clean = text.normalize("NFKD").replace(/[‘’´`]/g, "'").replace(/[–—‑]/g, "-").replace(/\s+/g, " ").trim();
    const full = `<en>${/[.!?,;:'")]$/.test(clean) ? clean : `${clean}.`}</en>`;
    const out: bigint[] = [];
    for (const c of full) {
      const id = c.length === 1 ? this.chars[c.charCodeAt(0)] : -1;
      if (id >= 0) out.push(BigInt(id));
    }
    return BigInt64Array.from(out);
  }

  private style([a, b, mix]: Persona["blend"]): { ttl: Float32Array; dp: Float32Array } {
    const take = (at: number, n: number) => Float32Array.from({ length: n }, (_, i) => this.styles[at + a * n + i] * mix + this.styles[at + b * n + i] * (1 - mix));
    return { ttl: take(0, TTL), dp: take(TTL * SPEAKERS, DP) };
  }

  /** One phrase of speech. More steps sound cleaner and take longer. */
  async speak(text: string, blend: Persona["blend"], speed: number, steps: number, random: () => number = Math.random): Promise<Float32Array> {
    const { Tensor } = this.ort;
    const ids = this.ids(text);
    const n = ids.length;
    const { ttl, dp } = this.style(blend);
    const text_ids = new Tensor("int64", ids, [1, n]);
    const text_mask = new Tensor("float32", new Float32Array(n).fill(1), [1, 1, n]);
    const style_ttl = new Tensor("float32", ttl, [1, 50, 256]);
    const d = await this.s.duration_predictor.run({ text_ids, style_dp: new Tensor("float32", dp, [1, 8, 16]), text_mask });
    const seconds = Math.min(30, (d.duration.data as Float32Array)[0] / Math.max(0.5, Math.min(2.2, speed)));
    const { text_emb } = await this.s.text_encoder.run({ text_ids, style_ttl, text_mask });
    const len = Math.max(1, Math.ceil((seconds * RATE) / CHUNK));
    let x = new Float32Array(LATENT * len);
    for (let i = 0; i < x.length; i++) x[i] = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    const latent_mask = new Tensor("float32", new Float32Array(len).fill(1), [1, 1, len]);
    const total_step = new Tensor("float32", [steps], [1]);
    for (let step = 0; step < steps; step++) {
      const r = await this.s.vector_estimator.run({ noisy_latent: new Tensor("float32", x, [1, LATENT, len]), text_emb, style_ttl, text_mask, latent_mask, current_step: new Tensor("float32", [step], [1]), total_step });
      x = r.denoised_latent.data as Float32Array<ArrayBuffer>;
    }
    const { wav_tts } = await this.s.vocoder.run({ latent: new Tensor("float32", x, [1, LATENT, len]) });
    return (wav_tts.data as Float32Array).slice(0, Math.round(seconds * RATE));
  }
}
