import { useId } from "react";

/** The triangle on the Start buttons. */
export function PlayIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 4.5v15l13-7.5z" />
    </svg>
  );
}

/** The warm-up's shape: a ramp from the colour of Z1 to the colour of Z2. */
export function WarmUpShape({ size = 28 }: { size?: number }) {
  const gradient = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x1="0" x2="1">
          <stop offset="0" stopColor="var(--zone-1)" />
          <stop offset="1" stopColor="var(--zone-2)" />
        </linearGradient>
      </defs>
      <polygon points="2,26 2,18 26,6 26,26" fill={`url(#${gradient})`} />
    </svg>
  );
}
