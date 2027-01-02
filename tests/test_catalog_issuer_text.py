"""«Анализ» of the issuer page: one text on the latest report, written by rules from the page's own figures.

The cases are real reports as the page sent them (issuer_text_cases.json), and
the same reports with one figure changed.
"""
import json
import re
from collections import defaultdict
from copy import deepcopy
from pathlib import Path

import pytest

from server.catalog import issuer_phrases as words, issuer_text as text

CASES = json.loads((Path(__file__).parent / 'fixtures' / 'issuer_text_cases.json').read_text(encoding='utf-8'))
TICKERS = tuple(CASES['issuers'])
FACTORY = ('BIOK', 'KVTS', 'OHDN', 'PLST', 'QZSM', 'TKDM', 'UVGT', 'UZHM', 'UZMK')
BANKS = ('HMKB', 'AGBA', 'ALKB', 'BRBN', 'DRBK', 'GRBK', 'INFB', 'IPKY', 'IPTB', 'ORFI')


def case(ticker):
    """(view, comparison, quarters) of a report, free to be changed."""
    x = deepcopy(CASES['issuers'][ticker])
    x['compared']['years'][str(x['view']['auto'])]['at'] = {} if x.get('alone') else deepcopy(CASES['groups'][x['group']])
    x['compared']['issuers'] = {t: {'name': name} for t, name in CASES['names'].items()}
    return x['view'], x['compared'], x['quarters']


def row(ticker, compared):
    return next(iter(compared['years'].values()))['at'][ticker]


def written(ticker, change=None, **kw):
    view, compared, quarters = case(ticker)
    if change:
        change(view, compared, quarters)
    return text.build(ticker, view, compared, quarters, **kw)


def ratio(ticker, **values):
    """The report with these ratios in place of its own."""
    def change(view, compared, quarters):
        row(ticker, compared).update(values)
    return written(ticker, change)


def section(answer, name):
    return next((s for s in answer['sections'] if s['id'] == name), None)


def said(answer, name=None):
    return ' '.join(text.texts(answer if name is None else {**answer, 'headline': '', 'caution': '', 'sections': [section(answer, name)]})).replace('\u00a0', ' ')


def conditions(answer, worse):
    found = [x['items'] for x in section(answer, 'watch')['lists'] if ('ухудшится' in x['title']) is worse]
    return [i.replace('\u00a0', ' ') for i in (found[0] if found else [])]


# ------------------------------------------------------------------ the whole text
def test_every_company_gets_a_text_and_a_bank_its_own_sections():
    for ticker in TICKERS:
        answer = written(ticker)
        assert answer['supported'] and answer['headline'] and answer['sections'], ticker
        assert answer['signature'] == 'Анализ UZStock по отчётности компании. Это не кредитный рейтинг и не совет покупать или продавать.'
    bank, factory, insurer = (([s['id'] for s in written(t)['sections']]) for t in ('HMKB', 'UZMK', 'KFSK'))
    assert bank == ['assessment', 'factors', 'peers', 'watch', 'liquidity', 'years', 'about'], 'a bank has no quarter of its own here'
    assert factory == insurer == ['quarter', 'assessment', 'factors', 'peers', 'watch', 'liquidity', 'years', 'quarters', 'about']
    assert [section(written(t), 'liquidity')['title'] for t in ('HMKB', 'UZMK', 'KFSK')] == ['Фондирование и ликвидность', 'Ликвидность и структура долга', 'Ликвидность и вложения']
    assert written('UZMK')['line'] == 'Анализ · отчёт за 9 месяцев 2026 · НСБУ' and written('DMMT2B')['line'] == 'Анализ · отчёт за 2025 год · НСБУ'


@pytest.mark.parametrize('ticker, word, liquidity', [('HMKB', 'сильное', 'приемлемая'), ('UZMK', 'устойчивое', 'достаточная'), ('KFSK', 'удовлетворительное', 'приемлемая'), ('UZHM', 'слабое', 'критическая')])
def test_the_words_of_the_four_examples(ticker, word, liquidity):
    answer = written(ticker)
    assert answer['word'] == section(answer, 'assessment')['word'] == word
    assert section(answer, 'liquidity')['word'] == liquidity


def test_the_examples_say_what_their_reports_say():
    factory, shop = said(written('UZMK')), said(written('UZHM'))
    assert written('UZMK')['headline'] == 'Производство прибыльное. Мешают долг и стройка.'
    assert 'выросла на 481 млрд сум, из них 462 млрд сум дали финансовые статьи' in factory
    assert 'за год рост на 16,7 %' in factory or 'на 16,7 % больше' in factory
    assert '461 млрд сум' in said(written('UZMK'), 'liquidity') and '66,9 % всех активов' in factory
    assert written('UZHM')['headline'].endswith('в пять раз. Денег почти нет.') and '82,6 млрд сум' in shop
    bank = said(written('HMKB'))
    assert all(x in bank for x in ('1,5 %', '26,6 %', '170 %', '8-й из 35', '4,2 %'))


