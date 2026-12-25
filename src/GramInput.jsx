import React, { useRef, useState } from "react";
// A number field that can be cleared while typing. Values in range are reported
// at once; anything else keeps the amount from before this edit, and the field
// shows it again when it loses focus.
export function GramInput({ value, onValue, min = 0.1, max = 10000, unit = "克", ...props }) {
  const [text, setText] = useState(null),
    before = useRef(value);
  const valid = (t) => t !== "" && Number(t) >= min && Number(t) <= max;
  return (
    <>
      <input
        {...props}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step="any"
        value={text ?? value}
        aria-invalid={text != null && !valid(text)}
        onFocus={() => (before.current = value)}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          onValue(valid(next) ? Number(next) : before.current);
        }}
        onBlur={() => setText(null)}
      />
      {text && !valid(text) && (
        <small role="alert">
          请填 {min} 至 {max} {unit}
        </small>
      )}
    </>
  );
}
