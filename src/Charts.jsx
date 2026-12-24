import React, { useEffect, useId, useState } from "react";
import { Empty, fmt } from "./ui";

// Small hand-drawn SVG charts. They replace a 380 KB chart library for two
// simple charts: one line of measurements (with an optional average) and one row of daily bars.
const H = 245,
  PAD = { top: 24, right: 23, bottom: 32, left: 46 },
  TICK = { fontSize: 12, fill: "var(--muted)" };

// A callback ref, so measuring starts whenever the container appears (for
// example after the first record replaces the empty state).
function useWidth() {
  const [el, ref] = useState(null),
    [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [ref, width];
}
// Up to five rounded ticks covering [min, max].
export function niceTicks(min, max, count = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  if (min === max) return [min];
  const raw = (max - min) / count,
    mag = 10 ** Math.floor(Math.log10(raw)),
    step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step)
    out.push(Number(v.toFixed(6)));
  return out;
}
function labelEvery(n, width) {
  const intervals = Math.max(1, Math.floor((width - PAD.left - PAD.right) / 48));
  return Math.max(1, Math.ceil((n - 1) / intervals));
}
function Grid({ ticks, y, width, digits }) {
  return ticks.map((t) => (
    <g key={t}>
      <line
        x1={PAD.left}
        x2={width - PAD.right}
        y1={y(t)}
        y2={y(t)}
        stroke="var(--line)"
        strokeDasharray="4 4"
      />
      <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" {...TICK}>
        {fmt(t, digits)}
      </text>
    </g>
  ));
}

export function WeightChart({ weights, unit = "千克", label = "体重", averages, target }) {
  const [ref, width] = useWidth(),
    fillId = useId(),
    [active, setActive] = useState(null);
  if (!weights.length)
    return <Empty title={"还没有" + label + "记录"} text="从一次测量开始，保留真实的变化。" />;
  const values = weights.map((w) => w.value),
    means = weights.map((w) => averages?.[w.date] ?? null),
    trend = means.some((v) => v != null),
    all = [...values, ...means.filter((v) => v != null)],
    dataLo = Math.min(...all) - 0.5,
    dataHi = Math.max(...all) + 0.5,
    // A distant goal would flatten the line, so it is drawn only when near.
    reach = dataHi - dataLo,
    goal = target > 0 && target >= dataLo - reach && target <= dataHi + reach ? target : null,
    lo = goal == null ? dataLo : Math.min(dataLo, goal - 0.3),
    hi = goal == null ? dataHi : Math.max(dataHi, goal + 0.3),
    ticks = niceTicks(lo, hi),
    min = Math.min(lo, ticks[0]),
    max = Math.max(hi, ticks.at(-1)),
    innerW = Math.max(1, width - PAD.left - PAD.right),
    x = (i) => PAD.left + (weights.length === 1 ? innerW / 2 : (innerW * i) / (weights.length - 1)),
    y = (v) => PAD.top + ((max - v) / (max - min || 1)) * (H - PAD.top - PAD.bottom),
    points = weights.map((w, i) => `${x(i)},${y(w.value)}`).join(" "),
    every = labelEvery(weights.length, width),
    // Split where a measurement has no average instead of bridging the gap.
    segments = means.reduce(
      (out, v, i) => {
        if (v == null) out.push([]);
        else out.at(-1).push(`${x(i)},${y(v)}`);
        return out;
      },
      [[]],
    ),
    shown = active == null ? null : weights[active];
  const reading = (i) =>
    `${weights[i].date} · ${label} ${fmt(weights[i].value, 1)} ${unit}` +
    (means[i] == null ? "" : ` · 7 天平均 ${fmt(means[i], 1)}`);
  return (
    <div className="chart-wrap trend-chart" ref={ref}>
      {trend && (
        <p className="chart-legend">
          <span className="measured">每次测量</span>
          <span className="average">7 天平均</span>
        </p>
      )}
      {width > 0 && (
        <svg
          width={width}
          height={H}
          role="img"
          aria-label={`${label}趋势，${weights.length} 次记录，最近 ${fmt(values.at(-1), 1)} ${unit}${means.at(-1) == null ? "" : `，7 天平均 ${fmt(means.at(-1), 1)} ${unit}`}`}
        >
          <defs>
            <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="#48b787" stopOpacity=".22" />
              <stop offset="1" stopColor="#48b787" stopOpacity=".01" />
            </linearGradient>
          </defs>
          <Grid ticks={ticks} y={y} width={width} digits={1} />
          {goal != null && (
            <g>
              <line
                x1={PAD.left}
                x2={width - PAD.right}
                y1={y(goal)}
                y2={y(goal)}
                stroke="#bb7944"
                strokeDasharray="5 4"
                strokeWidth="1.5"
              />
              <text x={PAD.left + 4} y={y(goal) - 6} fontSize="12" fill="#8a5528">
                目标 {fmt(goal, 1)}
              </text>
            </g>
          )}
          {!trend && (
            <polygon
              points={`${x(0)},${y(min)} ${points} ${x(weights.length - 1)},${y(min)}`}
              fill={`url(#${fillId})`}
            />
          )}
          <polyline
            fill="none"
            stroke={trend ? "#a9cfba" : "var(--green)"}
            strokeLinejoin="round"
            strokeWidth={trend ? 1.5 : 2.75}
            points={points}
          />
          {segments.map(
            (s) =>
              s.length > 1 && (
                <polyline
                  key={s[0]}
                  fill="none"
                  stroke="var(--green)"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeWidth="3"
                  points={s.join(" ")}
                />
              ),
          )}
          {weights.map((w, i) => (
            <g key={w.id || w.date + i}>
              {((i % every === 0 && i + every < weights.length) || i === weights.length - 1) && (
                <text x={x(i)} y={H - 8} textAnchor="middle" {...TICK}>
                  {w.date.slice(5)}
                </text>
              )}
              <circle
                cx={x(i)}
                cy={y(w.value)}
                r={active === i ? 6 : trend ? 3.5 : 4}
                fill={
                  active === i || (!trend && i === weights.length - 1) ? "var(--green)" : "#fff"
                }
                stroke={trend && active !== i ? "#6fae8d" : "var(--green)"}
                strokeWidth={trend ? 1.5 : 2.5}
              />
              <rect
                x={x(i) - 14}
                y={PAD.top}
                width="28"
                height={H - PAD.top - PAD.bottom}
                fill="transparent"
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                onClick={() => setActive(active === i ? null : i)}
              >
                <title>{reading(i)}</title>
              </rect>
            </g>
          ))}
        </svg>
      )}
      {shown && (
        <p className="chart-readout" role="status">
          {reading(active)}
        </p>
      )}
    </div>
  );
}

