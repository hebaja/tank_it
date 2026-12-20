"""Bounded, in-memory replay. No database or generated training data in Git."""

import random
from collections import deque

from experience import Experience


class ReplayBuffer:
    def __init__(self, capacity: int, seed: int = 0):
        if capacity < 1:
            raise ValueError("Replay capacity must be positive")
        self.items = deque(maxlen=capacity)
        self.random = random.Random(seed)

    def push(self, experience: Experience):
        # Copy mutable sensors so callers cannot rewrite recorded history.
        self.items.append(Experience(list(experience.state), experience.action,
                                     experience.reward, list(experience.next_state),
                                     experience.endedByDestruction, experience.timeLimitReached,
                                     experience.teacher_action))

    def sample(self, size: int):
        if size < 1 or size > len(self.items):
            raise ValueError("Invalid replay sample size")
        return self.random.sample(list(self.items), size)

    def __len__(self):
        return len(self.items)
