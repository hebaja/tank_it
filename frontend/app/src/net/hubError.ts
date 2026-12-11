// SignalR wraps a server HubException as "An unexpected error occurred
// invoking 'X' on the server. HubException: <message>".
const HUB_EXCEPTION_MARKER = 'HubException: ';

/** The server's own message for a failed hub call, ready to show in the UI. */
export function hubErrorMessage(err: unknown): string {
    const message = err instanceof Error ? err.message : String(err);
    const marker = message.lastIndexOf(HUB_EXCEPTION_MARKER);
    return marker === -1
        ? message
        : message.slice(marker + HUB_EXCEPTION_MARKER.length);
}
