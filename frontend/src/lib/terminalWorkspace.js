import { matchesSecurity } from "./nameSearch.js";
import { ISSUER_FUNCTIONS, MARKET_FUNCTIONS } from "./terminalCommands.js";

// Temporarily offer NSBU only in the catalog. Company pages and source
// documents keep their own standard selection.
export const CATALOG_STANDARDS = ["NSBU"];

export function metricApplies(row, metric) {
  return !["npl", "nim", "cost_of_risk"].includes(metric)
    || (row.credit_metrics_applicable ?? row.kind === "bank");
}

export function catalogContext(form, scope) {
  const standard = CATALOG_STANDARDS.includes(form) ? form : CATALOG_STANDARDS[0];
  return {form: standard, scope: standard === "MSFO" && scope === "consolidated" ? "consolidated" : "separate"};
}

export function tableCsv(rows) {
  const cell = value => {
    let text = value == null ? "" : String(value);
    if (typeof value === "string" && /^[\s]*[=+@-]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function filterRows(rows, filters, depositRate = null) {
  return rows.filter(row => {
    if (!matchesSecurity(filters.query, [row.ticker], [row.name])) return false;
    if (filters.kind && row.kind !== filters.kind) return false;
    if (filters.sector && row.sector !== filters.sector) return false;
    if (filters.above_deposit && !(depositRate != null && row.dy != null && row.dy > depositRate)) return false;
    for (const [key, bound] of Object.entries(filters)) {
      const match = /^(.*)_(min|max)$/.exec(key);
      if (!match || bound === "" || bound == null) continue;
      const value = row[match[1]];
      if (value == null || !Number.isFinite(Number(value)) || !Number.isFinite(Number(bound))) return false;
      if (match[2] === "min" ? value < Number(bound) : value > Number(bound)) return false;
    }
    return true;
  });
}

export const PANEL_FUNCTIONS = [...ISSUER_FUNCTIONS, MARKET_FUNCTIONS.find(f => f.code === 'MON')];

export function normalizeLayout(layout) {
  if (!Array.isArray(layout)) return [];
  return layout.filter(p => p && /^[A-Z0-9]{2,16}$/.test(p.ticker) && PANEL_FUNCTIONS.some(f => f.code === p.func))
    .slice(0,4).map(p => ({ticker:p.ticker,func:p.func,...catalogContext(p.form,p.scope)}));
}

export function screenFromUrl(url) {
  const q = new URL(url, "http://localhost").searchParams;
  const context = catalogContext(q.get("std"),q.get("scope"));
  return {ticker:q.get("t")?.toUpperCase() || null,
    func:ISSUER_FUNCTIONS.some(f=>f.code===q.get("f")) ? q.get("f") : "SUM", ...context,
    market:MARKET_FUNCTIONS.some(f=>f.code===q.get("view")) ? q.get("view") : null,fullHistory:q.get("h")==="all"};
}

export function screenUrl(screen, current = "/catalog") {
  const url = new URL(current, "http://localhost");
  const {form, scope} = catalogContext(screen.form,screen.scope);
  for (const key of ["t","f","std","scope","view","h"]) url.searchParams.delete(key);
  for (const [key, value] of Object.entries({t:screen.ticker,f:screen.func !== "SUM" ? screen.func : null,
    std:form === "MSFO" ? "MSFO" : null,scope:form === "MSFO" ? scope : null,
    view:screen.market,h:screen.fullHistory ? "all" : null})) if(value) url.searchParams.set(key,value);
  return url.pathname + url.search + url.hash;
}

export function profitSparkline(values = {}) {
  const rows=Object.entries(values).filter(([year,value])=>/^\d{4}$/.test(year)&&value!=null&&Number.isFinite(value)).map(([year,value])=>({year:Number(year),value})).sort((a,b)=>a.year-b.year);
  if(!rows.length)return {segments:[],first:null,last:null};
  const min=Math.min(...rows.map(r=>r.value)),max=Math.max(...rows.map(r=>r.value)),first=rows[0].year,last=rows.at(-1).year;
  const segments=[];
  rows.forEach((r,i)=>{
    if(i===0||r.year!==rows[i-1].year+1)segments.push([]);
    segments.at(-1).push({x:2+(r.year-first)/(last-first||1)*96,y:max===min?18:32-(r.value-min)/(max-min)*28});
  });
  return {segments,first,last};
}
