import styles from "./SkipLink.module.css";

/** First focusable element on every page (UX-11). The target is `<main id="main">`. */
export function SkipLink() {
  return (
    <a className={styles.skip} href="#main">
      Skip to main content
    </a>
  );
}
