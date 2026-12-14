import { Scene, Sound } from 'phaser';
import { GameEvent } from '../config/events';
import { GAME_CONFIG } from '../config/game';

export const MUSIC_TRACKS = ['track01', 'track02', 'track03'] as const;
export const MUSIC_VOLUME = GAME_CONFIG.music.volume;
export const SFX_VOLUME = GAME_CONFIG.sfx.volume;
export type MusicTrack = (typeof MUSIC_TRACKS)[number];
type MusicSound = Phaser.Sound.WebAudioSound | Phaser.Sound.HTML5AudioSound;

const FIRE_FAIL_GAIN = 0.25;
const DANGER_WARNING_GAIN = 0.5;

export class SoundManager {
    private scene: Scene;
    private warning?: MusicSound;
    private warningTimer: Phaser.Time.TimerEvent | undefined;
    private musicIntro?: MusicSound;
    private musicLoop?: MusicSound;
    private musicTrack: MusicTrack;
    private isDestroyed: boolean = false;
    private musicVolume: number = MUSIC_VOLUME;
    private sfxVolume: number = SFX_VOLUME;
    private musicDucked: boolean = false;

    static pickMusicTrack(exclude?: MusicTrack) {
        const tracks = exclude
            ? MUSIC_TRACKS.filter((track) => track !== exclude)
            : MUSIC_TRACKS;
        return tracks[Math.floor(Math.random() * tracks.length)];
    }

    static preload(scene: Scene) {
        scene.load.audio('tank-fire', [
            'sounds/sfx/tank_fire.ogg',
            'sounds/sfx/tank_fire.mp3',
        ]);
        scene.load.audio('block-destroy', [
            'sounds/sfx/block_destroy.ogg',
            'sounds/sfx/block_destroy.mp3',
        ]);
        scene.load.audio('barrel-destroy', [
            'sounds/sfx/barrel_destroy.ogg',
            'sounds/sfx/barrel_destroy.mp3',
        ]);
        scene.load.audio('gray-explosion', [
            'sounds/sfx/gray_explosion.ogg',
            'sounds/sfx/gray_explosion.mp3',
        ]);
        scene.load.audio('tank-destroy', [
            'sounds/sfx/tank_destroy.ogg',
            'sounds/sfx/tank_destroy.mp3',
        ]);
        scene.load.audio('tank-fire-fail', [
            'sounds/sfx/tank_fire_fail.ogg',
            'sounds/sfx/tank_fire_fail.mp3',
        ]);
        scene.load.audio('death-wall-explode', [
            'sounds/sfx/death_wall_explode.ogg',
            'sounds/sfx/death_wall_explode.mp3',
        ]);
        scene.load.audio('danger-warning', [
            'sounds/sfx/danger_warning.ogg',
            'sounds/sfx/danger_warning.mp3',
        ]);
        scene.load.audio('option-select', [
            'sounds/sfx/option_select.ogg',
            'sounds/sfx/option_select.mp3',
        ]);
        scene.load.audio('ammo-bar-complete', [
            'sounds/sfx/ammo_bar_complete.ogg',
            'sounds/sfx/ammo_bar_complete.mp3',
        ]);
        scene.load.audio(`music-track01-intro`, [
            `sounds/music/track01_intro.ogg`,
            `sounds/music/track01_intro.mp3`,
        ]);
        scene.load.audio(`music-track01-loop`, [
            `sounds/music/track01_loop.ogg`,
            `sounds/music/track01_loop.mp3`,
        ]);
        scene.load.audio(`music-track02-intro`, [
            `sounds/music/track02_intro.ogg`,
            `sounds/music/track02_intro.mp3`,
        ]);
        scene.load.audio(`music-track02-loop`, [
            `sounds/music/track02_loop.ogg`,
            `sounds/music/track02_loop.mp3`,
        ]);
        scene.load.audio(`music-track03-intro`, [
            `sounds/music/track03_intro.ogg`,
            `sounds/music/track03_intro.mp3`,
        ]);
        scene.load.audio(`music-track03-loop`, [
            `sounds/music/track03_loop.ogg`,
            `sounds/music/track03_loop.mp3`,
        ]);
    }

