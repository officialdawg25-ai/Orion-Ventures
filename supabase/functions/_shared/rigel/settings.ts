// Settings with safe defaults, so a fresh deployment works without copying public values by hand.
export const DEFAULT_APP_ORIGIN = "https://orion-ventures.officialdawg25.workers.dev";

export const appOrigin = () => Deno.env.get("APP_ORIGIN") || DEFAULT_APP_ORIGIN;

export function env(name: string): string | undefined {
  const value = Deno.env.get(name);
  if (value) return value;
  if (name === "RIGEL_PHONE_URL") {
    const url = Deno.env.get("SUPABASE_URL");
    return url ? `${url}/functions/v1/rigel-phone` : undefined;
  }
  return undefined;
}
