import tempfile
import unittest
from pathlib import Path

import torch

from agent import DQNAgent, DQNConfig
from experience import Experience
from replay_buffer import ReplayBuffer


def transition(terminal=True, truncated=False):
    return Experience([0.] * 6, 0, 10., [0.] * 6, terminal, truncated)


class ReplayTests(unittest.TestCase):
    def test_capacity_sample_and_sensor_copy(self):
        memory = ReplayBuffer(2)
        item = transition()
        memory.push(item)
        item.state[0] = 999
        self.assertEqual(memory.sample(1)[0].state[0], 0)
        memory.push(transition())
        memory.push(transition())
        self.assertEqual(len(memory), 2)
        self.assertEqual(len(memory.sample(2)), 2)
        with self.assertRaises(ValueError):
            memory.sample(3)


class AgentTests(unittest.TestCase):
    def agent(self, **kwargs):
        return DQNAgent(DQNConfig(batch_size=2, learning_starts=2, target_update_every=2, **kwargs))

    def test_terminal_removes_bootstrap_but_timeout_keeps_it(self):
        agent = self.agent(gamma=0.5)
        with torch.no_grad():
            for parameter in agent.target.parameters():
                parameter.zero_()
            agent.target.output.bias.fill_(2.)
        values = agent.targets(torch.tensor([4., 4.]), torch.zeros(2, 6), torch.tensor([True, False]))
        torch.testing.assert_close(values, torch.tensor([4., 5.]))
        self.assertFalse(values.requires_grad)

    def test_warmup_does_not_update_weights(self):
        agent = self.agent()
        before = {name: tensor.clone() for name, tensor in agent.policy.state_dict().items()}
        agent.memory.push(transition())
        self.assertIsNone(agent.learn())
        self.assertEqual(agent.updates, 0)
        for name, tensor in agent.policy.state_dict().items():
            torch.testing.assert_close(before[name], tensor)

    def test_learning_changes_policy_then_synchronizes_target(self):
        agent = self.agent()
        before = agent.policy.output.bias.detach().clone()
        for _ in range(2):
            agent.memory.push(transition())
        self.assertIsNotNone(agent.learn())
        self.assertFalse(torch.equal(before, agent.policy.output.bias))
        self.assertTrue(torch.equal(before, agent.target.output.bias))
        agent.learn()
        torch.testing.assert_close(agent.policy.output.bias, agent.target.output.bias)
        self.assertTrue(all(item.grad is None for item in agent.target.parameters()))

    def test_greedy_evaluation_does_not_change_epsilon_memory_or_weights(self):
        agent = self.agent()
        actions = [agent.select_action([0.] * 6) for _ in range(10)]
        self.assertEqual(len(set(actions)), 1)
        self.assertEqual(agent.decisions, 0)
        self.assertEqual(len(agent.memory), 0)
        self.assertEqual(agent.updates, 0)

    def test_exploration_schedule_and_valid_actions(self):
        agent = self.agent(epsilon_decay_steps=10)
        actions = [agent.select_action([0.] * 6, explore=True) for _ in range(12)]
        self.assertTrue(all(0 <= action < 6 for action in actions))
        self.assertGreater(len(set(actions)), 1)
        self.assertAlmostEqual(agent.epsilon, 0.05)

    def test_checkpoint_restores_weights_optimizer_and_counters(self):
        agent = self.agent()
        for _ in range(2):
            agent.memory.push(transition())
        agent.learn()
        agent.select_action([0.] * 6, explore=True)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'model.pt'
            agent.save(path)
            restored = DQNAgent.load(path)
        self.assertEqual(restored.updates, agent.updates)
        self.assertEqual(restored.decisions, agent.decisions)
        self.assertEqual(len(restored.memory), 0)
        for name, value in agent.policy.state_dict().items():
            torch.testing.assert_close(value, restored.policy.state_dict()[name])
        self.assertEqual(restored.select_action([0.] * 6), agent.select_action([0.] * 6))

    def test_invalid_config_rejected(self):
        for kwargs in [{'gamma': 2}, {'learning_rate': -1}, {'batch_size': 0}, {'epsilon_end': 2}]:
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                DQNConfig(**kwargs)


if __name__ == '__main__':
    unittest.main()
