const GAME_URL = import.meta.env.VITE_GAME_URL ?? 'http://localhost:5173';

/** Leaves the lobby for the game page. */
export function openGame(params: URLSearchParams): void {
    window.location.href = `${GAME_URL}?${params.toString()}`;
}
