import torch
from torch import nn

class TankBrain(nn.Module):
    def __init__(self, observation_size=6, hidden_size=32):
        super().__init__()
        self.hidden1 = nn.Linear(observation_size, hidden_size)
        self.hidden2 = nn.Linear(hidden_size, hidden_size)
        self.output = nn.Linear(hidden_size, 6)
        self.relu = nn.ReLU()

    def forward(self, observation):
        x = self.relu(self.hidden1(observation))
        x = self.relu(self.hidden2(x))
        return self.output(x)
