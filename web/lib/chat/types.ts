import type { components } from "@/lib/api-types";

type Schemas = components["schemas"];

export type ChatSession = Schemas["ChatSession"];
export type ResourceCard = Schemas["ResourceCard"];
export type GenerateResponse = Schemas["GenerateResponse"];
export type GenerateRequest = Schemas["GenerateRequest"];
export type SendMessageRequest = Schemas["SendMessageRequest"];
export type JobStatus = Schemas["JobStatus"];

export type Mode = NonNullable<SendMessageRequest["modes"]>[number];
export type ResourceKind = ResourceCard["kind"];
export type ResourceState = ResourceCard["state"];

export type MessageRole = "user" | "assistant";
export type MessageStatus = "complete" | "stopped" | "failed";

// Rows read through Supabase RLS, already narrowed by rows.ts (never cast).
export type MessageRow = {
  id: string;
  seq: number;
  role: MessageRole;
  content: string;
  modes: Mode[];
  status: MessageStatus;
  clientMessageId: string;
  createdAt: string;
};

export type SessionRow = { id: string; title: string; createdAt: string; updatedAt: string };

export type ResourceRow = {
  id: string;
  kind: ResourceKind;
  refId: string | null;
  summary: Record<string, unknown>;
  state: ResourceState;
  createdAt: string;
};

export type GenerationStatus = "running" | "done" | "failed" | "stopped";
