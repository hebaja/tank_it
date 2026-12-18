"""DQN: action selection is separate from gradient-based learning."""

import math
import os
import random
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path

import torch
from torch import nn

from model import TankBrain
from replay_buffer import ReplayBuffer


@dataclass(frozen=True)
class DQNConfig:
    observation_size: int = 6
    hidden_size: int = 32
    combat_schema: str = 'combat-v1'
    demonstration_steps: int = 0
    imitation_weight: float = 0.0
    balance_imitation: bool = False
    gamma: float = 0.99
    learning_rate: float = 0.001
    batch_size: int = 64
    replay_capacity: int = 20000
    learning_starts: int = 256
    target_update_every: int = 200
    epsilon_start: float = 1.0
    epsilon_end: float = 0.05
    epsilon_decay_steps: int = 10000
    seed: int = 42

    def __post_init__(self):
        if self.observation_size not in (6, 36) or self.hidden_size not in (32, 64):
            raise ValueError("Unsupported observation or hidden layer size")
        if self.combat_schema not in ('combat-v1','combat-v2'):
            raise ValueError('Unsupported combat schema')
        if type(self.balance_imitation) is not bool:
            raise ValueError('Imitation balancing must be boolean')
        if type(self.demonstration_steps) is not int or self.demonstration_steps < 0 or not math.isfinite(self.imitation_weight) or self.imitation_weight < 0:
            raise ValueError("Invalid demonstration configuration")
        for name in ('batch_size', 'replay_capacity', 'learning_starts', 'target_update_every', 'epsilon_decay_steps'):
            if type(getattr(self, name)) is not int or getattr(self, name) < 1:
                raise ValueError(f"{name} must be a positive integer")
        if self.replay_capacity < max(self.batch_size, self.learning_starts):
            raise ValueError("Replay capacity must cover batch size and learning warmup")
        if not (0 <= self.gamma <= 1 and math.isfinite(self.learning_rate) and self.learning_rate > 0):
            raise ValueError("Invalid discount or learning rate")
        if not 0 <= self.epsilon_end <= self.epsilon_start <= 1:
            raise ValueError("Invalid epsilon schedule")


class DQNAgent:
    def __init__(self, config=None):
        self.config = config or DQNConfig()
        self.random = random.Random(self.config.seed)
        with torch.random.fork_rng():
            torch.manual_seed(self.config.seed)
            self.policy = TankBrain(self.config.observation_size, self.config.hidden_size)
            self.target = TankBrain(self.config.observation_size, self.config.hidden_size)
        self.target.load_state_dict(self.policy.state_dict())
        self.target.eval()
        self.target.requires_grad_(False)
        self.optimizer = torch.optim.Adam(self.policy.parameters(), lr=self.config.learning_rate)
        self.loss_function = nn.SmoothL1Loss()
        self.memory = ReplayBuffer(self.config.replay_capacity, self.config.seed)
        self.decisions = 0
        self.updates = 0

    @property
    def epsilon(self):
        fraction = min(1.0, max(0, self.decisions-self.config.demonstration_steps) / self.config.epsilon_decay_steps)
        return self.config.epsilon_start + fraction * (self.config.epsilon_end - self.config.epsilon_start)

    def select_action(self, observation, explore=False):
        epsilon = self.epsilon if explore else 0.0
        if explore:
            self.decisions += 1
        if explore and self.random.random() < epsilon:
            return self.random.randrange(6)
        with torch.no_grad():
            values = self.policy(torch.tensor(observation, dtype=torch.float32))
            if not torch.isfinite(values).all():
                raise ValueError("Network produced non-finite action values")
            return int(values.argmax().item())

    def targets(self, rewards, next_states, terminated):
        # External time limits do not suppress bootstrap. Only terminal destruction does.
        with torch.no_grad():
            future = self.target(next_states).max(dim=1).values
            return rewards + self.config.gamma * future * (~terminated).float()

    def learn(self):
        if len(self.memory) < max(self.config.batch_size, self.config.learning_starts):
            return None
        batch = self.memory.sample(self.config.batch_size)
        states = torch.tensor([item.state for item in batch], dtype=torch.float32)
        actions = torch.tensor([item.action for item in batch], dtype=torch.int64).unsqueeze(1)
        rewards = torch.tensor([item.reward for item in batch], dtype=torch.float32)
        next_states = torch.tensor([item.next_state for item in batch], dtype=torch.float32)
        terminated = torch.tensor([item.endedByDestruction for item in batch], dtype=torch.bool)
        values = self.policy(states)
        estimates = values.gather(1, actions).squeeze(1)
        expected = self.targets(rewards, next_states, terminated)
        loss = self.loss_function(estimates, expected)
        labeled = [i for i,item in enumerate(batch) if item.teacher_action is not None]
        if labeled and self.config.imitation_weight:
            labels = torch.tensor([batch[i].teacher_action for i in labeled],dtype=torch.int64)
            weights = None
            if self.config.balance_imitation:
                counts = torch.bincount(labels, minlength=6).float()
                present = int((counts > 0).sum())
                weights = (len(labels) / (present * counts.clamp_min(1))).clamp(.5,8)
            loss = loss + self.config.imitation_weight * nn.functional.cross_entropy(values[labeled],labels,weight=weights)
        if not torch.isfinite(loss):
            raise ValueError("Training loss is not finite")
        self.optimizer.zero_grad(set_to_none=True)
        loss.backward()
        nn.utils.clip_grad_norm_(self.policy.parameters(), max_norm=10.0, error_if_nonfinite=True)
        self.optimizer.step()
        self.updates += 1
        if self.updates % self.config.target_update_every == 0:
            self.target.load_state_dict(self.policy.state_dict())
        return float(loss.item())

    def save(self, path):
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            'format_version': 1, 'architecture': [self.config.observation_size, self.config.hidden_size, self.config.hidden_size, 6],
            'config': asdict(self.config), 'policy': self.policy.state_dict(),
            'target': self.target.state_dict(), 'optimizer': self.optimizer.state_dict(),
            'decisions': self.decisions, 'updates': self.updates,
        }
        descriptor, temporary = tempfile.mkstemp(prefix='.checkpoint-', suffix='.pt', dir=path.parent)
        os.close(descriptor)
        try:
            torch.save(payload, temporary)
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)

    @classmethod
    def load(cls, path):
        # Never use weights_only=False for checkpoints supplied by third parties.
        payload = torch.load(path, map_location='cpu', weights_only=True)
        if payload.get('format_version') != 1:
            raise ValueError("Incompatible checkpoint format or architecture")
        agent = cls(DQNConfig(**payload['config']))
        if payload.get('architecture') != [agent.config.observation_size,agent.config.hidden_size,agent.config.hidden_size,6]:
            raise ValueError("Incompatible checkpoint format or architecture")
        agent.policy.load_state_dict(payload['policy'])
        agent.target.load_state_dict(payload['target'])
        agent.optimizer.load_state_dict(payload['optimizer'])
        agent.decisions, agent.updates = payload['decisions'], payload['updates']
        # Replay and random-generator state are intentionally not persisted.
        return agent
