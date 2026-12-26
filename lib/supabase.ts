import { safeHttpUrl } from "./validate";

export type SupabaseConfig = {
  url: string;
  key: string;
};

export function isDemoMode(): boolean {
  return process.env.DEMO_MODE?.trim().toLowerCase() === "true";
}

export function supabaseConfig(): SupabaseConfig | null {
  if (isDemoMode()) return null;
  const rawUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const url = safeHttpUrl(rawUrl);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!url || !key) return null;
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") return null;
  return { url: parsed.origin, key };
}

export function supabaseConfigured(): boolean {
  return supabaseConfig() !== null;
}

export async function supabaseRest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const config = supabaseConfig();
  if (!config) throw new Error("Supabase is not configured");
  const headers = new Headers(init.headers);
  headers.set("apikey", config.key);
  headers.set("authorization", `Bearer ${config.key}`);
  headers.set("content-type", "application/json");
  if (!headers.has("prefer")) headers.set("prefer", "return=representation");

  const response = await fetch(`${config.url}/rest/v1/${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error("Could not reach the Focus store");
  }
  if (response.status === 204) return [] as T;
  const text = await response.text();
  if (!text) return [] as T;
  return JSON.parse(text) as T;
}
