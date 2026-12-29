#!/usr/bin/env python3
"""Offline tests for scripts/fetch_player.py (stdlib unittest, no network)."""
import io
import http.client
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_player as fp

FIXTURE = {
    'tag': '#9090VYJLJ',
    'name': 'VEYx99N',
    'townHallLevel': 17,
    'expLevel': 308,
    'trophies': 5123,
    'bestTrophies': 5400,
    'warStars': 1200,
    'attackWins': 900,
    'defenseWins': 800,
    'builderHallLevel': 10,
    'builderBaseTrophies': 3000,
    'bestBuilderBaseTrophies': 3100,
    'role': 'member',
    'warPreference': 'in',
    'donations': 100,
    'donationsReceived': 50,
    'clanCapitalContributions': 20000,
    'clan': {'tag': '#2J0YP2LQL', 'name': '99N', 'clanLevel': 5,
             'badgeUrls': {'small': 's', 'medium': 'm', 'large': 'l'}},
    'leagueTier': {'id': 105000030, 'name': 'Dragon League 30', 'iconUrls': {'small': 's', 'large': 'l'}},
    'builderBaseLeague': {'id': 44000023, 'name': 'Iron League III'},
    'labels': [{'id': 1, 'name': 'Active Donator', 'iconUrls': {'small': 's'}}],
    'heroes': [{'name': 'Barbarian King', 'level': 100, 'maxLevel': 115, 'village': 'home',
                'equipment': [{'name': 'Blizzard Axe', 'level': 30, 'maxLevel': 33, 'village': 'home'}]}],
    'troops': [
        {'name': 'Barbarian', 'level': 12, 'maxLevel': 14, 'village': 'home'},
        {'name': 'Sneaky Goblin', 'level': 1, 'maxLevel': 7, 'superTroopIsActive': True, 'village': 'home'},
    ],
    'spells': [{'name': 'Lightning Spell', 'level': 12, 'maxLevel': 14, 'village': 'home'}],
    'achievements': [{'name': 'Bigger Coffers', 'stars': 3, 'value': 18, 'target': 10,
                      'info': 'x', 'completionInfo': 'y', 'village': 'home'}],
    'playerHouse': {'elements': [{'type': 'ground', 'id': 82000164}]},
    'extraJunk': 'dropped',
}


class FakeResponse:
    def __init__(self, payload):
        self._body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def fake_opener(payload):
    calls = []

    def opener(req, timeout=None):
        calls.append(req.full_url)
        return FakeResponse(payload)

    return opener, calls


class FetchPlayerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data_dir = Path(self.tmp.name) / 'data'
        self.orig_urlopen = fp.urlopen

    def tearDown(self):
        fp.urlopen = self.orig_urlopen
        self.tmp.cleanup()

    def _run(self, payload=FIXTURE, now='2026-12-29T04:20:00Z', argv=()):
        opener, calls = fake_opener(payload)
        fp.urlopen = opener
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = fp.main(list(argv) + ['--data-dir', str(self.data_dir)], now=now)
        return code, out.getvalue(), err.getvalue(), calls

    def test_fresh_fetch_writes_valid_player_json(self):
        code, out, err, calls = self._run()
        self.assertEqual(code, 0, err)
        self.assertEqual(calls, [fp.DEFAULT_URL])
        player_path = self.data_dir / 'player.json'
        history_path = self.data_dir / 'player_history.json'
        self.assertTrue(player_path.exists())
        doc = json.loads(player_path.read_text())
        self.assertEqual(set(doc), {'fetchedAt', 'source', 'player'})
        self.assertEqual(doc['fetchedAt'], '2026-12-29T04:20:00Z')
        self.assertEqual(doc['source'], fp.DEFAULT_URL)
        p = doc['player']
        self.assertEqual(p['name'], 'VEYx99N')
        self.assertEqual(p['expLevel'], 308)
        self.assertNotIn('extraJunk', p)
        self.assertEqual(p['clan'], FIXTURE['clan'])
        self.assertEqual(p['heroes'][0]['equipment'][0],
                         {'name': 'Blizzard Axe', 'level': 30, 'maxLevel': 33, 'village': 'home'})
        self.assertNotIn('superTroopIsActive', p['troops'][0])
        self.assertTrue(p['troops'][1]['superTroopIsActive'])
        self.assertEqual(p['achievements'][0],
                         {'name': 'Bigger Coffers', 'stars': 3, 'value': 18, 'target': 10, 'village': 'home'})
        h = json.loads(history_path.read_text())
        self.assertEqual(h['version'], 1)
        self.assertEqual(len(h['entries']), 1)
        self.assertEqual(h['entries'][0]['date'], '2026-12-29')
        self.assertEqual(h['entries'][0]['expLevel'], 308)

    def test_history_one_per_day_replace_same_day_and_stable(self):
        self._run(now='2026-12-29T04:20:00Z')
        first_history = (self.data_dir / 'player_history.json').read_bytes()
        first_player = (self.data_dir / 'player.json').read_bytes()

        # Same values, later fetchedAt: history bytes untouched, player.json refreshed.
        code, _, err, _ = self._run(now='2026-12-29T07:20:00Z')
        self.assertEqual(code, 0, err)
        self.assertEqual((self.data_dir / 'player_history.json').read_bytes(), first_history)
        p2 = json.loads((self.data_dir / 'player.json').read_text())
        self.assertEqual(p2['fetchedAt'], '2026-12-29T07:20:00Z')
        self.assertNotEqual((self.data_dir / 'player.json').read_bytes(), first_player)

        # Changed value same day: replaces entry in place, still one entry.
        changed = dict(FIXTURE, expLevel=309, trophies=5200)
        code, _, err, _ = self._run(payload=changed, now='2026-12-29T10:20:00Z')
        self.assertEqual(code, 0, err)
        h = json.loads((self.data_dir / 'player_history.json').read_text())
        self.assertEqual(len(h['entries']), 1)
        self.assertEqual(h['entries'][0]['expLevel'], 309)
        self.assertEqual(h['entries'][0]['trophies'], 5200)
        self.assertEqual(h['entries'][0]['fetchedAt'], '2026-12-29T10:20:00Z')

        # Next day appends and keeps ascending order.
        code, _, err, _ = self._run(payload=changed, now='2026-12-30T04:20:00Z')
        self.assertEqual(code, 0, err)
        h = json.loads((self.data_dir / 'player_history.json').read_text())
        self.assertEqual([e['date'] for e in h['entries']], ['2026-12-29', '2026-12-30'])
        # Re-run same day/index stable byte-for-byte.
        snap = (self.data_dir / 'player_history.json').read_bytes()
        self._run(payload=changed, now='2026-12-30T04:20:00Z')
        self.assertEqual((self.data_dir / 'player_history.json').read_bytes(), snap)

    def test_error_path_exits_nonzero_and_preserves_existing_files(self):
        self._run(now='2026-12-29T04:20:00Z')
        before_player = (self.data_dir / 'player.json').read_bytes()
        before_history = (self.data_dir / 'player_history.json').read_bytes()

        def boom(req, timeout=None):
            raise fp.urllib.error.HTTPError(req.full_url, 404, 'Not Found', {}, None)

        fp.urlopen = boom
        err = io.StringIO()
        with redirect_stderr(err):
            code = fp.main(['--data-dir', str(self.data_dir)], now='2026-12-29T07:20:00Z')
        self.assertEqual(code, 1)
        self.assertIn('HTTP 404', err.getvalue())
        self.assertEqual((self.data_dir / 'player.json').read_bytes(), before_player)
        self.assertEqual((self.data_dir / 'player_history.json').read_bytes(), before_history)

        # Invalid JSON also fails cleanly.
        fp.urlopen = lambda req, timeout=None: FakeResponse(b'not json')
        err = io.StringIO()
        with redirect_stderr(err):
            code = fp.main(['--data-dir', str(self.data_dir)], now='2026-12-29T07:20:00Z')
        self.assertEqual(code, 1)
        self.assertIn('invalid JSON', err.getvalue())
        self.assertEqual((self.data_dir / 'player.json').read_bytes(), before_player)

    def test_retry_on_5xx_then_success(self):
        attempts = []

        def flaky(req, timeout=None):
            attempts.append(1)
            if len(attempts) < 3:
                raise fp.urllib.error.HTTPError(req.full_url, 503, 'Service Unavailable', {}, None)
            return FakeResponse(FIXTURE)

        sleeps = []
        data = fp.fetch_json('https://example.invalid', opener=flaky, sleep=sleeps.append)
        self.assertEqual(data['name'], 'VEYx99N')
        self.assertEqual(len(attempts), 3)
        self.assertEqual(sleeps, [1, 2])

    def test_truncated_body_is_retried_then_reported_as_fetch_error(self):
        class Truncated:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self):
                raise http.client.IncompleteRead(b'partial')

        sleeps = []
        with self.assertRaises(fp.FetchError) as ctx:
            fp.fetch_json('https://example.invalid',
                          opener=lambda req, timeout=None: Truncated(),
                          retries=2, sleep=sleeps.append)
        self.assertIn('IncompleteRead', str(ctx.exception))
        self.assertEqual(sleeps, [1])

    def test_dry_run_writes_nothing(self):
        code, out, err, _ = self._run(argv=['--dry-run'])
        self.assertEqual(code, 0, err)
        self.assertIn('[dry-run]', out)
        self.assertIn('VEYx99N', out)
        self.assertFalse(self.data_dir.exists() and any(self.data_dir.iterdir()))

    def test_url_override_and_quiet(self):
        code, out, err, calls = self._run(argv=['--url', 'https://example.test/api', '--quiet'])
        self.assertEqual(code, 0, err)
        self.assertEqual(calls, ['https://example.test/api'])
        self.assertEqual(out, '')
        doc = json.loads((self.data_dir / 'player.json').read_text())
        self.assertEqual(doc['source'], 'https://example.test/api')


if __name__ == '__main__':
    unittest.main(verbosity=2)
