import asyncio
import unittest

from runner import parser, run


class RunnerTests(unittest.TestCase):
    def test_training_hyperparameters_can_be_set_explicitly(self):
        args = parser('train').parse_args(['--learning-rate', '0.0003', '--epsilon-decay-steps', '50000'])
        self.assertEqual(args.learning_rate, 0.0003)
        self.assertEqual(args.epsilon_decay_steps, 50000)

    def test_invalid_arguments_fail_before_starting_a_server(self):
        cases = [
            ('train', ['--episodes', '0']),
            ('train', ['--port', '0']),
            ('train', ['--connect-timeout', 'nan']),
            ('train', ['--policy', 'random']),
            ('evaluate', []),
            ('train', ['--learning-rate', '-1']),
            ('train', ['--epsilon-decay-steps', '0']),
        ]
        for mode, arguments in cases:
            with self.subTest(mode=mode, arguments=arguments), self.assertRaises(ValueError):
                asyncio.run(run(mode, parser(mode).parse_args(arguments)))


if __name__ == '__main__':
    unittest.main()
