import unittest

import torch

from agent import DQNAgent, DQNConfig
from session import TrainingSession
from test_protocol import message


class SessionTests(unittest.TestCase):
    def agent(self):
        return DQNAgent(DQNConfig(batch_size=1, learning_starts=1))

    def test_records_correct_transition_and_never_crosses_reset(self):
        agent = self.agent()
        session = TrainingSession(agent, episodes=2)
        action = session.handle(message())['action']
        response = session.handle(message('step_result', 2, step=1, terminal=True, reward=50))
        self.assertEqual(response['type'], 'reset')
        self.assertEqual(len(agent.memory), 1)
        self.assertEqual(agent.memory.items[0].action, action)
        self.assertEqual(agent.memory.items[0].reward, 50)
        self.assertEqual(agent.updates, 1)
        session.handle(message(request=3, episode=2))
        self.assertEqual(len(agent.memory), 1)
        response = session.handle(message('step_result', 4, episode=2, step=1, truncated=True))
        self.assertEqual(response['type'], 'stop')
        self.assertTrue(session.done)
        self.assertEqual(len(agent.memory), 2)
        self.assertTrue(agent.memory.items[1].timeLimitReached)

    def test_compare_runs_random_then_greedy_without_learning(self):
        agent = self.agent()
        weights = {name: value.clone() for name, value in agent.policy.state_dict().items()}
        session = TrainingSession(agent, mode='evaluate', episodes=1, policy='compare')
        session.handle(message())
        session.handle(message('step_result', 2, step=1, truncated=True))
        session.handle(message(request=3, episode=2))
        session.handle(message('step_result', 4, episode=2, step=1, terminal=True, reward=50))
        self.assertEqual([row['policy'] for row in session.records], ['random', 'greedy'])
        self.assertEqual(agent.updates, 0)
        self.assertEqual(session.summary()['updates_during_run'], 0)
        self.assertEqual(agent.decisions, 0)
        self.assertEqual(len(agent.memory), 0)
        self.assertEqual(session.summary()['policies']['greedy']['win_rate'], 1)
        for name, value in weights.items():
            torch.testing.assert_close(value, agent.policy.state_dict()[name])

    def test_bad_transport_message_does_not_create_experience(self):
        agent = self.agent()
        session = TrainingSession(agent)
        session.handle(message())
        with self.assertRaises(ValueError):
            session.handle(message('step_result', 999, step=1))
        self.assertEqual(len(agent.memory), 0)
        self.assertEqual(len(session.records), 0)

    def test_only_finite_completed_episodes_are_reported(self):
        session = TrainingSession(self.agent(), mode='evaluate', policy='random')
        session.handle(message())
        session.handle(message('step_result', 2, step=1, reward=0))
        self.assertEqual(session.summary()['policies'], {})
        self.assertFalse(session.summary()['complete'])


if __name__ == '__main__':
    unittest.main()