    constructor(scene: Scene, musicTrack: MusicTrack) {
        this.scene = scene;
        this.musicTrack = musicTrack;
        this.startMusic();

        this.scene.events.on(
            GameEvent.ProjectileFireSfx,
            this.handleProjectileFired,
            this,
        );
        this.scene.events.on(
            GameEvent.BlockDestroySfx,
            this.handleBlockDestroy,
            this,
        );
        this.scene.events.on(
            GameEvent.BarrelDestroySfx,
            this.handleBarrelDestroy,
            this,
        );
        this.scene.events.on(
            GameEvent.ExplosionSmoke,
            this.handleGrayExplosion,
            this,
        );
        this.scene.events.on(
            GameEvent.TankDestroySfx,
            this.handleTankDestroy,
            this,
        );
        this.scene.events.on(
            GameEvent.ProjectileFireFail,
            this.handleProjectileFireFail,
            this,
        );
        this.scene.events.on(
            GameEvent.DeathWallExplode,
            this.handleDeathWallDestroy,
            this,
        );
        this.scene.events.on(
            GameEvent.DangerWarning,
            this.handleDangerWarning,
            this,
        );
        this.scene.events.on(
            GameEvent.DangerWarningFinish,
            this.handleDangerWarningFinish,
            this,
        );
        this.scene.events.on(
            GameEvent.OptionSelect,
            this.handleOptionSelect,
            this,
        );
        this.scene.events.on(
            GameEvent.AmmoBarComplete,
            this.handleAmmoBarComplete,
            this,
        );
        this.scene.events.on(
            GameEvent.ProjectileHitProjectile,
            this.handleProjectileHitProjectile,
            this,
        );
        this.scene.events.on(
            GameEvent.ChangeMusicVolume,
            this.handleChangeMusicVolume,
            this,
        );
        this.scene.events.on(
            GameEvent.ChangeSfxVolume,
            this.handleChangeSfxVolume,
            this,
        );
        this.scene.events.on(GameEvent.MusicDuck, this.duckMusic, this);
        this.scene.events.on(GameEvent.MusicRestore, this.restoreMusic, this);
    }

    handleProjectileFired() {
        this.playSfx('tank-fire');
    }

    handleBlockDestroy() {
        this.playSfx('block-destroy');
    }

    handleBarrelDestroy() {
        this.playSfx('barrel-destroy');
    }

    handleGrayExplosion() {
        this.playSfx('gray-explosion');
    }

    handleTankDestroy() {
        this.playSfx('tank-destroy');
    }

    handleProjectileFireFail() {
        this.playSfx('tank-fire-fail', FIRE_FAIL_GAIN);
    }

    handleDeathWallDestroy() {
        this.playSfx('death-wall-explode');
    }

    handleOptionSelect() {
        this.playSfx('option-select');
    }

    handleAmmoBarComplete() {
        this.playSfx('ammo-bar-complete');
    }

    handleProjectileHitProjectile() {
        this.playSfx('gray-explosion');
    }

    handleChangeMusicVolume(volume: number) {
        this.musicVolume = this.clampVolume(volume);
        this.applyMusicVolume();
    }

    handleChangeSfxVolume(volume: number) {
        this.sfxVolume = this.clampVolume(volume);
        this.warning?.setVolume(this.sfxVolume * DANGER_WARNING_GAIN);
    }

    handleDangerWarning() {
        this.warning ??= this.scene.sound.add('danger-warning', {
            volume: this.sfxVolume * DANGER_WARNING_GAIN,
        }) as MusicSound;
        if (this.warningTimer) return;
        this.warningTimer = this.scene.time.addEvent({
            delay: 1500,
            callback: () => {
                if (this.canPlay()) this.warning?.play();
            },
            loop: true,
        });
    }

    handleDangerWarningFinish() {
        this.warningTimer?.remove();
        this.warningTimer = undefined;
        this.warning?.stop();
        this.warning?.destroy();
        this.warning = undefined;
    }

    private playSfx(key: string, gain: number = 1) {
        if (this.isDestroyed) return;
        if (!this.canPlay()) return;

        this.scene.sound.play(key, {
            volume: this.sfxVolume * gain,
        });
    }

    private clampVolume(volume: number) {
        return Math.min(1, Math.max(0, volume));
    }

    private get currentMusicVolume() {
        return this.musicDucked ? this.musicVolume / 2 : this.musicVolume;
    }

