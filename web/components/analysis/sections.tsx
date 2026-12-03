import { BoxError } from "@/components/dashboard/BoxState";
import { monthOptions, monthValue, resolveMonth } from "@/lib/analysis/heatmap";
import {
  loadEarliestActivityDate,
  loadLatestInsight,
  loadMonthActivity,
  loadRadar,
} from "@/lib/analysis/queries";
import { Heatmap } from "./Heatmap";
import { SkillRadar } from "./SkillRadar";
import { TutorInsightsCard } from "./TutorInsightsCard";

// Each card loads on its own, so one failed read shows an error in that card only (UX-3).
export async function RadarSection() {
  try {
    const { latest, baseline } = await loadRadar();
    return <SkillRadar latest={latest} baseline={baseline} />;
  } catch {
    return <BoxError title="Skill radar" />;
  }
}

export async function InsightsSection({ today }: { today: string }) {
  try {
    return <TutorInsightsCard insight={await loadLatestInsight()} today={today} />;
  } catch {
    return <BoxError title="Tutor Insights" tone="dark" />;
  }
}

export async function HeatmapSection({
  requested,
  today,
}: {
  requested: string | undefined;
  today: string;
}) {
  try {
    const earliest = await loadEarliestActivityDate();
    const { y, m } = resolveMonth(requested, today, earliest);
    const days = await loadMonthActivity(y, m);
    const current = resolveMonth(undefined, today, earliest);
    return (
      <Heatmap
        key={monthValue(y, m)}
        year={y}
        month={m}
        today={today}
        days={days}
        selectedMonth={monthValue(y, m)}
        currentMonth={monthValue(current.y, current.m)}
        options={monthOptions(today, earliest)}
      />
    );
  } catch {
    return <BoxError title="Learning activity" />;
  }
}
