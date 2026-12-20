"""Validate browser data before a transition reaches learning code."""

import math
from dataclasses import dataclass


def observation(value):
    if not isinstance(value, list) or len(value) not in (6, 36):
        raise ValueError("Observation must contain six or 36 numbers")
    if any(type(item) not in (int, float) or not math.isfinite(item) for item in value):
        raise ValueError("Observation must contain finite numbers")
    return [float(item) for item in value]


@dataclass(frozen=True)
class GameResult:
    kind: str
    request_id: int
    episode: int
    step: int
    observation: list[float]
    reward: float
    terminated: bool
    truncated: bool
    info: dict

    @classmethod
    def parse(cls, message):
        if not isinstance(message, dict) or message.get("type") not in ("reset", "step_result"):
            raise ValueError("Expected reset or step_result message")
        for field in ("requestId", "episode", "step"):
            if type(message.get(field)) is not int or message[field] < (0 if field == "step" else 1):
                raise ValueError(f"Invalid {field}")
        result = message.get("result")
        if not isinstance(result, dict):
            raise ValueError("Missing step result")
        reward = result.get("reward")
        if type(reward) not in (int, float) or not math.isfinite(reward):
            raise ValueError("Reward must be finite")
        for flag in ("endedByDestruction", "timeLimitReached"):
            if type(result.get(flag)) is not bool:
                raise ValueError(f"Invalid {flag}")
        if not isinstance(result.get("info"), dict):
            raise ValueError("Invalid diagnostic info")
        terminal, truncated = result["endedByDestruction"], result["timeLimitReached"]
        if terminal and truncated:
            raise ValueError("A result cannot be both terminal and truncated")
        if message["type"] == "reset" and (message["step"] != 0 or reward != 0 or terminal or truncated):
            raise ValueError("Reset must start a new episode without reward")
        return cls(message["type"], message["requestId"], message["episode"], message["step"],
                   observation(result.get("observation")), float(reward), terminal, truncated, result["info"])


class Sequence:
    """One outstanding action; no transitions across episode boundaries."""

    def __init__(self):
        self.previous = None

    def accept(self, result):
        previous = self.previous
        if previous is None:
            valid = result.kind == "reset" and result.episode == 1 and result.request_id == 1
        elif result.request_id != previous.request_id + 1:
            valid = False
        elif previous.terminated or previous.truncated:
            valid = result.kind == "reset" and result.episode == previous.episode + 1
        else:
            valid = (result.kind == "step_result" and result.episode == previous.episode
                     and result.step == previous.step + 1)
        if not valid:
            raise ValueError("Out-of-order training message")
        self.previous = result