def test_a_heavy_debt_alone_does_not_lower_the_word_while_interest_is_covered_twice():
    assert ratio('UZMK', nde=9.0)['word'] == ratio('UZMK', ic=2.0)['word'] == 'устойчивое'
    assert ratio('UZMK', ic=1.9)['word'] == 'удовлетворительное'


def test_a_strong_word_never_stands_beside_a_weak_liquidity():
    for ticker in TICKERS:
        answer = written(ticker)
        if answer['word'] == 'сильное':
            assert (section(answer, 'liquidity') or {}).get('word') not in ('слабая', 'критическая'), ticker


def test_a_text_is_the_same_every_time():
    for ticker in TICKERS:
        assert written(ticker) == written(ticker)


# ------------------------------------------------------------------ how it is written
def test_headlines_are_short_and_do_not_name_the_company():
    for ticker in TICKERS:
        head, name = written(ticker)['headline'], text.display_name(CASES['names'].get(ticker), ticker)
        assert 0 < len(head) <= 55 and ticker not in head and name not in head and len(re.findall(r'[.!?]', head)) <= 2, (ticker, head)


def test_five_factors_each_with_a_thesis_evidence_and_what_it_leads_to():
    for ticker in TICKERS:
        answer = written(ticker)
        paras = (section(answer, 'factors') or {'paras': []})['paras']
        assert len(paras) <= (3 if answer['draft'] else 5)
        assert len({p['b'] for p in paras}) == len(paras)
        for p in paras:
            sentences = re.split(r'(?<=[.!?]) (?=[А-ЯA-Z])', p['text'])
            assert len(p['b'].split()) <= 4 and 3 <= len(sentences) <= 4, (ticker, p)
            assert not re.search(r'\d', sentences[-1]), 'the last one is the conclusion'
    for ticker in ('UZMK', 'HMKB', 'KFSK', 'UZHM', 'IPTB', 'MKLS3B2'):
        assert len(section(written(ticker), 'factors')['paras']) == 5


def test_no_voice_of_ours_no_advice_no_forecast():
    for ticker in TICKERS:
        assert not text.BANNED.search(said(written(ticker))), ticker
    assert all(text.BANNED.search(x) for x in ('мы считаем', 'Ваш доход', 'наша оценка', 'рекомендуем', 'прогноз прибыли', 'выросла значительно'))


@pytest.mark.parametrize('tickers', [FACTORY, BANKS])
def test_neighbours_of_an_industry_share_no_long_sentence(tickers):
    heard = defaultdict(set)
    for ticker in tickers:
        answer = written(ticker)
        for t in text.texts({**answer, 'sections': [{**s, 'note': None} for s in answer['sections']]}):
            for sentence in re.split(r'(?<=[.!?]) ', t):
                if len(re.findall(r'[^\W\d_]+', sentence)) > 8:
                    heard[sentence].add(ticker)
    assert len(heard) > 40 and not {s: t for s, t in heard.items() if len(t) > 1}


def test_every_thought_has_four_variants_without_a_figure_of_its_own():
    for thoughts, heads in ((words.GOOD, words.GOOD_HEAD), (words.BAD, words.BAD_HEAD)):
        assert set(thoughts) == set(heads)
        for key, (theses, ends) in thoughts.items():
            assert len(set(theses)) >= 4 and len(set(ends)) >= 4, key
            assert all(len(t.split()) <= 4 for t in theses) and all(len(t.split()) <= 8 for t in ends), key
            assert not re.search(r'\d', ' '.join((*theses, *ends))), key
    for table in (words.VERDICT, words.LIQUIDITY_END):
        assert all(len(set(v)) >= 4 for v in table.values())


# ------------------------------------------------------------------ figures
def test_every_figure_of_a_text_is_one_the_report_gives():
    for ticker in TICKERS:
        view, compared, quarters = case(ticker)
        f = text.Facts(ticker, view, compared, quarters)
        answer = text._compose(f, False)
        assert text.problems(answer, f) == [], ticker


