// Quiz keyboard rules (QZ-6): A to D or 1 to 4 select, arrow keys move between options, Enter goes to Next.
export function optionIndexForKey(key: string, count: number): number | null {
  const lower = key.toLowerCase();
  const index =
    lower >= "a" && lower <= "d" && lower.length === 1
      ? lower.charCodeAt(0) - 97
      : /^[1-4]$/.test(key)
        ? Number(key) - 1
        : -1;
  return index >= 0 && index < count ? index : null;
}

export function moveOptionIndex(current: number, key: string, count: number): number | null {
  if (count === 0) return null;
  if (key === "ArrowDown" || key === "ArrowRight") return (current + 1) % count;
  if (key === "ArrowUp" || key === "ArrowLeft") return (current - 1 + count) % count;
  return null;
}
