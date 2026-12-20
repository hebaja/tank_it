import copy
import unittest

from protocol import GameResult, Sequence


def message(kind="reset", request=1, episode=1, step=0, terminal=False, truncated=False, reward=0):
    return {"type": kind, "requestId": request, "episode": episode, "step": step,
            "result": {"observation": [0, 0, 0.93, 1, 0, 0], "reward": reward,
                       "endedByDestruction": terminal, "timeLimitReached": truncated, "info": {}}}


class ProtocolTests(unittest.TestCase):
    def test_episode_sequence_and_timeout_reset(self):
        sequence = Sequence()
        for value in [message(), message("step_result", 2, step=1, truncated=True), message(request=3, episode=2)]:
            sequence.accept(GameResult.parse(value))

    def test_duplicate_and_cross_episode_transition_rejected(self):
        sequence = Sequence()
        sequence.accept(GameResult.parse(message()))
        for value in [message(), message("step_result", 2, episode=2, step=1), message(request=2, episode=2)]:
            with self.assertRaises(ValueError):
                sequence.accept(GameResult.parse(value))

    def test_terminal_requires_reset(self):
        sequence = Sequence()
        sequence.accept(GameResult.parse(message()))
        sequence.accept(GameResult.parse(message("step_result", 2, step=1, terminal=True, reward=50)))
        with self.assertRaises(ValueError):
            sequence.accept(GameResult.parse(message("step_result", 3, step=2)))
        sequence.accept(GameResult.parse(message(request=3, episode=2)))

    def test_bad_data_rejected(self):
        for key, value in [("observation", [0]), ("observation", [float('nan')] * 6),
                           ("observation", [True] * 6), ("reward", float('inf')),
                           ("endedByDestruction", 1), ("info", [])]:
            data = copy.deepcopy(message())
            data['result'][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                GameResult.parse(data)

    def test_reset_cannot_have_reward_or_terminal_flags(self):
        for value in [message(reward=50), message(terminal=True), message(truncated=True), message(step=1)]:
            with self.assertRaises(ValueError):
                GameResult.parse(value)


if __name__ == '__main__':
    unittest.main()
