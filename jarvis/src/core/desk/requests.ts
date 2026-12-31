import { z } from "zod";
import { BUSINESSES } from "./businesses";
import { MODES, TOPICS } from "./types";
/** Everything the interface may ask of the desk. Checked again on the other side. */
export const DeskRequest = z.discriminatedUnion("t", [
  z.object({ t: z.literal("show"), businesses: z.array(z.enum(BUSINESSES.map((b) => b.code) as [string, ...string[]])).min(1).max(8), topic: z.enum(TOPICS), days: z.number().int().min(1).max(90).optional(), mode: z.enum(MODES).optional() }),
  z.object({ t: z.enum(["select", "close"]), id: z.string().max(20) }), z.object({ t: z.enum(["clear", "sync"]) }), z.object({ t: z.literal("visible"), on: z.boolean() }),
]);
export type DeskRequest = z.infer<typeof DeskRequest>;