    private canPlay() {
        if (
            typeof document !== 'undefined' &&
            document.visibilityState === 'hidden'
        )
            return false;
        if (this.scene.sound.locked) return false;
        const ctx = (this.scene.sound as Phaser.Sound.WebAudioSoundManager)
            .context;
        return !ctx || ctx.state === 'running';
    }

    private startMusic() {
        const introKey = `music-${this.musicTrack}-intro`;
        const loopKey = `music-${this.musicTrack}-loop`;

        this.musicIntro = this.scene.sound.add(introKey, {
            volume: this.currentMusicVolume,
        }) as MusicSound;
        this.musicLoop = this.scene.sound.add(loopKey, {
            volume: this.currentMusicVolume,
            loop: true,
        }) as MusicSound;

        this.musicIntro.once(Sound.Events.COMPLETE, this.startMusicLoop, this);
        this.musicIntro.play();
    }

    private startMusicLoop() {
        if (this.isDestroyed) return;
        this.musicLoop?.play();
    }

    duckMusic() {
        this.musicDucked = true;
        this.applyMusicVolume();
    }

    restoreMusic() {
        this.musicDucked = false;
        this.applyMusicVolume();
    }

    private applyMusicVolume() {
        if (this.isDestroyed) return;

        const volume = this.currentMusicVolume;
        this.musicIntro?.setVolume(volume);
        this.musicLoop?.setVolume(volume);
    }

    destroy() {
        this.isDestroyed = true;

        this.scene.events.off(
            GameEvent.ProjectileFireSfx,
            this.handleProjectileFired,
            this,
        );
        this.scene.events.off(
            GameEvent.BlockDestroySfx,
            this.handleBlockDestroy,
            this,
        );
        this.scene.events.off(
            GameEvent.BarrelDestroySfx,
            this.handleBarrelDestroy,
            this,
        );
        this.scene.events.off(
            GameEvent.ExplosionSmoke,
            this.handleGrayExplosion,
            this,
        );
        this.scene.events.off(
            GameEvent.TankDestroySfx,
            this.handleTankDestroy,
            this,
        );
        this.scene.events.off(
            GameEvent.ProjectileFireFail,
            this.handleProjectileFireFail,
            this,
        );
        this.scene.events.off(
            GameEvent.DeathWallExplode,
            this.handleDeathWallDestroy,
            this,
        );
        this.scene.events.off(
            GameEvent.DangerWarning,
            this.handleDangerWarning,
            this,
        );
        this.scene.events.off(
            GameEvent.DangerWarningFinish,
            this.handleDangerWarningFinish,
            this,
        );
        this.scene.events.off(
            GameEvent.OptionSelect,
            this.handleOptionSelect,
            this,
        );
        this.scene.events.off(
            GameEvent.AmmoBarComplete,
            this.handleAmmoBarComplete,
            this,
        );
        this.scene.events.off(
            GameEvent.ProjectileHitProjectile,
            this.handleProjectileHitProjectile,
            this,
        );
        this.scene.events.off(
            GameEvent.ChangeMusicVolume,
            this.handleChangeMusicVolume,
            this,
        );
        this.scene.events.off(
            GameEvent.ChangeSfxVolume,
            this.handleChangeSfxVolume,
            this,
        );
        this.scene.events.off(GameEvent.MusicDuck, this.duckMusic, this);
        this.scene.events.off(GameEvent.MusicRestore, this.restoreMusic, this);
        this.musicIntro?.off(Sound.Events.COMPLETE, this.startMusicLoop, this);
        this.musicIntro?.destroy();
        this.musicLoop?.destroy();
        this.musicIntro = undefined;
        this.musicLoop = undefined;
    }

    changeMusic(musicTrack: MusicTrack) {
        if (this.isDestroyed || this.musicTrack === musicTrack) return;

        this.stopMusic();
        this.musicTrack = musicTrack;
        this.startMusic();
    }

    private stopMusic() {
        this.musicIntro?.off(Sound.Events.COMPLETE, this.startMusicLoop, this);
        this.musicIntro?.stop();
        this.musicIntro?.destroy();

        this.musicLoop?.stop();
        this.musicLoop?.destroy();

        this.musicIntro = undefined;
        this.musicLoop = undefined;
    }
}
