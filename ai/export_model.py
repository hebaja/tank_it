"""Export trusted PyTorch combat weights for inference without Python in the game."""

import argparse
import json
import os
import tempfile
from pathlib import Path

import torch

from agent import DQNAgent

FEATURES = [
    'headingSin', 'headingCos', 'enemyDx', 'enemyDy',
    'enemyHeadingSin', 'enemyHeadingCos', 'enemyVx', 'enemyVy',
    'aimSin', 'aimCos', 'canFire', 'ammo', 'slow', 'enemyDistance',
    'waypointDx', 'waypointDy', 'lineOfSight',
    'front', 'frontLeft', 'frontRight', 'left', 'right', 'rear',
    'bulletDx', 'bulletDy', 'bulletVx', 'bulletVy',
    'oilDx', 'oilDy', 'safeDx', 'safeDy', 'unsafe',
    'frontDestructible', 'barrelNearEnemy', 'blocked', 'firePhase',
]


def export_policy(agent, destination):
    if agent.config.observation_size != len(FEATURES) or agent.config.hidden_size != 64:
        raise ValueError('Only the combat-v1 architecture can be released to the full game')
    samples = [[0.] * 36, [0.25] * 36, [i / 18 - 1 for i in range(36)]]
    with torch.no_grad():
        parity = [{'observation': sample, 'values': agent.policy(torch.tensor(sample)).tolist()}
                  for sample in samples]
    payload = {
        'schema': 'combat-v1', 'formatVersion': 1,
        'architecture': [36, 64, 64, 6], 'features': FEATURES,
        'actionDurationMs': 50, 'turnDegrees': 6,
        'training': {'updates': agent.updates, 'decisions': agent.decisions,
                     'demonstrationSteps': agent.config.demonstration_steps,
                     'imitationWeight': agent.config.imitation_weight},
        'layers': [{'weights': layer.weight.detach().tolist(), 'bias': layer.bias.detach().tolist()}
                   for layer in [agent.policy.hidden1, agent.policy.hidden2, agent.policy.output]],
        'parityCases': parity,
    }
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(dir=destination.parent, prefix='.policy-', suffix='.json')
    try:
        with os.fdopen(descriptor, 'w', encoding='utf-8') as stream:
            json.dump(payload, stream, allow_nan=False, separators=(',', ':'))
            stream.write('\n')
        os.replace(temporary, destination)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--checkpoint', required=True)
    parser.add_argument('--output', default='frontend/game/public/models/combat-v1.json')
    args = parser.parse_args()
    export_policy(DQNAgent.load(args.checkpoint), args.output)
    print(f'Combat policy exported to {args.output}')


if __name__ == '__main__':
    main()
