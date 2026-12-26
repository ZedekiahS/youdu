import React from "react";
import { dailyTargets } from "./targets.js";
import { fmt } from "./ui";
import { nutrientReading } from "./nutrition-core.js";

// Recorded intake against the reference values the person set.
export function TargetBars({ profile, value, onSet, showCurrentLabel }) {
  const targets = dailyTargets(profile);
  if (!targets.length)
    return onSet ? (
      <button className="text-link" onClick={onSet}>
        设定每日热量和营养参考值
      </button>
    ) : null;
  return (
    <div className="target-bars">
      {showCurrentLabel && (
        <small className="muted">按当前目标对照，周报按记录当日目标统计。</small>
      )}
      {targets.map((t) => {
        const { amount: got, text } = nutrientReading(value, t.key),
          ratio = got == null ? 0 : got / t.value,
          over = ratio > 1;
        return (
          <div key={t.key} className={`target-bar ${over && t.kind === "limit" ? "over" : ""}`}>
            <div className="row-between">
              <span>{t.label}</span>
              <span>
                {got == null ? "未计完整" : text} / {fmt(t.value)} {t.unit}
                {t.kind === "limit" ? " 上限" : ""}
              </span>
            </div>
            <div
              className="bar"
              role="meter"
              aria-label={t.label}
              aria-valuemin={0}
              aria-valuemax={t.value}
              aria-valuenow={got == null ? undefined : Math.min(got, t.value)}
              aria-valuetext={got == null ? "未计完整" : text + " " + t.unit}
            >
              <span style={{ width: Math.min(100, ratio * 100) + "%" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
