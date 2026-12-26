export type DataStage = "production" | "preview";

export function dataStage(stage: string | undefined): DataStage {
  return stage === "preview" ? "preview" : "production";
}
