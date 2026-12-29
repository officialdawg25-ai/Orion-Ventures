import { describe, expect, it } from "vitest";
import { parsePricing } from "../../supabase/functions/_shared/boardroom/pricing.ts";

describe("model pricing configuration", () => {
  it("accepts the documented names and the short ones", () => {
    expect(parsePricing({ a: { input_per_mtok: 3, output_per_mtok: 15 }, b: { input: 1, output: 2 } }))
      .toEqual({ a: { input: 3, output: 15 }, b: { input: 1, output: 2 } });
  });
  it("leaves out entries that would make an invalid reservation", () => {
    expect(parsePricing({ a: {}, b: { input: "3", output: 1 }, c: { input: -1, output: 1 }, d: null })).toEqual({});
  });
});
