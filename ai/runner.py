"""One local browser session, bounded runs, durable metrics and checkpoints."""

import argparse
import asyncio
import json
import math
import time
from dataclasses import asdict, replace
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import torch
from websockets.asyncio.server import serve

from agent import DQNAgent, DQNConfig
from session import TrainingSession


def parser(mode):
    result = argparse.ArgumentParser(description=f'Tank It local AI {mode}')
    result.add_argument('--episodes', type=int, default=100 if mode == 'train' else 20)
    result.add_argument('--port', type=int, default=8765)
    result.add_argument('--combat-schema',choices=['combat-v1','combat-v2'],default='combat-v1')
    result.add_argument('--balance-imitation',action='store_true')
    result.add_argument('--seed', type=int, default=42)
    result.add_argument('--run-dir', type=Path)
    result.add_argument('--checkpoint', type=Path, help='Load trusted weights and optimizer state')
    result.add_argument('--policy', choices=['greedy', 'random', 'compare'], default='greedy')
    result.add_argument('--batch-size', type=int, default=64)
    result.add_argument('--learning-starts', type=int, default=256)
    result.add_argument('--learning-rate', type=float, default=0.001)
    result.add_argument('--epsilon-decay-steps', type=int, default=10000)
    result.add_argument('--observation-size', type=int, default=6)
    result.add_argument('--hidden-size', type=int, default=32)
    result.add_argument('--demonstration-steps', type=int, default=0)
    result.add_argument('--imitation-weight', type=float, default=0)
    result.add_argument('--connect-timeout', type=float, default=120)
    result.add_argument('--message-timeout', type=float, default=60)
    return result


async def run(mode, args):
    started_at = datetime.now(timezone.utc).isoformat()
    started = time.perf_counter()
    if args.episodes < 1 or not 1 <= args.port <= 65535:
        raise ValueError("Invalid episode count or port")
    if any(not math.isfinite(value) or value <= 0 for value in (args.connect_timeout, args.message_timeout)):
        raise ValueError("Timeouts must be positive")
    if mode == 'train' and args.policy != 'greedy':
        raise ValueError("Training uses epsilon-greedy action selection")
    if mode == 'evaluate' and args.policy != 'random' and args.checkpoint is None:
        raise ValueError("Greedy evaluation requires --checkpoint")
    torch.set_num_threads(1)
    agent = DQNAgent.load(args.checkpoint) if args.checkpoint else DQNAgent(DQNConfig(
        seed=args.seed, batch_size=args.batch_size, learning_starts=args.learning_starts,
        learning_rate=args.learning_rate, epsilon_decay_steps=args.epsilon_decay_steps,
        observation_size=args.observation_size, hidden_size=args.hidden_size, combat_schema=args.combat_schema,
        demonstration_steps=args.demonstration_steps, imitation_weight=args.imitation_weight))
    directory = args.run_dir or Path('ai/runs') / (datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid4().hex[:8])
    directory.mkdir(parents=True, exist_ok=False)
    metrics = directory / 'episodes.jsonl'
    checkpoint = directory / 'checkpoint.pt'
    if args.balance_imitation:
        if mode != 'train':
            raise ValueError('Imitation balancing can only be changed during training')
        # Explicit opt-in fine-tuning override; dimensions/weights are untouched.
        agent.config = replace(agent.config, balance_imitation=True)
    done, connected = asyncio.Event(), asyncio.Event()
    failures = []
    claimed = False

    def record(row):
        with metrics.open('a', encoding='utf-8') as stream:
            stream.write(json.dumps(row, allow_nan=False) + '\n')
        print(f"Episode {row['episode']}: policy={row['policy']} return={row['return']} steps={row['steps']} updates={row['updates']}", flush=True)
        if mode == 'train' and row['episode'] % 5 == 0:
            agent.save(checkpoint)

    session = TrainingSession(agent, mode, args.episodes, args.policy, args.seed, record)

    async def handle(connection):
        nonlocal claimed
        if claimed:
            await connection.close(code=1008, reason='A training client is already connected')
            return
        claimed = True
        connected.set()
        try:
            while not session.done:
                raw = await asyncio.wait_for(connection.recv(), timeout=args.message_timeout)
                response = session.handle(json.loads(raw))
                await connection.send(json.dumps(response, allow_nan=False))
        except Exception as error:
            failures.append(f'{type(error).__name__}: {error}')
            print(f'Session aborted: {failures[-1]}', flush=True)
            await connection.close(code=1008, reason='Training session aborted')
        finally:
            done.set()

    try:
        async with serve(handle, '127.0.0.1', args.port, max_size=65536):
            print(f'Waiting for the game at ws://127.0.0.1:{args.port}; output={directory}', flush=True)
            await asyncio.wait_for(connected.wait(), timeout=args.connect_timeout)
            await done.wait()
    except asyncio.TimeoutError:
        failures.append('Timed out waiting for the game connection')
    finally:
        if mode == 'train':
            agent.save(checkpoint)
        summary = session.summary()
        summary.update({'seed': args.seed, 'checkpoint': str(args.checkpoint) if args.checkpoint else None,
                        'errors': failures, 'started_at_utc': started_at,
                        'elapsed_seconds': time.perf_counter() - started,
                        'config': asdict(agent.config), 'decisions': agent.decisions,
                        'replay_size': len(agent.memory)})
        with (directory / 'summary.json').open('x', encoding='utf-8') as stream:
            json.dump(summary, stream, indent=2, allow_nan=False)
        print(json.dumps(summary, indent=2), flush=True)
    if failures:
        raise RuntimeError(failures[0])
    return summary


def main(mode):
    args = parser(mode).parse_args()
    try:
        asyncio.run(run(mode, args))
    except KeyboardInterrupt:
        print('Run interrupted. Completed metrics and training checkpoint were preserved.')
    except Exception as error:
        raise SystemExit(f'Run failed: {error}') from error
