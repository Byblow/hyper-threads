export const FOCUS_STATUSES = [
  "idle",
  "working",
  "ready",
  "needs_decision",
  "merged",
] as const;

export type FocusStatus = (typeof FOCUS_STATUSES)[number];
export type MessageSender = "user" | "bot";
export type QuickReplyStyle = "primary" | "default";

export type QuickReply = {
  label: string;
  value: string;
  style: QuickReplyStyle;
};

export type FocusThread = {
  id: string;
  number: number;
  title: string;
  branch: string;
  status: FocusStatus;
  previewUrl: string | null;
  agentUrl: string | null;
  commitSha: string | null;
  filesChanged: number | null;
  hasUnreadPulse: boolean;
  awaitingDecision: boolean;
  buildRunning: boolean;
  buildStartedAt: string | null;
  botWorkingUntil: string | null;
  botWorkingNote: string | null;
  latestSender: MessageSender | null;
  latestMessageAt: string | null;
  tracking: { updatedAt: string; seenAt: string | null } | null;
  archived: boolean;
  lastViewedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  focusId: string;
  sender: MessageSender;
  content: string;
  images: string[];
  commitSha: string | null;
  previewUrl: string | null;
  createdAt: string;
  clientMessageId?: string | null;
  delivery?: "sending" | "sent";
  quickReplies: QuickReply[];
};

export type BotProfile = {
  botName: string;
  avatarUrl: string;
  updatedAt: string | null;
};

export type FocusListResponse = {
  threads: FocusThread[];
  webhookLinked: boolean;
  sampleData: boolean;
  botProfile: BotProfile;
};

export type FocusDetailResponse = {
  thread: FocusThread;
  messages: ChatMessage[];
  messageCount: number;
  webhookLinked: boolean;
  sampleData: boolean;
};