export function IntakeChart({ days, target }) {
  const [ref, width] = useWidth(),
    [active, setActive] = useState(null);
  const values = days.map((d) => d.kcal).filter((v) => v != null),
    top = Math.max(100, ...values, target || 0),
    ticks = niceTicks(0, top),
    max = Math.max(top, ticks.at(-1)),
    innerW = Math.max(1, width - PAD.left - PAD.right),
    slot = innerW / Math.max(1, days.length),
    bar = Math.min(36, slot * 0.6),
    y = (v) => PAD.top + ((max - v) / max) * (H - PAD.top - PAD.bottom),
    every = labelEvery(days.length, width),
    shown = active == null ? null : days[active];
  return (
    <div className="trend-chart" ref={ref}>
      {width > 0 && (
        <svg
          width={width}
          height={H}
          role="img"
          aria-label={`每日已记录热量，${values.length} 天有可计算数值${target ? `，参考值 ${target} 千卡` : ""}`}
        >
          <Grid ticks={ticks} y={y} width={width} digits={0} />
          {days.map((d, i) => {
            const cx = PAD.left + slot * i + slot / 2;
            return (
              <g key={d.date}>
                {d.kcal != null && d.kcal > 0 && (
                  <path
                    d={roundedTop(cx - bar / 2, y(d.kcal), bar, y(0) - y(d.kcal), 6)}
                    fill={active === i ? "var(--green)" : "#5ab18a"}
                  />
                )}
                {((i % every === 0 && i + every < days.length) || i === days.length - 1) && (
                  <text x={cx} y={H - 8} textAnchor="middle" {...TICK}>
                    {d.label}
                  </text>
                )}
                <rect
                  x={cx - slot / 2}
                  y={PAD.top}
                  width={slot}
                  height={H - PAD.top - PAD.bottom}
                  fill="transparent"
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(null)}
                  onClick={() => setActive(active === i ? null : i)}
                >
                  <title>{`${d.date} ${d.kcal == null ? "暂无可计算数值" : fmt(d.kcal) + " 千卡"}`}</title>
                </rect>
              </g>
            );
          })}
          {target > 0 && (
            <g>
              <line
                x1={PAD.left}
                x2={width - PAD.right}
                y1={y(target)}
                y2={y(target)}
                stroke="#bb7944"
                strokeDasharray="5 4"
                strokeWidth="1.5"
              />
              <text
                x={width - PAD.right}
                y={y(target) - 6}
                textAnchor="end"
                fontSize="12"
                fill="#8a5528"
              >
                参考 {fmt(target)}
              </text>
            </g>
          )}
        </svg>
      )}
      {shown && (
        <p className="chart-readout" role="status">
          {shown.date} · {shown.kcal == null ? "暂无可计算数值" : `已记录 ${fmt(shown.kcal)} 千卡`}
        </p>
      )}
    </div>
  );
}
function roundedTop(x, y, w, h, r) {
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
