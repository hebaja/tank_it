"""Check real Phaser movement/recharge/reset in realtime and accelerated modes.

This is a scripted test fixture, not a learned policy or training dataset.
Start Vite on port 5178 before executing this file from the repository root.
"""

import asyncio
import json
import math

from websockets.asyncio.server import serve

from protocol import GameResult, Sequence


async def check_mode(accelerated):
    """Drive one finite diagnostic episode, then confirm a clean reset."""
    # Move backward while aligned, turn away, empty the magazine, then wait.
    actions = [2] * 4 + [4] * 6 + [5] * 5 + [0] * 60
    rows = []
    sequence = Sequence()
    complete = asyncio.Event()
    errors = []

    async def handle(connection):
        try:
            while True:
                message = GameResult.parse(json.loads(await connection.recv()))
                sequence.accept(message)
                rows.append(message)
                if message.episode == 2:
                    assert message.kind == 'reset' and message.step == 0
                    assert message.observation[3] == 1 and message.reward == 0
                    response = {'type': 'stop'}
                elif message.truncated:
                    response = {'type': 'reset'}
                else:
                    assert not message.terminated, 'Diagnostic fixture unexpectedly hit the target'
                    response = {'type': 'action', 'action': actions[message.step]}
                await connection.send(json.dumps({**response, 'requestId': message.request_id}))
                if response['type'] == 'stop':
                    break
        except Exception as error:
            errors.append(f'{type(error).__name__}: {error}')
        finally:
            complete.set()

    url = f'http://127.0.0.1:5178/?training=1&episodeSteps={len(actions)}'
    if accelerated:
        url += '&trainingFast=1'
    async with serve(handle, '127.0.0.1', 8765):
        browser = await asyncio.create_subprocess_exec(
            'node', 'ai/browser_smoke.mjs', url,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        try:
            await asyncio.wait_for(complete.wait(), timeout=60)
            stdout, stderr = await asyncio.wait_for(browser.communicate(), timeout=15)
            assert browser.returncode == 0, stderr.decode()
            assert not errors, errors
        finally:
            if browser.returncode is None:
                browser.terminate()
                await browser.wait()
    steps = [row for row in rows if row.kind == 'step_result']
    assert len(steps) == len(actions)
    assert steps[3].observation[2] > rows[0].observation[2], 'Backward movement did not change distance'
    assert any(row.observation[3] == 0 for row in steps), 'Magazine never entered recharge'
    assert steps[-1].observation[3] == 1, 'Magazine did not finish recharge in simulated time'
    assert all(math.isfinite(value) for row in rows for value in row.observation)
    return {
        'mode': 'fixed-60hz' if accelerated else 'realtime',
        'steps': len(steps),
        'first_recharging_step': next(row.step for row in steps if row.observation[3] == 0),
        'recharged_by_step': next(row.step for row in steps if row.step > 15 and row.observation[3] == 1),
        'movement_dy_change': steps[3].observation[2] - rows[0].observation[2],
        'clean_reset': True,
        'browser': json.loads(stdout),
    }


async def main():
    results = [await check_mode(False), await check_mode(True)]
    print(json.dumps({'status': 'passed', 'modes': results}, indent=2))


if __name__ == '__main__':
    asyncio.run(main())
