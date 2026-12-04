import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Scene } from 'phaser';
import { GameEvent } from '../config/events';
import {
    MUSIC_TRACKS,
    MUSIC_VOLUME,
    SFX_VOLUME,
    SoundManager,
    type MusicTrack,
} from './SoundManager';

vi.mock('phaser', () => ({
    Sound: {
        Events: {
            COMPLETE: 'complete',
        },
    },
}));

type Handler = (...args: unknown[]) => void;

interface Listener {
    handler: Handler;
    context?: unknown;
}

class FakeEmitter {
    private readonly listeners = new Map<string, Listener[]>();

    on(event: string, handler: Handler, context?: unknown): this {
        const listeners = this.listeners.get(event) ?? [];
        listeners.push({ handler, context });
        this.listeners.set(event, listeners);
        return this;
    }

    off(event: string, handler: Handler, context?: unknown): this {
        const listeners = this.listeners.get(event) ?? [];
        this.listeners.set(
            event,
            listeners.filter(
                (listener) =>
                    listener.handler !== handler ||
                    listener.context !== context,
            ),
        );
        return this;
    }

    emit(event: string, ...args: unknown[]) {
        const listeners = this.listeners.get(event) ?? [];
        listeners.forEach(({ handler, context }) => {
            handler.call(context, ...args);
        });
    }
}

class FakeSound {
    readonly play = vi.fn(() => true);
    readonly destroy = vi.fn();
    readonly setVolume = vi.fn();

    private readonly listeners = new Map<string, Listener[]>();

    constructor(readonly key: string) {}

    once(event: string, handler: Handler, context?: unknown): this {
        const listeners = this.listeners.get(event) ?? [];
        listeners.push({ handler, context });
        this.listeners.set(event, listeners);
        return this;
    }

    off(event: string, handler: Handler, context?: unknown): this {
        const listeners = this.listeners.get(event) ?? [];
        this.listeners.set(
            event,
            listeners.filter(
                (listener) =>
                    listener.handler !== handler ||
                    listener.context !== context,
            ),
        );
        return this;
    }

    emit(event: string) {
        const listeners = this.listeners.get(event) ?? [];
        this.listeners.delete(event);
        listeners.forEach(({ handler, context }) => handler.call(context));
    }
}

class FakeSoundManager {
    readonly sounds: FakeSound[] = [];
    readonly play = vi.fn(() => true);
    readonly add = vi.fn((key: string) => {
        const sound = new FakeSound(key);
        this.sounds.push(sound);
        return sound;
    });
}

interface SoundHarness {
    manager: SoundManager;
    events: FakeEmitter;
    sound: FakeSoundManager;
    intro: FakeSound;
    loop: FakeSound;
}

function createHarness(track: MusicTrack = 'track01'): SoundHarness {
    const sound = new FakeSoundManager();
    const events = new FakeEmitter();
    const scene = {
        events,
        sound,
        time: { addEvent: vi.fn() },
    } as unknown as Scene;
    const manager = new SoundManager(scene, track);

    return {
        manager,
        events,
        sound,
        intro: sound.sounds[0],
        loop: sound.sounds[1],
    };
}

describe('SoundManager music', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('maps random values to the track catalogue', () => {
        const random = vi.spyOn(Math, 'random');
        random
            .mockReturnValueOnce(0)
            .mockReturnValueOnce(0.34)
            .mockReturnValueOnce(0.67);

        expect(SoundManager.pickMusicTrack()).toBe('track01');
        expect(SoundManager.pickMusicTrack()).toBe('track02');
        expect(SoundManager.pickMusicTrack()).toBe('track03');
    });

    it('always picks a track from the catalogue', () => {
        for (const value of [0, 0.1, 0.5, 0.99]) {
            vi.spyOn(Math, 'random').mockReturnValue(value);
            expect(MUSIC_TRACKS).toContain(SoundManager.pickMusicTrack());
        }
    });

    it('preloads every music track', () => {
        const audio = vi.fn();
        const scene = { load: { audio } } as unknown as Scene;

        SoundManager.preload(scene);

        const musicCalls = audio.mock.calls.filter(([key]) =>
            String(key).startsWith('music-'),
        );

        const expected = MUSIC_TRACKS.flatMap((track) => [
            [
                `music-${track}-intro`,
                [
                    `sounds/music/${track}_intro.ogg`,
                    `sounds/music/${track}_intro.mp3`,
                ],
            ],
            [
                `music-${track}-loop`,
                [
                    `sounds/music/${track}_loop.ogg`,
                    `sounds/music/${track}_loop.mp3`,
                ],
            ],
        ]);

        expect(musicCalls).toEqual(expected);
    });

    it('starts the intro and prepares the loop', () => {
        const { sound, intro, loop } = createHarness('track02');

        expect(sound.add).toHaveBeenNthCalledWith(1, 'music-track02-intro', {
            volume: MUSIC_VOLUME,
        });
        expect(sound.add).toHaveBeenNthCalledWith(2, 'music-track02-loop', {
            volume: MUSIC_VOLUME,
            loop: true,
        });
        expect(intro.play).toHaveBeenCalledTimes(1);
        expect(loop.play).not.toHaveBeenCalled();
    });

    it('starts the loop once after the intro completes', () => {
        const { intro, loop } = createHarness();

        intro.emit('complete');

        expect(loop.play).toHaveBeenCalledTimes(1);

        intro.emit('complete');

        expect(loop.play).toHaveBeenCalledTimes(1);
    });

    it('destroys both sounds and ignores completion after shutdown', () => {
        const { manager, intro, loop } = createHarness();

        manager.destroy();
        manager.destroy();

        expect(intro.destroy).toHaveBeenCalledTimes(1);
        expect(loop.destroy).toHaveBeenCalledTimes(1);

        intro.emit('complete');

        expect(loop.play).not.toHaveBeenCalled();
    });

    it('does not restart the previous loop after a new session starts', () => {
        const first = createHarness('track01');
        first.manager.destroy();

        const second = createHarness('track02');

        first.intro.emit('complete');

        expect(first.loop.play).not.toHaveBeenCalled();
        expect(second.intro.play).toHaveBeenCalledTimes(1);

        second.intro.emit('complete');

        expect(second.loop.play).toHaveBeenCalledTimes(1);
    });
});

