/**
 * Public Supabase settings. Read lazily so `next build` works without them,
 * but fail loudly at runtime with an actionable message.
 *
 * NEXT_PUBLIC_* must be referenced literally for Next.js to inline them
 * into the browser bundle.
 */
export function getSupabaseEnv(): { url: string; anonKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL と NEXT_PUBLIC_SUPABASE_ANON_KEY を .env.local に設定してください。",
    );
  }
  return { url, anonKey };
}
