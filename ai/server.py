import asyncio
import json
import torch

from model import TankBrain
from websockets.asyncio.server import serve

brain = TankBrain()

async def receive_messages(connection):
    print("Jogo conectado!")

    async for message in connection:
        data = json.loads(message)

        observation = torch.tensor(
            data["observation"],
            dtype=torch.float32,
        )

        with torch.no_grad():
            values = brain.forward(observation)
            action = torch.argmax(values).item()

        response = {"action": action}

        await connection.send(json.dumps(response))
        print("Ação enviada:", action)


async def main():
    async with serve(receive_messages, "127.0.0.1", 8765) as server:
        print("Esperando o jogo em ws://127.0.0.1:8765")
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())