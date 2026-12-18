import { afterEach, describe, expect, it, vi } from 'vitest';

const starts = vi.hoisted(() => ({
    normal: vi.fn(),
    training: vi.fn(),
    full: vi.fn(),
}));

vi.mock('./game/main', () => ({
    default: starts.normal,
    StartTrainingGame: starts.training,
    StartFullArenaGame: starts.full,
}));

afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
});

describe('standalone game entry', () => {
    it.each(['?fullTraining=1', '?practice=1'])(
        'opens the full arena explicitly (%s)',
        async (search) => {
            vi.stubGlobal('window', { location: { search } });
            await import('./main');
            expect(starts.full).toHaveBeenCalledExactlyOnceWith(
                'game-container',
            );
            expect(starts.normal).not.toHaveBeenCalled();
        },
    );
    it('keeps the normal game as the default', async () => {
        vi.stubGlobal('window', { location: { search: '' } });
        await import('./main');
        expect(starts.normal).toHaveBeenCalledExactlyOnceWith('game-container');
        expect(starts.training).not.toHaveBeenCalled();
    });

    it('opens the training scene only when explicitly requested', async () => {
        vi.stubGlobal('window', { location: { search: '?training=1' } });
        await import('./main');
        expect(starts.training).toHaveBeenCalledExactlyOnceWith(
            'game-container',
        );
        expect(starts.normal).not.toHaveBeenCalled();
    });

    it('does not enable training for training=0', async () => {
        vi.stubGlobal('window', { location: { search: '?training=0' } });
        await import('./main');
        expect(starts.normal).toHaveBeenCalledOnce();
        expect(starts.training).not.toHaveBeenCalled();
    });
});
