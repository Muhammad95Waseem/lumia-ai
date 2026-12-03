import { Chip } from "@/components/ui/Chip";
import { IconBook, IconCode, IconQuiz } from "@/components/ui/icons";
import { typeLabel } from "@/lib/courses/status";
import type { ActivityType } from "@/lib/courses/types";

export function ActivityTypeIcon({ type, size = 16 }: { type: ActivityType; size?: number }) {
  if (type === "reading") return <IconBook size={size} />;
  if (type === "coding") return <IconCode size={size} />;
  return <IconQuiz size={size} />;
}

/** Type chip: icon plus text, never colour alone. */
export function ActivityTypeChip({ type }: { type: ActivityType }) {
  return (
    <Chip tone={type === "reading" ? "sun" : "neutral"}>
      <ActivityTypeIcon type={type} size={14} /> {typeLabel(type)}
    </Chip>
  );
}
