import { Color } from '../game/config/color.ts';
import type { GameMode } from './contracts.ts';
import { GameAuth, stripTicketFromUrl } from './gameAuth.ts';

export interface SessionConfig {
    /** Local Play: the match runs in this browser, without the server. */
    local: boolean;
    roomId: string;
    localColor: Color;
    hubUrl?: string;
    champId?: string;
    mode: GameMode;
    /** Single-use lobby ticket; exchanged for the game's own JWT pair. */
    ticket?: string;
    /** One-use authorization to transfer the selected seat from lobby to game. */
    seatTransferToken?: string;
}

const params = new URLSearchParams(window.location.search);

export const sessionConfig: SessionConfig = {
    local: params.get('local') === '1',
    roomId: params.get('roomId') ?? 'local-dev-room',
    localColor: (params.get('color') as Color) ?? Color.blue,
    hubUrl: params.get('hubUrl') ?? undefined,
    champId: params.get('champId') ?? undefined,
    mode: params.get('mode') === 'championship' ? 'championship' : 'single',
    ticket: params.get('ticket') ?? undefined,
    seatTransferToken: params.get('seatTransferToken') ?? undefined,
};

stripTicketFromUrl();

/** Identity of this player for the hub connection (registered or guest). */
export const gameAuth = new GameAuth(sessionConfig.ticket);

export function configureSession(overrides: Partial<SessionConfig>) {
    Object.assign(sessionConfig, overrides);
}
