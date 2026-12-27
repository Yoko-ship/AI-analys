"""ТЗ «единый расчёт» §11.9: after a new report every page moves to it.

A kept answer made while the shared records were still being rebuilt mixed the
new filing with last quarter's twelve months, and was then kept as current
(the comparison, UZTL: ROE 45.82 beside 48.67 on every other page)."""
import asyncio
import threading

from server.last_good import LastGood


def behind():
    """A shared result kept for 'Q2' whose successor waits for the gate."""
    gate, source = threading.Event(), {'value': 'Q2'}

    def build():
        value = source['value']
        if value != 'Q2':
            assert gate.wait(10)
        return value
    shared = LastGood(build)
    assert shared.get('Q2') == 'Q2'
    source['value'] = 'Q3'
    return shared, gate


def test_a_reader_gets_the_last_answer_and_a_kept_one_waits_for_the_next():
    shared, gate = behind()
    assert shared.get('Q3') == 'Q2' and shared.kept_for == 'Q2'
    got = []
    maker = threading.Thread(target=lambda: got.append(shared.get('Q3', current=True)))
    maker.start()
    maker.join(0.2)
    assert maker.is_alive() and shared.get('Q3') == 'Q2'  # readers do not wait with it
    gate.set()
    maker.join(10)
    assert got == ['Q3'] and shared.kept_for == 'Q3'
    assert shared.get('Q3', current=True) == 'Q3'


def test_the_same_for_a_request():
    shared, gate = behind()
    threading.Timer(0.1, gate.set).start()
    assert asyncio.run(shared.aget('Q3', current=True)) == 'Q3'


def test_the_comparison_is_made_of_current_records_and_multiples(monkeypatch):
    from catalogue import switches
    from server.comparison import prepared
    asked = []

    async def multiples(*, current=False):
        asked.append(current)
        return {'items': [{'ticker': 'UZTL', 'pe': 1}]}
    monkeypatch.setattr(switches, 'unified', lambda: True)
    monkeypatch.setattr(prepared.multiples, 'prepare', multiples)
    monkeypatch.setattr(prepared.unified_base, 'read', lambda: {'UZTL': 'last quarter'})
    monkeypatch.setattr(prepared.unified_base, 'current', lambda: {'UZTL': 'now'})
    assert prepared.shown() == ({'UZTL': 'now'}, {'UZTL': {'ticker': 'UZTL', 'pe': 1}}) and asked == [True]


def test_the_records_wait_for_the_pack_they_are_made_of(monkeypatch):
    from server.metrics import base
    monkeypatch.setattr(base.peer_pack, 'build', lambda: {'version': 'Q2'})
    monkeypatch.setattr(base.peer_pack, 'current', lambda: {'version': 'Q3'})
    monkeypatch.setattr(base, 'fingerprint', lambda: 'Q3')
    monkeypatch.setattr(base, 'reviews', lambda: '')
    monkeypatch.setattr(base, '_records', LastGood(lambda: {}))
    base.current()
    assert base.stamp()[0] == 'Q3'


def test_records_are_not_made_of_a_new_statement_and_old_columns(monkeypatch):
    from server.metrics import base
    state, built = {'pack': 'Q2', 'filed': 'Q2'}, []
    monkeypatch.setattr(base.peer_pack, 'build', lambda: {'version': state['pack']})
    monkeypatch.setattr(base, 'fingerprint', lambda: state['filed'])
    monkeypatch.setattr(base, 'reviews', lambda: '')
    monkeypatch.setattr(base, '_records', LastGood(lambda: built.append(dict(state)) or {'made': len(built)}))
    assert base.read() == {'made': 1}
    state['filed'] = 'Q3'
    assert base.read() == {'made': 1} and len(built) == 1
    state['pack'] = 'Q3'
    base._records.get(('Q3', 'Q3', base.today()), '', current=True)
    assert base.read() == {'made': 2} and built[-1] == {'pack': 'Q3', 'filed': 'Q3'}


def test_a_comparison_is_not_kept_past_the_auditors_withholding(monkeypatch):
    """The page kept a P/E for minutes after the auditor took it off «Рынок»;
    an audit that changes nothing drops no answer."""
    import audit
    from server.comparison import prepared
    held = {}
    monkeypatch.setattr(audit, 'blocking_index', lambda: held)
    before = prepared._withheld()
    assert prepared._withheld() == before
    held['HMKB'] = {'pe'}
    assert prepared._withheld() != before and prepared._withheld() in prepared._state()[1]
