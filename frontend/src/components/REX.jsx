import { useEffect, useRef, useState } from "react";
import "./REX.css";

const IDLE_FLOURISHES = ["look-left", "look-right", "wave", "spin"];

/**
 * REX — the HQ pixel mascot. `state` drives the primary animation:
 * "idle" | "thinking" | "celebrate" | "error". Celebrate/error are one-shot
 * and call `onAnimEnd` when their animation finishes so the parent can drop
 * back to "idle".
 */
export default function REX({ state = "idle", ghost = false, onAnimEnd }) {
  const [flourish, setFlourish] = useState(null);
  const timeoutRef = useRef(null);

  // Random idle flourish every 30-90s, only while genuinely idle.
  useEffect(() => {
    if (state !== "idle") return;
    const scheduleNext = () => {
      const delay = 30000 + Math.random() * 60000;
      timeoutRef.current = setTimeout(() => {
        setFlourish(IDLE_FLOURISHES[Math.floor(Math.random() * IDLE_FLOURISHES.length)]);
        scheduleNext();
      }, delay);
    };
    scheduleNext();
    return () => clearTimeout(timeoutRef.current);
  }, [state]);

  const animClass =
    state === "thinking"
      ? "rex-anim-thinking"
      : state === "celebrate"
      ? "rex-anim-celebrate"
      : state === "error"
      ? "rex-anim-error"
      : flourish
      ? `rex-anim-${flourish}`
      : "rex-anim-idle";

  const handleAnimationEnd = () => {
    if (flourish) setFlourish(null);
    if (state === "celebrate" || state === "error") onAnimEnd?.();
  };

  return (
    <div className="rex-wrap" title="REX">
      <div className="rex-stage">
        <svg
          className={`rex-svg ${animClass} ${ghost ? "rex-ghost" : ""}`}
          viewBox="0 0 16 16"
          onAnimationEnd={handleAnimationEnd}
        >
          {/* tail */}
          <rect x="1" y="9" width="3" height="2" fill="var(--accent-dim)" />
          <rect x="2" y="8" width="2" height="1" fill="var(--accent-dim)" />
          {/* body */}
          <rect x="4" y="7" width="6" height="5" fill="var(--accent)" />
          {/* back spikes */}
          <rect x="5" y="5" width="1" height="2" fill="var(--accent-dim)" />
          <rect x="7" y="4" width="1" height="3" fill="var(--accent-dim)" />
          {/* head */}
          <rect x="9" y="4" width="5" height="4" fill="var(--accent)" />
          {/* snout */}
          <rect x="13" y="5" width="2" height="2" fill="var(--accent)" />
          {/* eye */}
          <rect x="12" y="5" width="1" height="1" fill="#03110a" />
          {/* little arm (animates on wave) */}
          <rect x="8" y="9" width="2" height="1" fill="var(--accent-dim)" />
          {/* legs */}
          <rect x="5" y="12" width="2" height="2" fill="var(--accent-dim)" />
          <rect x="8" y="12" width="2" height="2" fill="var(--accent-dim)" />
        </svg>
      </div>
      <div className="rex-tag">REX</div>
    </div>
  );
}
