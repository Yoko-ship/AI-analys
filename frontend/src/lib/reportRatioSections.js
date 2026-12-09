// Plain-language sections for the filing-ratios screen. Every row lands in
// exactly one section; unknown codes go to "other" so nothing disappears.
// The company Key Ratios screen keeps its own general/bank grouping.
const SECTIONS = [
  ['valuation', ['Оценка', 'Baholash', 'Valuation'],
    ['дорого или дёшево стоит акция', 'aksiya qimmat yoki arzonligi', 'how expensive the share is'],
    code => /^(issuer_pe_|pe_|price_to_|ev_)/.test(code)
      || ['book_value_per_share', 'book_value', 'eps_basic', 'eps_closing_estimate', 'dividend_yield'].includes(code)],
  ['profitability', ['Прибыльность', 'Rentabellik', 'Profitability'],
    lender => lender
      ? ['сколько банк зарабатывает', 'bank qancha ishlab topadi', 'how much the bank earns']
      : ['сколько компания зарабатывает', 'kompaniya qancha ishlab topadi', 'how much the company earns'],
    code => /^P\d+$/.test(code) || /margin$/.test(code)
      || ['roe', 'roa', 'nim', 'cost_to_income', 'cir', 'ebit', 'fx_and_other_finance_cost', 'return_to_capital_employed'].includes(code)],
  ['credit', ['Качество кредитов', 'Kreditlar sifati', 'Credit quality'],
    ['вернут ли банку деньги', 'bankka pul qaytadimi', 'whether loans are repaid'],
    code => /^npl/.test(code) || ['loan_reserve_coverage', 'provisions_to_net_interest_income', 'cost_of_risk'].includes(code)],
  ['insurance', ['Страховые показатели', 'Sug‘urta ko‘rsatkichlari', 'Insurance ratios'],
    ['премии, убытки и резервы', 'mukofotlar, zararlar va zaxiralar', 'premiums, claims and reserves'],
    code => ['reinsurer_share_of_reserves', 'insurance_reserves_to_liabilities', 'premium_growth', 'retention', 'loss_ratio',
      'expense_ratio', 'combined_ratio', 'investment_to_premiums', 'net_reserves_to_equity'].includes(code)],
  ['resilience', ['Запас прочности', 'Mustahkamlik zaxirasi', 'Resilience'],
    lender => lender
      ? ['устоит ли банк при потерях', 'bank yo‘qotishlarga bardosh beradimi', 'whether the bank can absorb losses']
      : ['хватит ли денег на долги', 'qarzlarga pul yetadimi', 'whether the company can cover its debts'],
    code => /^(debt_|liabilities_|net_debt)/.test(code) || ['equity_to_assets', 'loans_to_deposits', 'liquid_to_deposits',
      'current_ratio', 'quick_ratio', 'absolute_liquidity', 'interest_debt_to_equity', 'de'].includes(code)],
  ['forward', ['Прогнозные', 'Prognoz', 'Forward'],
    ['по датированному прогнозу прибыли', 'sanali foyda prognozi bo‘yicha', 'from a dated earnings forecast'],
    code => /^forward_/.test(code)],
];
const OTHER = ['other', ['Прочие показатели', 'Boshqa ko‘rsatkichlar', 'Other ratios'], null];

export function reportRatioSections(rows = [], kind = '') {
  const lender = ['bank', 'microfinance'].includes(kind);
  const buckets = new Map([...SECTIONS, OTHER].map(([id]) => [id, []]));
  for (const row of rows) {
    const code = row?.metric_code || row?.metric || '';
    const match = SECTIONS.find(([, , , test]) => test(code));
    buckets.get(match ? match[0] : 'other').push(row);
  }
  return [...SECTIONS, OTHER].filter(([id]) => buckets.get(id).length).map(([id, label, hint]) => ({
    id, label, hint: typeof hint === 'function' ? hint(lender) : hint, rows: buckets.get(id),
  }));
}