def test_a_figure_of_nowhere_sends_the_plain_text_instead(monkeypatch, caplog):
    good = dict(words.GOOD)
    good['om'] = (good['om'][0], ('Прибыль вырастет на 99 процентов.',) * 4)
    monkeypatch.setattr(text, 'GOOD', good)
    answer = written('UZMK')
    assert '99' not in said(answer) and 'figure 99' in caplog.text
    assert answer['word'] == 'устойчивое' and len(section(answer, 'factors')['paras']) == 5 and '5,8' in said(answer)


def test_a_text_nothing_stands_behind_leaves_the_figures_alone(monkeypatch):
    monkeypatch.setattr(text, '_assessment', lambda f, word: {'id': 'assessment', 'title': '', 'paras': [{'text': 'Рост составит 77 процентов.'}]})
    answer = written('UZMK')
    assert [s['id'] for s in answer['sections']] == ['years', 'about'] and answer['headline'] and answer['word'] is None


def test_dollars_change_the_amounts_and_nothing_else():
    def rates(keys):
        return [{'stock': 12500., 'flow': 12600., 'date': k} for k in keys]
    for ticker in TICKERS:
        soums, dollars = written(ticker), written(ticker, rates=rates)
        assert soums['headline'] == dollars['headline'] and soums['word'] == dollars['word'] and dollars['ccy'] == 'USD'
        shares = lambda a: re.findall(r'−?\d[\d,]*\s%', said({**a, 'caution': None}))  # noqa: E731
        assert shares(soums) == shares(dollars), ticker
        assert 'сум' not in re.sub(r'сумм\w*', '', said(dollars)) and '$' not in said(soums), ticker
    assert '$' in said(written('UZMK', rates=rates)) and 'Темпы роста посчитаны в сумах' in written('UZMK', rates=rates)['signature']


def test_between_a_profit_and_a_loss_both_amounts_stand_without_a_percentage():
    line = next(p['text'] for p in section(written('UZHM'), 'factors')['paras'] if 'Чистый результат' in p['text']).replace('\u00a0', ' ')
    assert 'убыток 12,3 млрд сум, годом ранее — прибыль' in line and '%' not in line


def test_without_last_year_nothing_is_compared_with_it():
    def change(view, compared, quarters):
        quarters['keys'] = [k for k in quarters['keys'] if k > '2026']
        quarters['lines'] = {k: v[-len(quarters['keys']):] for k, v in quarters['lines'].items()}
        keep = view['auto']
        view['grid']['keys'] = [f'x{n}' if n < keep else k for n, k in enumerate(view['grid']['keys'])]
    answer = written('UZMK', change)
    assert 'годом ранее' not in said(answer) and 'год назад' not in said(answer) and 'за год' not in said(answer, 'factors')
    assert answer['word'] == 'устойчивое'


# ------------------------------------------------------------------ the approved limits
LIMITS = [  # ticker, ratio, whether it worsens, the approved limit, its words, and the level that follows it
    ('UZMK', 'nde', False, 4, 'Чистый долг к EBITDA опустится ниже 4', 'ниже 2'), ('UZMK', 'ic', True, 2, 'Покрытие процентов опустится ниже 2', 'ниже 1'),
    ('HMKB', 'npl', True, 3, 'Проблемные кредиты поднимутся выше 3 %', 'выше 5 %'), ('HMKB', 'er', True, 15, 'Капитал к активам опустится ниже 15 %', 'ниже 12 %'),
    ('HMKB', 'ldr', False, 150, 'Кредиты к депозитам опустятся ниже 150 %', 'ниже 120 %'), ('KFSK', 'comb', True, 100, 'Комбинированный коэффициент поднимется выше 100 %', 'выше 110 %'),
    ('KFSK', 'er', True, 25, 'Капитал к активам опустится ниже 25 %', 'ниже 20 %'), ('KFSK', 'invr', False, 1, 'Вложения к резервам поднимутся выше 1', 'выше 1,5')]


@pytest.mark.parametrize('ticker, k, worse, limit, sentence, following', LIMITS)
def test_an_approved_limit_stands_until_it_is_passed_then_the_next_one(ticker, k, worse, limit, sentence, following):
    rises = k in ('npl', 'comb', 'invr')
    before, after = (limit * .95, limit * 1.05) if rises else (limit * 1.05, limit * .95)
    assert any(i.startswith(sentence + ' (') for i in conditions(ratio(ticker, **{k: before}), worse))
    for value in (limit, after):
        now = conditions(ratio(ticker, **{k: value}), worse)
        assert not any(i.startswith(sentence + ' (') for i in now), (value, now)
        assert any(i.startswith(sentence.split(' ни')[0].split(' вы')[0]) and following in i for i in now), (value, now)


