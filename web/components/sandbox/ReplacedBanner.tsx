"use client";

import { Button } from "@/components/ui/Button";
import { IconWarning } from "@/components/ui/icons";
import styles from "./ReplacedBanner.module.css";

// EPH-5: the task was replaced in another tab or device. The workspace below is already read-only.
export function ReplacedBanner({ gone, onLoad }: { gone: boolean; onLoad: () => void }) {
  return (
    <div className={styles.banner} role="alert">
      <IconWarning size={20} />
      <p className={styles.text}>
        {gone
          ? "This task is no longer active. It was replaced or has expired."
          : "This task was replaced in another tab or device."}
      </p>
      <Button variant="primary" size="sm" onClick={onLoad}>
        {gone ? "Back to the current state" : "Load current task"}
      </Button>
    </div>
  );
}
