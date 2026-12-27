"""`scripts/test_parallel.py` runs the same tests as one pytest run."""

from scripts import test_parallel


def test_every_test_file_is_in_exactly_one_part():
    files = sorted(path.as_posix() for path in test_parallel.TESTS.rglob('test_*.py'))
    parts = test_parallel.split(4)
    assert len(parts) == 4 and all(parts)
    assert sorted(file for part in parts for file in part) == files


def _run(tmp_path, monkeypatch, *bodies):
    for number, body in enumerate(bodies):
        (tmp_path / f'test_part{number}.py').write_text(body, encoding='utf-8')
    monkeypatch.setattr(test_parallel, 'TESTS', tmp_path)
    return test_parallel.main(['-n', '2', '-p', 'no:cacheprovider'])


def test_a_failure_in_any_part_fails_the_run_and_is_named(tmp_path, monkeypatch, capfd):
    assert _run(tmp_path, monkeypatch, 'def test_a(): pass', 'def test_b(): assert False') == 1
    assert '::test_b' in capfd.readouterr().out


def test_a_file_that_cannot_be_read_fails_the_run(tmp_path, monkeypatch):
    assert _run(tmp_path, monkeypatch, 'def test_a(): pass', 'import no_such_module_here') == 1


def test_all_parts_passing_passes(tmp_path, monkeypatch):
    assert _run(tmp_path, monkeypatch, 'def test_a(): pass', 'def test_b(): pass') == 0
