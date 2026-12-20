import asyncio
import contextlib
import io
import unittest
from types import SimpleNamespace

from run_experiment import parser, run, wait_ready, wait_successful


class ExperimentTests(unittest.TestCase):
    def test_failed_child_is_not_hidden_behind_a_hung_browser(self):
        async def check():
            async def failed():return 1
            async def hung():await asyncio.Event().wait()
            with self.assertRaisesRegex(RuntimeError,'code 1'):
                await asyncio.wait_for(wait_successful([SimpleNamespace(wait=failed),SimpleNamespace(wait=hung)]),timeout=.5)
        asyncio.run(check())
    def test_parser_keeps_scenario_and_network_seeds_separate(self):
        args = parser().parse_args(['train', '--run-dir', 'unused', '--scenario-seed', '2026', '--seed', '42'])
        self.assertEqual(args.scenario_seed, 2026)
        self.assertEqual(args.seed, 42)
        self.assertFalse(args.realtime)

    def test_waits_for_listening_message_after_startup_output(self):
        async def check():
            reader = asyncio.StreamReader()
            reader.feed_data(b'Loading weights\nWaiting for the game at ws://127.0.0.1:8765\n')
            reader.feed_eof()
            with contextlib.redirect_stdout(io.StringIO()) as output:
                await wait_ready(SimpleNamespace(stdout=reader))
            self.assertIn('Loading weights', output.getvalue())
        asyncio.run(check())

    def test_server_exit_before_ready_is_an_error(self):
        async def check():
            reader = asyncio.StreamReader()
            reader.feed_eof()
            with self.assertRaisesRegex(RuntimeError, 'before.*ready'):
                await wait_ready(SimpleNamespace(stdout=reader))
        asyncio.run(check())

    def test_invalid_timeout_fails_before_process_creation(self):
        args = parser().parse_args(['train', '--run-dir', 'unused', '--timeout-seconds', '0'])
        with self.assertRaises(ValueError):
            asyncio.run(run(args))

    def test_invalid_port_fails_before_process_creation(self):
        for flags in (['--port','0'],['--port','8766'],['--full','--port','65536']):
            args=parser().parse_args(['evaluate','--run-dir','unused',*flags])
            with self.assertRaisesRegex(ValueError,'port'):
                asyncio.run(run(args))

    def test_curriculum_requires_a_valid_full_arena_interval(self):
        for flags in (['--curriculum-every','4'],['--full','--curriculum-every','101'],['--full','--curriculum-every','-1']):
            args=parser().parse_args(['train','--run-dir','unused',*flags])
            with self.assertRaisesRegex(ValueError,'curriculum'):
                asyncio.run(run(args))


if __name__ == '__main__':
    unittest.main()
