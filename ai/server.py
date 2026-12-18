"""Local inference server; episode results are acknowledged before reset."""

import asyncio
import json

import torch
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from model import TankBrain
from protocol import GameResult, Sequence

brain = TankBrain()


async def receive_messages(connection):
    sequence = Sequence()
    print("Game connected!")
    try:
        async for message in connection:
            result = GameResult.parse(json.loads(message))
            sequence.accept(result)
            if result.terminated or result.truncated:
                response = {"type": "reset", "requestId": result.request_id}
                print(f"Episode {result.episode}: reward={result.reward}, steps={result.step}")
            else:
                with torch.no_grad():
                    values = brain(torch.tensor(result.observation, dtype=torch.float32))
                    action = int(values.argmax().item())
                response = {"type": "action", "requestId": result.request_id, "action": action}
            await connection.send(json.dumps(response))
    except (ValueError, ConnectionClosed) as error:
        print(f"Session aborted: {error}")
        await connection.close(code=1008, reason="Invalid or interrupted training session")


async def main():
    async with serve(receive_messages, "127.0.0.1", 8765) as endpoint:
        print("Waiting for the game at ws://127.0.0.1:8765")
        await endpoint.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("Server stopped.")
