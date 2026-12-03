"use client";
import { IconPlus } from "@/components/ui/icons";
import { useDashboardUi } from "@/lib/dashboard/store";
import { AccentButton } from "./AccentButton";

export function AddReminderButton({ deadline }: { deadline?: string }) {
  const openAdd = useDashboardUi((state) => state.openAddReminder);
  return (
    <AccentButton onClick={() => openAdd(deadline)} leftIcon={<IconPlus size={16} />}>
      Add Reminder
    </AccentButton>
  );
}
