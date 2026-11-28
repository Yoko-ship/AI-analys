export const RATIO_GROUP_LABELS = {
  general: ['Общие показатели', 'Umumiy ko‘rsatkichlar', 'General ratios'],
  bank: ['Банковские показатели', 'Bank ko‘rsatkichlari', 'Banking ratios'],
};

export function isBankRatio(metric) {
  return ['nim', 'cost_of_risk', 'cir', 'cost_to_income'].includes(metric);
}

export function ratioGroups(rows, bank, metric = row => row.metric_id || row.metric_code) {
  const groups = {general: [], bank: []};
  for (const row of rows) groups[bank && isBankRatio(metric(row)) ? 'bank' : 'general'].push(row);
  return Object.entries(groups).filter(([, items]) => items.length).map(([id, items]) => ({
    id, rows: items, label: RATIO_GROUP_LABELS[id],
  }));
}
