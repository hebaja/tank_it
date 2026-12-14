import { describe, expect, it } from 'vitest';
import { hubErrorMessage } from './hubError';

describe('hubErrorMessage', () => {
    it("unwraps the server's HubException message", () => {
        const err = new Error(
            "An unexpected error occurred invoking 'JoinRoom' on the server. HubException: This room is full (4 players).",
        );

        expect(hubErrorMessage(err)).toBe('This room is full (4 players).');
    });

    it('keeps any other error message as is', () => {
        expect(hubErrorMessage(new Error('offline'))).toBe('offline');
        expect(hubErrorMessage('boom')).toBe('boom');
    });
});
