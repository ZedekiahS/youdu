import { DateInput } from "./DateInput";
import React, { useState } from "react";
import { exercises, uid } from "./model";
import media from "./motion.json";
import { Btn, Disclosure } from "./ui";
export function WorkoutBuilder({ update, go, notify }) {
  const [chosen, setChosen] = useState(["march"]),
    [scene, setScene] = useState("在家");
  function save(e) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (scene !== "低记录负担" && !chosen.length) {
      notify("先选择至少一个动作");
      return;
    }
    const id = uid();
    const training =
      scene === "低记录负担"
        ? null
        : {
            minutes: Number(f.minutes || 0),
            moves: chosen.map((exerciseId) => ({
              exerciseId,
              sets: Number(f.sets),
              reps: Number(f.reps),
              mediaVersion: media[exerciseId]?.mediaVersion || null,
            })),
          };
    const saved = update((s) =>
      s.plans.push({
        id,
        ownerId: s.profileId,
        date: f.date,
        time: f.time,
        title: f.title,
        type: "workout",
        scene,
        minutes: Number(f.minutes || 0),
        templateId: "custom",
        ...(training ? { training } : {}),
      }),
    );
    if (saved) go("workout-plan/" + id);
  }
  return (
    <Disclosure title="安排自己的训练" sub="展开选择动作、组数和次数">
      <form className="form" onSubmit={save}>
        <label>
          使用情境
          <select value={scene} onChange={(e) => setScene(e.target.value)}>
            <option>在家</option>
            <option>健身房</option>
            <option>低记录负担</option>
          </select>
        </label>
        <label>
          安排名称
          <input name="title" required maxLength="80" placeholder="例如：今晚基础练习" />
        </label>
        <div className="form-grid">
          <label>
            训练日期
            <DateInput name="date" required />
          </label>
          <label>
            开始时间
            <input type="time" name="time" defaultValue="19:00" required />
          </label>
          <label>
            预留分钟（可留空）
            <input type="number" name="minutes" min="1" max="300" />
          </label>
        </div>
        {scene === "低记录负担" ? (
          <p>先安排散步、骑车等自由活动，结束后只记实际时长。</p>
        ) : (
          <>
            <p>有动画的动作会标明；尚未收录的器械动作请用自由活动记录。</p>
            <div className="form-grid">
              {exercises.map((x) => (
                <label className="check-row" key={x.id}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(x.id)}
                    onChange={(e) =>
                      setChosen((v) =>
                        e.target.checked ? [...v, x.id] : v.filter((id) => id !== x.id),
                      )
                    }
                  />
                  {x.name} · {media[x.id] ? "有动画" : "图文"}
                </label>
              ))}
            </div>
            <div className="form-grid">
              <label>
                每个动作的组数
                <input name="sets" type="number" min="1" max="20" required />
              </label>
              <label>
                每组次数
                <input name="reps" type="number" min="1" max="100" required />
              </label>
            </div>
          </>
        )}
        <Btn>保存这次训练安排</Btn>
      </form>
    </Disclosure>
  );
}
