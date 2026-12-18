import { existsSync, readFileSync, statSync, realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const absolute = z.string().refine(isAbsolute, "Use absolute paths in runtime configuration.");
const schema = z.object({ version: z.literal(1), database: absolute, python: absolute.optional(), styleProfile: absolute.optional(), sectionCorpus: absolute.optional(), corrections: absolute.optional(), decisionFlow: absolute.optional(), natureProfile: absolute.optional(), preferences: absolute.optional() }).strict();
export function localRuntime(database: string, path = fileURLToPath(new URL("../data/runtime.json", import.meta.url))) {
  if (!existsSync(path)) return null;
  if (statSync(path).size > 10000) throw new Error("Local runtime configuration exceeds size limit.");
  const value = schema.parse(JSON.parse(readFileSync(path, "utf8")));
  if (!existsSync(value.database)) return null;
  // A local profile must never silently attach to a different client's database.
  if (realpathSync(database) !== realpathSync(value.database)) return null;
  return value;
}