describe('SoundManager volume', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('applies music volume changes to intro and loop', () => {
        const { events, intro, loop } = createHarness();

        events.emit(GameEvent.ChangeMusicVolume, 0.3);

        expect(intro.setVolume).toHaveBeenLastCalledWith(0.3);
        expect(loop.setVolume).toHaveBeenLastCalledWith(0.3);
    });

    it('ducks and restores the user-selected music volume', () => {
        const { events, intro, loop } = createHarness();

        events.emit(GameEvent.ChangeMusicVolume, 0.6);
        events.emit(GameEvent.MusicDuck);

        expect(intro.setVolume).toHaveBeenLastCalledWith(0.3);
        expect(loop.setVolume).toHaveBeenLastCalledWith(0.3);

        events.emit(GameEvent.MusicRestore);

        expect(intro.setVolume).toHaveBeenLastCalledWith(0.6);
        expect(loop.setVolume).toHaveBeenLastCalledWith(0.6);
    });

    it('keeps ducking when music volume changes while ducked', () => {
        const { events, intro, loop } = createHarness();

        events.emit(GameEvent.MusicDuck);
        events.emit(GameEvent.ChangeMusicVolume, 0.8);

        expect(intro.setVolume).toHaveBeenLastCalledWith(0.4);
        expect(loop.setVolume).toHaveBeenLastCalledWith(0.4);

        events.emit(GameEvent.MusicRestore);

        expect(intro.setVolume).toHaveBeenLastCalledWith(0.8);
        expect(loop.setVolume).toHaveBeenLastCalledWith(0.8);
    });

    it('clamps music volume to the valid range', () => {
        const { events, intro, loop } = createHarness();

        events.emit(GameEvent.ChangeMusicVolume, 2);

        expect(intro.setVolume).toHaveBeenLastCalledWith(1);
        expect(loop.setVolume).toHaveBeenLastCalledWith(1);

        events.emit(GameEvent.ChangeMusicVolume, -1);

        expect(intro.setVolume).toHaveBeenLastCalledWith(0);
        expect(loop.setVolume).toHaveBeenLastCalledWith(0);
    });

    it('plays sfx using the selected sfx volume', () => {
        const { events, sound } = createHarness();

        events.emit(GameEvent.ChangeSfxVolume, 0.5);
        events.emit(GameEvent.ProjectileFireSfx);

        expect(sound.play).toHaveBeenLastCalledWith('tank-fire', {
            volume: 0.5,
        });
    });

    it('keeps relative sfx gains', () => {
        const { events, sound } = createHarness();

        events.emit(GameEvent.ProjectileFireFail);

        expect(sound.play).toHaveBeenLastCalledWith('tank-fire-fail', {
            volume: SFX_VOLUME * 0.25,
        });
    });

    it('applies sfx volume changes to the active warning sound', () => {
        const { manager, events, sound } = createHarness();

        manager.handleDangerWarning();
        const warning = sound.sounds[sound.sounds.length - 1];

        expect(sound.add).toHaveBeenLastCalledWith('danger-warning', {
            volume: SFX_VOLUME * 0.5,
        });

        events.emit(GameEvent.ChangeSfxVolume, 0.2);

        expect(warning.setVolume).toHaveBeenLastCalledWith(0.1);
    });

    it('clamps sfx volume to the valid range', () => {
        const { manager, events, sound } = createHarness();

        manager.handleDangerWarning();
        const warning = sound.sounds[sound.sounds.length - 1];

        events.emit(GameEvent.ChangeSfxVolume, 2);
        expect(warning.setVolume).toHaveBeenLastCalledWith(0.5);

        events.emit(GameEvent.ChangeSfxVolume, -1);
        expect(warning.setVolume).toHaveBeenLastCalledWith(0);
    });

    it('removes volume listeners on destroy', () => {
        const { manager, events, intro, loop } = createHarness();

        manager.destroy();

        events.emit(GameEvent.ChangeMusicVolume, 0.5);
        events.emit(GameEvent.MusicDuck);
        events.emit(GameEvent.MusicRestore);

        expect(intro.setVolume).not.toHaveBeenCalled();
        expect(loop.setVolume).not.toHaveBeenCalled();
    });
});
