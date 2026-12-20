"""Run one bounded Python/real-browser experiment, waiting for server readiness."""

import argparse
import asyncio
import os
import signal
import sys
from pathlib import Path
from urllib.parse import urlencode


def parser():
    result = argparse.ArgumentParser(description=__doc__)
    result.add_argument('mode', choices=['train', 'evaluate', 'infer'])
    result.add_argument('--run-dir', required=True)
    result.add_argument('--episodes', type=int, default=30)
    result.add_argument('--checkpoint')
    result.add_argument('--policy', choices=['greedy', 'random', 'compare'], default='greedy')
    result.add_argument('--angle-range', type=float, default=0)
    result.add_argument('--scenario-seed', type=int, default=42)
    result.add_argument('--seed', type=int, default=42)
    result.add_argument('--episode-steps', type=int)
    result.add_argument('--learning-rate', type=float, default=0.001)
    result.add_argument('--epsilon-decay-steps', type=int, default=10000)
    result.add_argument('--game-url', default='http://127.0.0.1:5179/')
    result.add_argument('--realtime', action='store_true')
    result.add_argument('--full', action='store_true')
    result.add_argument('--players', type=int, choices=[2,3,4], default=4)
    result.add_argument('--opponent', choices=['random','scripted','mixed'], default='scripted')
    result.add_argument('--wall-start-ms', type=int, default=25000)
    result.add_argument('--wall-interval-ms', type=int, default=10000)
    result.add_argument('--curriculum-every',type=int,default=0)
    result.add_argument('--demonstration-steps', type=int, default=0)
    result.add_argument('--imitation-weight', type=float, default=0)
    result.add_argument('--balance-imitation',action='store_true')
    result.add_argument('--timeout-seconds', type=int, default=900)
    result.add_argument('--port', type=int, default=8765)
    return result


async def wait_ready(process):
    """Wait for the actual listening message, not an arbitrary sleep."""
    while True:
        line = await process.stdout.readline()
        if not line:
            raise RuntimeError('Python exited before the experiment server was ready')
        text = line.decode().rstrip()
        print(text, flush=True)
        if text.startswith('Waiting for the game at '):
            return


async def relay(process):
    async for line in process.stdout:
        print(line.decode().rstrip(), flush=True)


async def wait_successful(processes):
    """A failed server/browser must terminate the experiment promptly."""
    pending={asyncio.create_task(process.wait()) for process in processes}
    try:
        while pending:
            done,pending=await asyncio.wait(pending,return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                code=task.result()
                if code != 0:
                    raise RuntimeError(f'Experiment child exited with code {code}')
    finally:
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending,return_exceptions=True)


async def run(args):
    if args.timeout_seconds < 1:
        raise ValueError('Experiment timeout must be positive')
    if not 1 <= args.port <= 65535 or (not args.full and args.port != 8765):
        raise ValueError('Invalid experiment port (custom ports require the full arena)')
    if args.balance_imitation and (not args.full or args.mode != 'train'):
        raise ValueError('Imitation balancing requires full-arena training')
    if not 0<=args.curriculum_every<=100 or (args.curriculum_every and not args.full):
        raise ValueError('Invalid full-arena curriculum interval')
    root = Path(__file__).resolve().parent.parent
    entry = {'train': 'train.py', 'evaluate': 'evaluate.py', 'infer': 'server.py'}[args.mode]
    arguments = [sys.executable, f'ai/{entry}', '--run-dir', args.run_dir,
                 '--episodes', str(args.episodes), '--policy', args.policy,
                 '--seed', str(args.seed), '--learning-rate', str(args.learning_rate),
                 '--epsilon-decay-steps', str(args.epsilon_decay_steps), '--port', str(args.port)]
    if args.checkpoint:
        arguments += ['--checkpoint', args.checkpoint]
    if args.full:
        arguments += ['--observation-size','36','--hidden-size','64','--combat-schema','combat-v2',
                      '--demonstration-steps',str(args.demonstration_steps),
                      '--imitation-weight',str(args.imitation_weight)]
        if args.balance_imitation:
            arguments += ['--balance-imitation']
    server = await asyncio.create_subprocess_exec(
        *arguments, cwd=root, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    browser = None
    logging = None
    try:
        await asyncio.wait_for(wait_ready(server), timeout=120)
        logging = asyncio.create_task(relay(server))
        query = urlencode({'training': 1, 'trainingFast': 0 if args.realtime else 1,
                           'fullTraining': 1 if args.full else 0, 'players': args.players, 'opponent':args.opponent,
                           'wallStartMs':args.wall_start_ms, 'wallIntervalMs':args.wall_interval_ms,
                           'curriculumEvery':args.curriculum_every,
                           'aiPort':args.port,
                           'trainingAngleRange': args.angle_range, 'trainingSeed': args.scenario_seed,
                           'episodeSteps': args.episode_steps or (1800 if args.full else 300)})
        browser = await asyncio.create_subprocess_exec(
            'node', 'ai/browser_smoke.mjs', args.game_url + '?' + query, cwd=root,
            env={**os.environ, 'AI_MAX_SECONDS': str(args.timeout_seconds), 'AI_SERVER_PORT':str(args.port), 'AI_OBSERVATION_SIZE':'36' if args.full else '6'})
        await asyncio.wait_for(wait_successful([server,browser]),timeout=args.timeout_seconds + 20)
        await logging
    finally:
        for process in (browser, server):
            if process is not None and process.returncode is None:
                process.send_signal(signal.SIGINT)
                try:
                    await asyncio.wait_for(process.wait(), timeout=10)
                except asyncio.TimeoutError:
                    process.kill()
                    await process.wait()
        if logging is not None:
            await logging


if __name__ == '__main__':
    try:
        asyncio.run(run(parser().parse_args()))
    except KeyboardInterrupt:
        print('Experiment interrupted.')
    except Exception as error:
        raise SystemExit(f'Experiment failed: {error}') from error
