import type { ModelConfig } from "./types.ts";

/**
 * Reads BOARDROOM_PRICING_JSON values. Accepts `input_per_mtok`/`output_per_mtok` (the documented names)
 * or `input`/`output`. An entry without two non-negative numbers is left out, so the gateway reports
 * the price as missing instead of blocking every call with an invalid budget reservation.
 */
export function parsePricing(raw: unknown): ModelConfig["pricing"] {
  const out: ModelConfig["pricing"] = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [model, value] of Object.entries(raw as Record<string, unknown>)) {
    const v = (value ?? {}) as Record<string, unknown>;
    const input = v.input_per_mtok ?? v.input;
    const output = v.output_per_mtok ?? v.output;
    if (typeof input === "number" && typeof output === "number" && input >= 0 && output >= 0) out[model] = { input, output };
  }
  return out;
}