def test_two_conditions_each_way_with_what_they_lead_to_and_the_next_report():
    for ticker in ('UZMK', 'HMKB', 'KFSK', 'UZHM', 'MKLS3B2'):
        answer = written(ticker)
        for worse in (True, False):
            found = conditions(answer, worse)
            assert len(found) == 2 and all(re.fullmatch(r'.+\(сейчас .+\)\. [А-Я].+\.', i) for i in found), (ticker, found)
        assert section(answer, 'watch')['note'] == 'Условия проверяются в каждом квартальном отчёте. Следующий: за 4 квартал и весь 2026 год.'


# ------------------------------------------------------------------ doubt
def test_a_sound_report_has_no_note_and_a_blank_cell_is_not_an_error():
    assert [t for t in ('UZMK', 'HMKB', 'KFSK', 'UZHM', 'AGBA', 'KVTS') if written(t)['caution']] == []


def test_a_key_line_that_does_not_add_up_is_named_and_not_built_on():
    answer = written('QZSM')
    note = answer['caution'].replace('\u00a0', ' ')
    assert note.startswith('Осторожно со строкой «Чистая прибыль»: в отчёте указано 4,7 млрд сум, по его же строкам выходит 6,4 млрд сум.')
    assert len(re.split(r'(?<=\.) ', note)) <= 3 and answer['word'] and not answer['draft']
    assert 'истая прибыль' not in said(answer, 'factors') and 'истая прибыль' not in said(answer, 'assessment') and 'ROE' not in said(answer, 'factors')


def test_the_note_goes_when_the_line_is_corrected():
    def corrected(view, compared, quarters):
        view['asFiled'], view['dq'] = {}, []
    assert written('QZSM')['caution'] and written('QZSM', corrected)['caution'] is None


@pytest.mark.parametrize('ticker', ['OCBK', 'DMMT2B', 'UZNGP', 'IFMT4'])
def test_a_report_that_mostly_does_not_add_up_gets_a_short_text_without_the_word(ticker):
    answer = written(ticker)
    assert answer['draft'] and answer['word'] is None and answer['caution'] == 'Большая часть цифр за этот год не сходится. Анализ предварительный.'
    assert {s['id'] for s in answer['sections']} <= {'factors', 'years', 'about'} and answer['headline']


def test_a_doubtful_amount_in_the_table_carries_its_sign():
    def doubted(view, compared, quarters):
        at = view['auto'] - 1
        filed = view['lines']['F2270'][at]
        view['hist'][at].pop('np', None)
        view['lines']['F2270'][at] = None
        view['asFiled']['F2270'] = [None] * len(view['grid']['keys'])
        view['asFiled']['F2270'][at] = {'v': filed, 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}
    rows = section(written('KFSK', doubted), 'years')['table']['rows']
    assert [r[2].endswith('⚠') for r in rows] == [False, False, True, False]


# ------------------------------------------------------------------ peers
def test_named_peers_first_where_the_company_is_weaker_then_where_it_is_stronger():
    paras = section(written('UZMK'), 'peers')['paras']
    assert len(paras) == 2 and all('«' in p['text'] for p in paras) and 'крупнейшая' in paras[0]['text']
    assert {p['b'] for p in paras} & {f'{x.format(who="компания", whose="компании")}.' for x in text.AHEAD[False][0]} == {paras[0]['b']}
    assert 'O\'zmetkombinat' not in ' '.join(p['text'] for p in paras)


def test_a_peer_whose_figure_is_doubtful_gives_way_to_another():
    def withdrawn(view, compared, quarters):
        for k in ('nde', 'ic', 'er', 'om', 'roe'):
            row('QZSM', compared).pop(k, None)
    named = said(written('UZMK', withdrawn), 'peers')
    assert 'Qizilqumsement' in said(written('UZMK'), 'peers') and 'Qizilqumsement' not in named and '«' in named


def test_a_small_industry_is_compared_with_every_enterprise_and_says_so():
    small, factory = section(written('CBSK'), 'peers'), section(written('UZMK'), 'peers')
    assert small['note'] == 'Отрасль мала: сравнение со всеми предприятиями каталога.' and 'note' not in factory
    assert 'всех предприятий' in said(written('CBSK'), 'factors')

    def alone(view, compared, quarters):
        at = next(iter(compared['years'].values()))
        at['same'], at['all'] = [], ['BIOK']
    assert section(written('UZMK', alone), 'peers') is None


@pytest.mark.parametrize('name, shown', [('"Qizilqumsement" aksiyadorlik jamiyati', 'Qizilqumsement'), ('Kvarts AJ', 'Kvarts'), ('GARANT BANK', 'Garant Bank'), ('"KAPITAL SUG’URTA" aksiyadorlik jamiyati', 'Kapital Sug’urta'),
                                         ('“O’z-Tong Hong Kompani” O’zbekiston-Koreya QK AJ', 'O’z-Tong Hong Kompani'), ('"O\'zRTXB" AJ', "O'zRTXB"), (None, 'UZMK')])
