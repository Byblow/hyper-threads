import { attachmentFileUrl, isBotAvatarPath } from "./attachments";
import { localSql } from "./local-store";
import { supabaseConfigured, supabaseRest } from "./supabase";
import type { DataStage } from "./stage";
import type { BotProfile } from "./types";

export const DEFAULT_BOT_PROFILE: BotProfile = {
  botName: "Grok Bot",
  avatarUrl: "/bot-avatar-default.svg",
  updatedAt: null,
};

type BotProfileRow = {
  bot_name: string | null;
  avatar_path: string | null;
  updated_at: string | Date | null;
};

function liveStore(stage: DataStage): boolean {
  return supabaseConfigured() && stage === "production";
}

function mapProfile(row: BotProfileRow | null | undefined): BotProfile {
  const botName = row?.bot_name?.trim() || DEFAULT_BOT_PROFILE.botName;
  const avatarPath = row?.avatar_path?.trim() ?? "";
  const avatarUrl = isBotAvatarPath(avatarPath)
    ? attachmentFileUrl(avatarPath)
    : DEFAULT_BOT_PROFILE.avatarUrl;
  const updatedAt = row?.updated_at
    ? row.updated_at instanceof Date
      ? row.updated_at.toISOString()
      : new Date(row.updated_at).toISOString()
    : null;
  return { botName, avatarUrl, updatedAt };
}

export async function readBotProfile(stage: DataStage): Promise<BotProfile> {
  try {
    if (liveStore(stage)) {
      const rows = await supabaseRest<BotProfileRow[]>(
        "ht_bot_profile?id=eq.1&select=bot_name,avatar_path,updated_at&limit=1",
      );
      return mapProfile(rows[0]);
    }
    const rows = await localSql<BotProfileRow>(
      `select bot_name, avatar_path, updated_at from ht_bot_profile where id = 1 limit 1`,
    );
    return mapProfile(rows[0]);
  } catch {
    return DEFAULT_BOT_PROFILE;
  }
}
