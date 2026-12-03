import styles from "./LumiaLogo.module.css";

/** The Lumia spark: a four-point star with concave sides (UX §8). Flat Sun 400 on Ink 800. */
export function LumiaSpark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 2C12.6 7.4 16.6 11.4 22 12C16.6 12.6 12.6 16.6 12 22C11.4 16.6 7.4 12.6 2 12C7.4 11.4 11.4 7.4 12 2Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function LumiaLogo({
  size = 40,
  showWordmark = true,
}: {
  size?: number;
  showWordmark?: boolean;
}) {
  return (
    <span className={styles.logo}>
      <span className={styles.mark} style={{ width: size, height: size }}>
        <LumiaSpark size={Math.round(size * 0.6)} />
      </span>
      {showWordmark ? <span className={styles.word}>LUMIA AI</span> : null}
    </span>
  );
}
