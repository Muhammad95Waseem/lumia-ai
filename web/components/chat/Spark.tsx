// The four-point Lumia spark with concave sides (UX 5.13). Flat, one colour, inherits the text colour.
export function Spark({ size = 24, className }: { size?: number; className?: string | undefined }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path
        d="M12 1.5c.9 5.6 4.9 9.6 10.5 10.5-5.6.9-9.6 4.9-10.5 10.5C11.1 16.9 7.1 12.9 1.5 12 7.1 11.1 11.1 7.1 12 1.5Z"
        fill="currentColor"
      />
    </svg>
  );
}
