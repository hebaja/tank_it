"""Join consecutive game results into experiences without mixing episodes."""

import random

from experience import Experience
from protocol import GameResult, Sequence


class TrainingSession:
    def __init__(self, agent, mode='train', episodes=100, policy='greedy', seed=42, record=None):
        if mode not in ('train', 'evaluate', 'infer') or policy not in ('greedy', 'random', 'compare'):
            raise ValueError("Invalid session mode or policy")
        if type(episodes) is not int or episodes < 1:
            raise ValueError("Episode count must be positive")
        if mode == 'train' and policy != 'greedy':
            raise ValueError("Training uses epsilon-greedy action selection")
        self.agent, self.mode, self.episodes, self.policy = agent, mode, episodes, policy
        self.initial_updates = agent.updates
        self.random = random.Random(seed)
        self.sequence = Sequence()
        self.pending = None
        self.completed = 0
        self.total_reward = 0.0
        self.losses = []
        self.records = []
        self.record = record or (lambda row: None)
        self.done = False

    @property
    def active_policy(self):
        if self.mode == 'train':
            return 'epsilon-greedy'
        if self.policy == 'compare':
            return 'random' if self.completed < self.episodes else 'greedy'
        return self.policy

    def handle(self, message):
        if self.done:
            raise ValueError("Session is already complete")
        result = GameResult.parse(message)
        self.sequence.accept(result)
        if result.kind == 'step_result':
            if self.pending is None:
                raise ValueError("Step result has no matching action")
            state, action = self.pending
            if self.mode == 'train':
                self.agent.memory.push(Experience(state, action, result.reward, result.observation,
                                                  result.terminated, result.truncated))
                loss = self.agent.learn()
                if loss is not None:
                    self.losses.append(loss)
            self.total_reward += result.reward
        self.pending = None
        if result.terminated or result.truncated:
            row = {
                'episode': result.episode, 'policy': self.active_policy,
                'return': self.total_reward, 'steps': result.step,
                'win': result.terminated and result.reward > 0,
                'loss': result.terminated and result.reward < 0,
                'truncated': result.truncated,
                'epsilon': self.agent.epsilon if self.mode == 'train' else 0.0,
                'mean_loss': sum(self.losses) / len(self.losses) if self.losses else None,
                'updates': self.agent.updates,
                'environment': result.info,
            }
            self.records.append(row)
            self.record(row)
            self.completed += 1
            self.total_reward = 0.0
            self.losses = []
            limit = self.episodes * (2 if self.policy == 'compare' else 1)
            self.done = self.completed >= limit
            return {'type': 'stop' if self.done else 'reset', 'requestId': result.request_id}

        if self.active_policy == 'random':
            action = self.random.randrange(6)
        else:
            action = self.agent.select_action(result.observation, explore=self.mode == 'train')
        self.pending = (list(result.observation), action)
        return {'type': 'action', 'requestId': result.request_id, 'action': action}

    def summary(self):
        policies = {}
        for policy in dict.fromkeys(row['policy'] for row in self.records):
            rows = [row for row in self.records if row['policy'] == policy]
            count = len(rows)
            policies[policy] = {
                'episodes': count, 'wins': sum(row['win'] for row in rows),
                'losses': sum(row['loss'] for row in rows),
                'timeouts': sum(row['truncated'] for row in rows),
                'win_rate': sum(row['win'] for row in rows) / count,
                'mean_return': sum(row['return'] for row in rows) / count,
                'mean_steps': sum(row['steps'] for row in rows) / count,
            }
        return {'complete': self.done, 'mode': self.mode, 'updates': self.agent.updates,
                'updates_during_run': self.agent.updates - self.initial_updates, 'policies': policies}
