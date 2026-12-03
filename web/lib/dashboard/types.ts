import type { components } from "@/lib/api-types";

type Schemas = components["schemas"];

export type ReminderType = Schemas["ReminderCreate"]["type"];
export type TopicStatus = Schemas["TopicView"]["status"];

// Row shapes read through RLS live here only.
export type Reminder = {
  id: string;
  type: ReminderType;
  title: string;
  assignedDate: string; // YYYY-MM-DD, a calendar date, never timezone-converted
  deadline: string;
  subjectId: string | null;
  completed: boolean;
};

export type Topic = { id: string; subjectId: string; name: string; status: TopicStatus };

export type Subject = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  topics: Topic[];
};

export type Evidence = {
  topicId: string;
  weight: number;
  confidence: number;
  basis: string;
  level: string | null;
  title: string | null;
  occurredAt: string | null;
  assessmentPct: number | null;
};

export type MatchingState = { pending: number; dead: number };

export type ReminderStatus = "upcoming" | "overdue" | "completed";
export type ReminderFilters = { subject: string; type: "all" | ReminderType; search: string };
