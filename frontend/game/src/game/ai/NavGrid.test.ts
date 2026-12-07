import { describe, expect, it } from 'vitest';
import { NavGrid, TileKind } from './NavGrid';

describe('NavGrid', () => {
    it('finds a straight path on an empty grid', () => {
        const grid = new NavGrid(5, 5, 64);

        const path = grid.findPath({ col: 0, row: 0 }, { col: 3, row: 0 });

        expect(path).toEqual([
            { col: 1, row: 0 },
            { col: 2, row: 0 },
            { col: 3, row: 0 },
        ]);
    });

    it('routes around hard blocks', () => {
        const grid = new NavGrid(3, 3, 64);
        grid.setKind(1, 0, TileKind.Hard);
        grid.setKind(1, 1, TileKind.Hard);

        const path = grid.findPath({ col: 0, row: 0 }, { col: 2, row: 0 });

        expect(path).toContainEqual({ col: 1, row: 2 });
        expect(path[path.length - 1]).toEqual({ col: 2, row: 0 });
    });

    it('goes through a soft block when the detour is long', () => {
        const grid = new NavGrid(15, 15, 64);
        for (let row = 0; row < 14; row++) grid.setKind(7, row, TileKind.Hard);
        grid.setKind(7, 0, TileKind.Soft);

        const path = grid.findPath({ col: 6, row: 0 }, { col: 8, row: 0 });

        expect(path).toEqual([
            { col: 7, row: 0 },
            { col: 8, row: 0 },
        ]);
    });

    it('returns [] when the target is walled off', () => {
        const grid = new NavGrid(3, 3, 64);
        grid.setKind(1, 0, TileKind.Hard);
        grid.setKind(1, 1, TileKind.Hard);
        grid.setKind(1, 2, TileKind.Hard);

        expect(grid.findPath({ col: 0, row: 0 }, { col: 2, row: 0 })).toEqual(
            [],
        );
    });

    it('turns rings below the wall step into walls and dooms the current ring', () => {
        const grid = new NavGrid(15, 15, 64, 2, 5);

        expect(grid.kind(0, 7)).toBe(TileKind.Wall);
        expect(grid.kind(1, 7)).toBe(TileKind.Wall);
        expect(grid.isDoomed(2, 7)).toBe(true);
        expect(grid.isDoomed(3, 7)).toBe(false);
        expect(grid.cost(2, 7)).toBe(Infinity);
        expect(grid.cost(2, 7, true)).toBeLessThan(Infinity);
    });

    it('stops dooming rings after the final step', () => {
        const grid = new NavGrid(15, 15, 64, 6, 5);

        expect(grid.isDoomed(6, 7)).toBe(false);
    });

    it('escapes a doomed ring towards the centre', () => {
        const grid = new NavGrid(15, 15, 64, 1, 5);

        const path = grid.findNearest(
            { col: 1, row: 7 },
            (c, r) =>
                !grid.isDoomed(c, r) && grid.kind(c, r) === TileKind.Empty,
            Infinity,
            true,
        );

        expect(path).toEqual([{ col: 2, row: 7 }]);
    });

    it('checks line of sight against solid tiles', () => {
        const grid = new NavGrid(5, 5, 64);
        grid.setKind(2, 0, TileKind.Soft);

        expect(grid.hasLineOfSight({ x: 32, y: 32 }, { x: 288, y: 32 })).toBe(
            false,
        );
        expect(grid.firstBlocker({ x: 32, y: 32 }, { x: 288, y: 32 })).toEqual({
            col: 2,
            row: 0,
        });
        expect(grid.hasLineOfSight({ x: 32, y: 96 }, { x: 288, y: 96 })).toBe(
            true,
        );
    });
});
