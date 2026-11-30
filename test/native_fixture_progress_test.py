"""Check the macOS fixture watchdog with real child processes and pipes."""
import asyncio
from pathlib import Path
import subprocess
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tool'))
from check_macos_select_semantics import run_fixture


class NativeFixtureProgressTest(unittest.TestCase):
    def run_child(self, source):
        return asyncio.run(run_fixture([sys.executable, '-uc', source], idle_timeout=2))

    def test_slow_transitions_keep_full_output_and_exit_status(self):
        result = self.run_child("""
import sys, time
for state in ('first', 'editable', 'final'):
    print('Checking ' + state)
    time.sleep(0.85)
print('native diagnostic', file=sys.stderr)
sys.exit(3)
""")
        self.assertEqual(result.returncode, 3)
        self.assertEqual(result.stdout.splitlines(), ['Checking first', 'Checking editable', 'Checking final'])
        self.assertEqual(result.stderr.strip(), 'native diagnostic')

    def test_repeating_the_same_state_times_out(self):
        with self.assertRaises(subprocess.TimeoutExpired) as failure:
            self.run_child("""
import sys, time
print('still waiting for the native field', file=sys.stderr)
for _ in range(9):
    print('Checking first')
    time.sleep(0.35)
""")
        self.assertIn(b'Checking first', failure.exception.stdout)
        self.assertIn(b'still waiting for the native field', failure.exception.stderr)


if __name__ == '__main__':
    unittest.main()
