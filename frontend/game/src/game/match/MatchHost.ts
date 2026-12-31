/**
 * Runs the match around a `Game` scene: it starts matches, moves the death
 * wall, keeps the score and announces the result, all through scene events.
 * `NetworkManager` relays them to the server, `LocalMatchHost` answers them in
 * the browser.
 */
export interface MatchHost {
    destroy(): void;
}
