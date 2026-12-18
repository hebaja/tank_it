import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

import torch

from agent import DQNAgent, DQNConfig
from experience import Experience
from session import TrainingSession
from test_protocol import message
from export_model import export_policy


def combat_message(**kwargs):
    data = message(**kwargs)
    data['result']['observation'] = [0.] * 36
    data['result']['info'] = {'schema': 'combat-v2', 'teacherAction': 4}
    return data


class CombatTests(unittest.TestCase):
    def test_balanced_imitation_increases_rare_action_weight_without_changing_the_network(self):
        agent = DQNAgent(DQNConfig(observation_size=36,hidden_size=64,combat_schema='combat-v2',
                                  batch_size=64,learning_starts=64,imitation_weight=4,balance_imitation=True))
        for label in [1]*59+[5]*4+[2]:
            agent.memory.push(Experience([0.]*36,label,0,[0.]*36,False,False,label))
        original=torch.nn.functional.cross_entropy
        with patch('torch.nn.functional.cross_entropy',wraps=original) as loss:
            self.assertTrue(torch.isfinite(torch.tensor(agent.learn())))
            weights=loss.call_args.kwargs['weight']
            self.assertGreater(weights[2],weights[1])
            self.assertLessEqual(float(weights.max()),8)
        self.assertEqual(sum(p.numel() for p in agent.policy.parameters()),6918)
    def test_export_preserves_pytorch_values_and_refuses_legacy_architecture(self):
        agent = self.agent()
        with tempfile.TemporaryDirectory() as directory:
            payload = export_policy(agent, Path(directory) / 'policy.json')
            self.assertEqual((Path(directory)/'policy.json').stat().st_mode & 0o777,0o644)
            with self.assertRaises(ValueError):
                export_policy(DQNAgent(), Path(directory) / 'legacy.json')
        self.assertEqual(payload['architecture'], [36,64,64,6])
        self.assertEqual(len(payload['features']), 36)
        for case in payload['parityCases']:
            values = case['observation']
            for i, layer in enumerate(payload['layers']):
                values = [sum(a*b for a,b in zip(row,values)) + bias
                          for row,bias in zip(layer['weights'],layer['bias'])]
                if i < 2:
                    values = [max(0,v) for v in values]
            for expected, actual in zip(case['values'],values):
                self.assertAlmostEqual(expected, actual, places=5)
    def agent(self, **kwargs):
        return DQNAgent(DQNConfig(observation_size=36, hidden_size=64, combat_schema='combat-v2',
                                  batch_size=2, learning_starts=2, **kwargs))

    def test_architecture_and_checkpoint_are_explicitly_versioned(self):
        agent = self.agent()
        self.assertEqual(sum(p.numel() for p in agent.policy.parameters()), 6918)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'combat.pt'
            agent.save(path)
            restored = DQNAgent.load(path)
        self.assertEqual(restored.config.observation_size, 36)
        self.assertEqual(restored.select_action([0.]*36), agent.select_action([0.]*36))

    def test_demonstrations_are_training_only_and_do_not_leak_into_evaluation(self):
        agent = self.agent(demonstration_steps=10)
        training = TrainingSession(agent)
        self.assertEqual(training.handle(combat_message())['action'], 4)
        self.assertEqual(agent.decisions, 1)
        evaluation = TrainingSession(agent, mode='evaluate')
        data = combat_message()
        greedy = agent.select_action([0.]*36)
        data['result']['info']['teacherAction'] = (greedy+1)%6
        self.assertEqual(evaluation.handle(data)['action'], greedy)
        self.assertEqual(agent.decisions, 1)

    def test_imitation_changes_policy_and_copies_labels_with_the_transition(self):
        agent = self.agent(imitation_weight=2)
        for _ in range(2):
            agent.memory.push(Experience([0.]*36,4,0,[0.]*36,False,False,4))
        self.assertEqual(agent.memory.sample(1)[0].teacher_action, 4)
        for _ in range(40):
            agent.learn()
        self.assertEqual(agent.select_action([0.]*36), 4)

    def test_schema_mismatch_is_rejected_before_creating_an_experience(self):
        session = TrainingSession(self.agent())
        with self.assertRaises(ValueError):
            session.handle(message())
        data = combat_message()
        data['result']['info']['schema'] = 'wrong'
        with self.assertRaises(ValueError):
            session.handle(data)
        self.assertEqual(len(session.agent.memory), 0)

    def test_v1_weights_are_not_silently_released_or_used_with_v2_observations(self):
        old=DQNAgent(DQNConfig(observation_size=36,hidden_size=64))
        with self.assertRaisesRegex(ValueError,'schema'):
            TrainingSession(old).handle(combat_message())
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError,'combat-v2'):
                export_policy(old,Path(directory)/'wrong.json')

    def test_full_match_outcome_does_not_infer_victory_from_a_positive_shaped_reward(self):
        session = TrainingSession(self.agent(), mode='evaluate', episodes=1)
        session.handle(combat_message())
        data = combat_message(kind='step_result', request=2, step=1, terminal=True, reward=3)
        data['result']['info']['outcome'] = 'loss'
        session.handle(data)
        self.assertFalse(session.records[0]['win'])
        self.assertTrue(session.records[0]['loss'])


if __name__ == '__main__':
    unittest.main()
