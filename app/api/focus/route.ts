import { requireViewer } from "@/lib/auth";
import { readBotProfile } from "@/lib/bot-profile";
import { createThread, listThreads, usingSampleStore } from "@/lib/focus";
import { dataStage } from "@/lib/stage";
import { webhookLinked } from "@/lib/webhook";
import { errorJson, json } from "@/lib/validate";

export async function GET(request: Request) {
  const identity = await requireViewer(request);
  if (identity instanceof Response) return identity;
  const stage = dataStage(identity.stage);
  try {
    const [threads, botProfile] = await Promise.all([listThreads(stage), readBotProfile(stage)]);
    return json({
      threads,
      webhookLinked: webhookLinked(),
      sampleData: usingSampleStore(stage),
      botProfile,
    });
  } catch {
    return errorJson("Could not load Focus columns", 502);
  }
}

export async function POST(request: Request) {
  const identity = await requireViewer(request);
  if (identity instanceof Response) return identity;
  try {
    const thread = await createThread(dataStage(identity.stage));
    return json({ thread }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not add a Focus column";
    const status =
      message === "Focus limit reached" ? 409 : message === "Focus store is read-only" ? 503 : 500;
    return errorJson(message, status);
  }
}
