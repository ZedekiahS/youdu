import React from "react";
import { Info, ArrowSquareOut, BookOpen } from "@phosphor-icons/react";
import { nutrientReading, nutrientLabels } from "./nutrition-core.js";
export const fmt = (n, d = 0) =>
  n == null ? "—" : Number(n).toLocaleString("zh-CN", { maximumFractionDigits: d });
export function Btn({ children, kind = "primary", className = "", ...props }) {
  return (
    <button className={`btn ${kind} ${className}`} {...props}>
      {children}
    </button>
  );
}
export function Section({
  title,
  sub,
  action,
  children,
  className = "",
  help,
  helpTitle = "查看说明",
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="section-heading">
        <div>
          <h2>{title}</h2>
          {sub && <p>{sub}</p>}
        </div>
        {action}
      </div>
      {children}
      {help && <Help title={helpTitle}>{help}</Help>}
    </section>
  );
}
export function Disclosure({ title, sub, children, defaultOpen = false }) {
  return (
    <details className="panel disclosure" open={defaultOpen || undefined}>
      <summary>
        <span>{title}</span>
        {sub && <small>{sub}</small>}
      </summary>
      <div className="disclosure-content">{children}</div>
    </details>
  );
}
export function Empty({ title = "还没有记录", text, action }) {
  return (
    <div className="empty">
      <BookOpen size={32} weight="duotone" />
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}
export function Note({ children, tone = "" }) {
  return (
    <div className={`note ${tone}`}>
      <Info size={18} />
      <div>{children}</div>
    </div>
  );
}
export function LinkOut({ href, children }) {
  return (
    <a className="text-link" href={href} target="_blank" rel="noreferrer">
      {children}
      <ArrowSquareOut size={15} />
    </a>
  );
}
export function Stat({ label, value, unit, sub, icon: Icon, color = "", empty = "暂无数据" }) {
  const missing = value == null || value === "" || value === "—";
  return (
    <div className={`stat ${color}`}>
      <div className="stat-top">
        {label}
        {Icon && <Icon size={21} />}
      </div>
      <div className={`stat-value${missing ? " stat-empty" : ""}`}>
        {missing ? empty : value}
        {!missing && unit && <small>{unit}</small>}
      </div>
      {sub && <p>{sub}</p>}
    </div>
  );
}
export function Nutri({ value, compact = false, detailed = false }) {
  const keys = ["kcal", "protein", "carbs", "fat"];
  if (detailed) keys.push("fiber", "sodium");
  return (
    <div className={`nutrients ${compact ? "compact" : ""} ${detailed ? "detailed" : ""}`}>
      {keys.map((k) => {
        const reading = nutrientReading(value, k);
        return (
          <div key={k}>
            <span>{k === "carbs" ? "碳水" : nutrientLabels[k]}</span>
            <strong>
              {reading.text}
              <small>
                {reading.amount == null
                  ? "未计完整"
                  : reading.unit + (reading.lowerBound ? "，部分食材未测" : "")}
              </small>
            </strong>
          </div>
        );
      })}
    </div>
  );
}

export function Help({ title, children }) {
  return (
    <details className="inline-disclosure help-details">
      <summary>{title}</summary>
      <div className="help-content">{children}</div>
    </details>
  );
}
