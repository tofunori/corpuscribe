import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const resultSchema = z.object({ engine: z.literal("spacy"), engineVersion: z.string(), model: z.string(), modelVersion: z.string(), rulesVersion: z.string(), dependencyFingerprint: z.string().length(64),
  words: z.number().int().nonnegative(), adverbs: z.number().int().nonnegative(),
  sentences: z.array(z.object({ start: z.number().int().nonnegative(), end: z.number().int().nonnegative(), rootLemma: z.string(), passive: z.boolean(), clauseCandidates: z.number().int().nonnegative() })).max(10000), limitations: z.array(z.string()) });
export class LinguisticWorker {
  private child?: ChildProcessWithoutNullStreams;
  private pending = new Map<number, { resolve: (v: z.infer<typeof resultSchema>) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private sequence = 0;
  constructor(private python: string, private timeoutMs = 15000) {}
  analyze(text: string): Promise<z.infer<typeof resultSchema>> {
    if (!text.trim() || text.length > 30000) return Promise.reject(new Error("Provide 1–30000 characters to the syntax worker."));
    if (this.pending.size >= 8) return Promise.reject(new Error("Syntax worker busy; at most eight queued requests."));
    this.start(); const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.stop(new Error("Syntax worker timed out; next request can restart it.")), this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child!.stdin.write(JSON.stringify({ id, text }) + "\n", error => { if (error) this.stop(new Error("Syntax worker input failed.")); });
    });
  }
  close() { this.stop(new Error("Syntax worker closed.")); }
  private start() {
    if (this.child) return;
    const child = spawn(this.python, ["-u", fileURLToPath(new URL("../python/linguistics.py", import.meta.url))], { stdio: "pipe" });
    this.child = child; let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (this.child !== child) return;
      buffer += chunk;
      if (buffer.length > 2_000_000) { this.stop(new Error("Syntax worker output exceeded limit.")); return; }
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        try {
          const message = JSON.parse(line);
          if (message.startup_error) { this.stop(new Error("spaCy/model unavailable in configured Python; no download was attempted.")); return; }
          const pending = this.pending.get(message.id); if (!pending) continue;
          clearTimeout(pending.timer); this.pending.delete(message.id);
          if (message.error) pending.reject(new Error("Syntax worker analysis failed."));
          else { const result = resultSchema.safeParse(message.result); if (result.success) pending.resolve(result.data); else pending.reject(new Error("Invalid syntax response.")); }
        } catch { this.stop(new Error("Invalid syntax worker protocol.")); return; }
      }
    });
    child.stderr.resume(); // Never echo source, environment, traceback or secrets.
    child.on("error", () => { if (this.child === child) this.stop(new Error("Configured Python could not start.")); });
    child.on("exit", () => { if (this.child === child) this.stop(new Error("Syntax worker exited; next request can restart it.")); });
  }
  private stop(error: Error) {
    const child = this.child; this.child = undefined;
    if (child) child.kill();
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); }
    this.pending.clear();
  }
}
