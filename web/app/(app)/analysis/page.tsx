import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/Skeleton";
import { HeatmapSection, InsightsSection, RadarSection } from "@/components/analysis/sections";
import { requireUser } from "@/lib/session";
import { todayIn } from "@/lib/dashboard/dates";
import styles from "@/components/analysis/analysis.module.css";

export const metadata: Metadata = { title: "Analysis · Lumia AI" };

export default async function AnalysisPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  const user = await requireUser();
  const today = todayIn(user.timezone); // local_date values are compared as stored, never converted again
  const { month } = await searchParams;
  const requested = typeof month === "string" ? month : undefined;
  const card = <Skeleton height={340} radius={28} />;
  return (
    <div className={styles.page}>
      <div className={styles.top}>
        <div className={styles.cardSlot}>
          <Suspense fallback={card}>
            <RadarSection />
          </Suspense>
        </div>
        <div className={styles.cardSlot}>
          <Suspense fallback={card}>
            <InsightsSection today={today} />
          </Suspense>
        </div>
      </div>
      <Suspense key={requested ?? "current"} fallback={<Skeleton height={380} radius={28} />}>
        <HeatmapSection requested={requested} today={today} />
      </Suspense>
    </div>
  );
}
