import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";

/** May this portfolio use the server's shared keys? Fails closed. */
export async function trusted(admin: SupabaseClient, portfolioId: string): Promise<boolean> {
  return (await admin.rpc("core_is_trusted", { p_portfolio_id: portfolioId })).data === true;
}
