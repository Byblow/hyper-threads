import { requireIdentity } from "../cursor/identity";

export async function requireViewer(request: Request) {
  if (process.env.DEMO_MODE === "true") {
    return {
      kind: "person" as const,
      userId: "user:demo",
      email: "demo@example.com",
      name: "Demo User",
      stage: "production" as const,
      simulated: true,
    };
  }
  return requireIdentity(request);
}
