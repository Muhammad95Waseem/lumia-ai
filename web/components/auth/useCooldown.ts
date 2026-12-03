"use client";

import { useCallback, useEffect, useState } from "react";
import { ss } from "@/components/auth/storage";
import { RESEND_COOLDOWN_SECONDS, RESEND_MAX_PER_HOUR } from "@/lib/validation";

// UX guards only (A1): the identity service enforces the real limits.

const norm = (email: string): string => email.trim().toLowerCase();

export function cooldownKey(kind: string, email: string): string {
  return `lumia:cooldown:${kind}:${norm(email)}`;
}

function secondsLeft(key: string): number {
  const raw = ss.get(key);
  const expires = raw ? Number(raw) : 0;
  return Number.isFinite(expires) ? Math.max(0, Math.ceil((expires - Date.now()) / 1000)) : 0;
}

export function startCooldownFor(key: string, seconds: number = RESEND_COOLDOWN_SECONDS): void {
  ss.set(key, String(Date.now() + seconds * 1000));
}

/** Countdown persisted per email in sessionStorage, so a refresh does not reset it (AUTH-F4). */
export function useCooldown(key: string | null): { remaining: number; start: () => void } {
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (!key) {
      setRemaining(0);
      return;
    }
    setRemaining(secondsLeft(key));
    const id = setInterval(() => setRemaining(secondsLeft(key)), 1000);
    return () => clearInterval(id);
  }, [key]);
  const start = useCallback(() => {
    if (!key) return;
    startCooldownFor(key);
    setRemaining(secondsLeft(key));
  }, [key]);
  return { remaining, start };
}

const HOUR_MS = 60 * 60 * 1000;

function resendsKey(kind: string, email: string): string {
  return `lumia:resends:${kind}:${norm(email)}`;
}

function recentResends(kind: string, email: string): number[] {
  try {
    const parsed: unknown = JSON.parse(ss.get(resendsKey(kind, email)) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter((t): t is number => typeof t === "number" && now - t < HOUR_MS);
  } catch {
    return [];
  }
}

export function resendAllowed(kind: string, email: string): boolean {
  return recentResends(kind, email).length < RESEND_MAX_PER_HOUR;
}

export function recordResend(kind: string, email: string): void {
  ss.set(resendsKey(kind, email), JSON.stringify([...recentResends(kind, email), Date.now()]));
}
