import React from "react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { Empty, fmt } from "./ui";

export function WeightChart({ weights, unit = "千克", label = "体重" }) {
  return weights.length ? (
    <div className="chart-wrap">
      <ResponsiveContainer width="100%" height={245}>
        <LineChart
          data={weights.map((w) => ({ ...w, label: w.date.slice(5) }))}
          margin={{ left: 0, right: 16, top: 12, bottom: 4 }}
        >
          <CartesianGrid vertical={false} stroke="#e9ece6" />
          <XAxis
            dataKey="label"
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 12, fill: "#586452" }}
          />
          <YAxis
            domain={["dataMin - 0.5", "dataMax + 0.5"]}
            width={44}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 12, fill: "#586452" }}
            tickFormatter={(v) => fmt(v, 1)}
          />
          <Tooltip
            formatter={(v) => [`${v} ${unit}`, label]}
            contentStyle={{ borderRadius: 12, border: "1px solid #e7e9e2" }}
          />
          <Line
            type="linear"
            dataKey="value"
            stroke="#4b6954"
            strokeWidth={2.5}
            dot={{ r: 4, fill: "#4b6954", stroke: "#fff", strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  ) : (
    <Empty title={"还没有" + label + "记录"} text="从一次测量开始，保留真实的变化。" />
  );
}

export function IntakeChart({ days }) {
  return (
    <ResponsiveContainer width="100%" height={250}>
      <BarChart data={days} margin={{ top: 20, right: 20, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#e9ece6" />
        <XAxis
          dataKey="label"
          axisLine={false}
          tickLine={false}
          tick={{ fontSize: 12, fill: "#586452" }}
        />
        <YAxis
          width={45}
          axisLine={false}
          tickLine={false}
          tick={{ fontSize: 12, fill: "#586452" }}
        />
        <Tooltip formatter={(v) => [`${v} 千卡`, "已记录摄入"]} />
        <Bar
          dataKey="kcal"
          fill="#759078"
          radius={[6, 6, 0, 0]}
          maxBarSize={36}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
