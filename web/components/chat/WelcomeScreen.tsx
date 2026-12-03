"use client";

import { Spark } from "./Spark";
import styles from "./WelcomeScreen.module.css";

// PRD 6.3.2: centred "Lumia AI" and the subtitle. It goes away as soon as the first prompt is sent.
export function WelcomeScreen() {
  return (
    <div className={styles.welcome}>
      <div className={styles.art} aria-hidden="true">
        <Spark size={104} className={styles.big} />
        <Spark size={28} className={styles.small} />
      </div>
      <h1 className={styles.title}>Lumia AI</h1>
      <p className={styles.subtitle}>Ask Questions, Generate Quizzes and Code</p>
    </div>
  );
}

export const EXAMPLE_PROMPTS = [
  "Teach me bubble sort",
  "Quiz me on SQL joins",
  "Create a Python course",
] as const;
