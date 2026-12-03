"use client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { BoxFrame } from "./BoxFrame";
import styles from "./dashboard.module.css";

/** Error panel inside one box, so one failed read never blanks the page (UX-3). Also used by Analysis. */
export function BoxError({ title, tone = "glass" }: { title: string; tone?: "glass" | "dark" }) {
  const router = useRouter();
  return (
    <BoxFrame title={title} tone={tone}>
      <div className={styles.empty} role="alert">
        <p>We couldn’t load this section. Your data is safe.</p>
        <Button variant="secondary" size="sm" onClick={() => router.refresh()}>
          Try again
        </Button>
      </div>
    </BoxFrame>
  );
}
