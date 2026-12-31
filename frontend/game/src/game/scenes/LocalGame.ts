import type { Position } from '../../net/contracts';
import { LocalMatchHost } from '../match/LocalMatchHost';
import type { MatchHost } from '../match/MatchHost';
import { Game } from './Game';

/** Local Play: the same arena, hosted by this browser instead of the server. */
export class LocalGame extends Game {
    protected createMatchHost(): MatchHost {
        return new LocalMatchHost(this, this.freeTiles());
    }

    /** Tiles without a block or a spawn point. */
    private freeTiles(): Position[] {
        const { width, height, tileWidth, tileHeight } = this.map;
        const taken = new Set(
            [...this.spawnPoints.values()].map(
                ({ x, y }) =>
                    `${Math.floor(x / tileWidth)},${Math.floor(y / tileHeight)}`,
            ),
        );
        const free: Position[] = [];
        for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++)
                if (
                    !taken.has(`${x},${y}`) &&
                    !this.blocksLayer.getTileAt(x, y) &&
                    !this.blocksHardLayer.getTileAt(x, y)
                )
                    free.push({ x, y });
        return free;
    }
}
