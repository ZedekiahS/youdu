import React from "react";
import { fmt } from "./ui";

export function PortionInput({
  batch,
  byWeight,
  available,
  value,
  onChange,
  onUnit,
  label,
  ariaLabel,
  weightLabel,
}) {
  // Splitting a weighed batch partly by servings can leave a fraction of a gram.
  // Keep that last allocation exact even when its display value is rounded.
  // An earlier "all remaining" amount can also be edited after another
  // member deletes their meal. Only new typed amounts need the 0.01 step.
  const exact = byWeight && (typeof value === "number" || Number(value) === available);
  return (
    <>
      {batch?.cookedGrams && onUnit && (
        <label>
          分餐单位
          <select
            name="batchUnit"
            value={byWeight ? "g" : "serving"}
            onChange={(e) => {
              onUnit(e.target.value === "g");
              onChange("");
            }}
          >
            <option value="g">按熟重（克）</option>
            <option value="serving">按份</option>
          </select>
        </label>
      )}
      <label>
        {byWeight ? weightLabel || "实际吃了多少（熟重，克）" : label}
        <input
          aria-label={ariaLabel}
          name="portion"
          type="number"
          inputMode="decimal"
          min={exact ? Math.min(0.01, Number(value)) : 0.01}
          max={available}
          step={exact ? "any" : "0.01"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
        />
      </label>
      {batch && (
        <p className="muted">
          尚可记录 {fmt(available, 3)} {byWeight ? "克" : "份"}{" "}
          {byWeight && available > 0 && (
            <button type="button" className="text-link" onClick={() => onChange(available)}>
              全部剩余
            </button>
          )}
        </p>
      )}
    </>
  );
}