def test_a_company_is_called_as_the_page_calls_it(name, shown):
    assert text.display_name(name, 'UZMK') == shown


@pytest.mark.parametrize('ticker', [t for t in TICKERS if 'Кредитов и займов в балансе нет' in said(written(t))])
def test_no_loans_and_no_cash_are_said_only_when_the_quarters_agree(ticker):
    def owed(view, compared, quarters):
        row = quarters['lines'].setdefault('F1740', [None] * len(quarters['keys']))
        row[-1] = 3000.0
    def unseen(view, compared, quarters):
        view['lines'].pop('F1320', None)
    for words in ('Кредитов и займов в балансе нет', 'без кредитов', 'кредитов к погашению за год нет', 'кредитов тоже'):
        assert words not in said(written(ticker, owed)), 'the table of quarters beside it shows a loan'
    assert 'Денег в балансе' not in said(written(ticker, unseen)), 'no line is not the same as no cash'


def cover_cells(answer):
    return [r[-1] for r in section(answer, 'quarters')['table']['rows']]


@pytest.mark.parametrize('ticker', ['ORGS', 'METQ'])
def test_interest_that_rounds_to_nothing_or_was_given_back_gives_no_cover(ticker):
    """ORGS: 0.00018 million left of a year's rounding. METQ: a correction gave back more than three quarters had cost."""
    answer = written(ticker)
    assert 'окрытие процентов' not in said(answer) and 'роцентная нагрузка' not in said(answer) and 'роценты' not in answer['headline']
    assert cover_cells(answer)[-1] == '—'
    if ticker == 'METQ':
        assert cover_cells(answer) == ['—'] * 4


def test_interest_cover_needs_a_thousandth_of_revenue_in_interest():
    def owing(share, back=1):
        def change(view, compared, quarters):
            lines = quarters['lines']
            year = sum(lines['F2010'][-4:])
            lines['F2180'][-4:] = [-back * year * share / 4] * 4
            own = row('UZMK', compared)
            own['ic'] = own['om'] / 100 / share
        return written('UZMK', change)
    assert cover_cells(owing(.0011))[-1] != '—' and cover_cells(owing(.0009))[-1] == '—'
    assert cover_cells(owing(.05))[-1] == '2,4' and cover_cells(owing(.05, back=-1))[-1] == '—', 'interest received is not interest paid'


def test_a_neighbour_without_real_interest_is_not_named_for_its_cover():
    def idle(view, compared, quarters):
        for ticker, r in next(iter(compared['years'].values()))['at'].items():
            if ticker != 'UZMK':
                r.update(om=-10.5, ic=-1542238.9)
    assert 'окрытие процентов' not in said(written('UZMK', idle), 'peers')


def test_no_ratio_of_any_text_is_beyond_sense(monkeypatch):
    seen, write = [], text.Facts.write
    monkeypatch.setattr(text.Facts, 'write', lambda f, k, v: seen.append((f.ticker, k, v)) or write(f, k, v))
    for ticker in TICKERS:
        written(ticker)
    assert len(seen) > 500 and [x for x in seen if abs(x[2]) >= 1000] == []


# ------------------------------------------------------------------ tables
def test_three_years_then_the_last_twelve_months_and_four_quarters():
    years, quarters = (section(written('UZMK'), k)['table'] for k in ('years', 'quarters'))
    assert [r[0] for r in years['rows']] == ['2023', '2024', '2025', '12 месяцев'] and [r[0] for r in quarters['rows']] == ['4 кв. 2025', '1 кв. 2026', '2 кв. 2026', '3 кв. 2026']
    assert years['head'] == ['Год', 'Выручка, сум', 'Операционная маржа', 'Капитал к активам'] and years['rows'][-1][1] == '6,9\u00a0трлн'
    assert section(written('HMKB'), 'years')['table']['head'] == ['Год', 'Кредиты, сум', 'ROE', 'Проблемные кредиты', 'Кредиты к депозитам']
    assert section(written('HMKB'), 'quarters') is None and section(written('HMKB'), 'quarter') is None
    assert quarters['rows'][-1][-1] == '2,4', 'the latest cover is the page\'s own ratio'


def test_all_tickers_of_the_company_are_named():
    assert 'Тикеры: HMKB, HMKBP.' in said(written('HMKB', tickers=['HMKBP', 'HMKB']), 'about')
