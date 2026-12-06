import React from "react";
import { dailyTargets } from "./targets.js";
import { fmt } from "./ui";

// Recorded intake against the reference values the person set.
export function TargetBars({ profile, value, onSet }) {
  const targets = dailyTargets(profile);
  if (!targets.length)
    return onSet ? (
      <button className="text-link" onClick={onSet}>
        设定每日热量和营养参考值
      </button>
    ) : null;
  return (
    <div className="target-bars">
      {targets.map((t) => {
        const missing = value[t.key] == null || value.missing?.includes(t.key),
          known = value.partial?.[t.key],
          got = missing ? (known > 0 ? known : null) : value[t.key],
          ratio = got == null ? 0 : got / t.value,
          over = ratio > 1;
        return (
          <div key={t.key} className={`target-bar ${over && t.kind === "limit" ? "over" : ""}`}>
            <div className="row-between">
              <span>{t.label}</span>
              <span>
                {got == null
                  ? "未计完整"
                  : (missing ? "至少 " : "") +
                    fmt(got, t.key === "kcal" || t.key === "sodium" ? 0 : 1)}{" "}
                / {fmt(t.value)} {t.unit}
                {t.kind === "limit" ? " 上限" : ""}
              </span>
            </div>
            <div
              className="bar"
              role="meter"
              aria-label={t.label}
              aria-valuemin={0}
              aria-valuemax={t.value}
              aria-valuenow={got == null ? undefined : Math.round(got)}
            >
              <span style={{ width: Math.min(100, ratio * 100) + "%" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
