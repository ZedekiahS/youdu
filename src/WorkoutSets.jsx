import React, { useState } from "react";
import { exerciseById } from "./model";

export function SetReps({ move, index, value, ...props }) {
  return (
    <label className="set-reps">
      <input
        aria-label={exerciseById[move.exerciseId].name + "第 " + (index + 1) + " 组实际次数"}
        name={"reps-" + move.exerciseId + "-" + index}
        type="number"
        inputMode="numeric"
        min="1"
        max="100"
        defaultValue={value ?? move.reps}
        required
        {...props}
      />
      次
    </label>
  );
}

function RecordedSet({ move, index, recorded }) {
  const [done, setDone] = useState(!!recorded);
  return (
    <div className="set-row">
      <label className="check-row">
        <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />第{" "}
        {index + 1} 组
      </label>
      <SetReps move={move} index={index} value={recorded?.reps} disabled={!done} />
    </div>
  );
}

export function WorkoutSets({ prescription, completedSets = [] }) {
  const recorded = new Map(completedSets.map((s) => [s.key, s]));
  return (
    <>
      <p className="muted">勾选练过的组，再按实际情况调整次数。未勾选的组不计入记录。</p>
      {prescription.map((move) => (
        <section key={move.exerciseId} className="workout-sets">
          <strong>
            {exerciseById[move.exerciseId].name} · 计划每组 {move.reps} 次
          </strong>
          {Array.from({ length: move.sets }, (_, index) => (
            <RecordedSet
              key={index}
              move={move}
              index={index}
              recorded={recorded.get(move.exerciseId + "-" + index)}
            />
          ))}
        </section>
      ))}
    </>
  );
}
