import { GameObjects, Scene } from 'phaser';
import { HUD } from '../config/layout';
import { GameEvent } from '../config/events';
import { GAME_CONFIG } from '../config/game';

type SoundChannel = 'music' | 'sfx';

export class SoundPanel extends GameObjects.Container {
    private trackWidth = HUD.gaugeWidth;
    private musicFrameFill: GameObjects.NineSlice;
    private sfxFrameFill: GameObjects.NineSlice;
    private dragging: {
        fill: GameObjects.NineSlice;
        channel: SoundChannel;
    } | null = null;

    static preload(scene: Scene) {
        scene.load.image('panel', 'bars/panel.png');
        scene.load.image('orange_fill', 'bars/orange_fill.png');
        scene.load.image('purple_fill', 'bars/purple_fill.png');
        scene.load.font(
            'PixelifySans-Medium',
            'fonts/PressStart2P-Regular.ttf',
        );
    }

    constructor(scene: Scene) {
        super(scene);

        const bounds = scene.physics.world.bounds;

        const textYOffset = 20;
        const frameX = bounds.width + 80;
        const musicFrameY = bounds.height / 2 - 30;
        const sfxFrameY = bounds.height / 2 + 30;

        const musicFrame = this.buildFrame(scene, frameX, musicFrameY);
        const sfxFrame = this.buildFrame(scene, frameX, sfxFrameY);
        const musicText = this.buildText(
            scene,
            frameX,
            musicFrameY - textYOffset,
            'Music',
        );
        const sfxText = this.buildText(
            scene,
            frameX,
            sfxFrameY - textYOffset,
            'SFX',
        );
        this.musicFrameFill = this.buildFill(
            scene,
            frameX + HUD.fillOffset,
            musicFrameY + 3,
            'orange_fill',
            GAME_CONFIG.music.volume,
        );
        this.sfxFrameFill = this.buildFill(
            scene,
            frameX + HUD.fillOffset,
            sfxFrameY + 3,
            'purple_fill',
            GAME_CONFIG.sfx.volume,
        );

        this.add(this.musicFrameFill);
        this.add(this.sfxFrameFill);

        this.add(musicFrame);
        this.add(sfxFrame);

        this.add(musicText);
        this.add(sfxText);

        this.bindBar(musicFrame, this.musicFrameFill, 'music');
        this.bindBar(sfxFrame, this.sfxFrameFill, 'sfx');

        scene.add.existing(this);

        scene.input.on('pointermove', this.handlePointerMove, this);
        scene.input.on('pointerup', this.handlePointerUp, this);
        scene.input.on('pointerupoutside', this.handlePointerUp, this);
        scene.input.on('gameout', this.handlePointerUp, this);
    }

    private bindBar(
        frame: GameObjects.NineSlice,
        fill: GameObjects.NineSlice,
        channel: SoundChannel,
    ) {
        frame.setInteractive({ useHandCursor: true });
        frame.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
            this.dragging = { fill, channel };
            this.updateFill(pointer, fill, channel);
        });
    }

    private handlePointerMove(pointer: Phaser.Input.Pointer) {
        if (!this.dragging) return;
        this.updateFill(pointer, this.dragging.fill, this.dragging.channel);
    }

    private handlePointerUp() {
        this.dragging = null;
    }

    private updateFill(
        pointer: Phaser.Input.Pointer,
        fill: GameObjects.NineSlice,
        channel: SoundChannel,
    ) {
        const local = this.getLocalPoint(pointer.worldX, pointer.worldY);
        const volume = Math.min(
            1,
            Math.max(0, (local.x - fill.x) / this.trackWidth),
        );

        fill.width = volume * this.trackWidth;
        fill.setVisible(volume > 0);

        if (channel === 'music') {
            this.scene.events.emit(GameEvent.ChangeMusicVolume, volume);
            return;
        }
        this.scene.events.emit(GameEvent.ChangeSfxVolume, volume);
    }

    buildFrame(scene: Scene, x: number, y: number) {
        return scene.add
            .nineslice(
                x,
                y,
                'panel',
                undefined,
                HUD.frameWidth,
                HUD.frameHeight,
                6,
                6,
                6,
                6,
            )
            .setDepth(HUD.depthFrame)
            .setOrigin(0.5, 0);
    }

    buildText(scene: Scene, x: number, y: number, label: string) {
        return scene.add
            .text(x, y, label, {
                fontSize: '18px',
                fontFamily: 'PixelifySans-Medium',
            })
            .setDepth(HUD.depthFrame)
            .setOrigin(0.5, 0);
    }

    buildFill(
        scene: Scene,
        x: number,
        y: number,
        texture: string,
        volume: number,
    ) {
        return scene.add
            .nineslice(
                x,
                y,
                texture,
                undefined,
                volume * this.trackWidth,
                HUD.fillHeight,
                3,
                3,
                4,
                8,
            )
            .setDepth(HUD.depthFill)
            .setOrigin(0, 0)
            .setVisible(volume > 0);
    }

    destroy(fromScene?: boolean) {
        this.scene?.input.off('pointermove', this.handlePointerMove, this);
        this.scene?.input.off('pointerup', this.handlePointerUp, this);
        this.scene?.input.off('pointerupoutside', this.handlePointerUp, this);
        this.scene?.input.off('gameout', this.handlePointerUp, this);
        super.destroy(fromScene);
    }
}
