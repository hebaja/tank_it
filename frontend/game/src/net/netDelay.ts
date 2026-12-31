import type { HubConnection } from '@microsoft/signalr';

type DelayedConnection = Pick<HubConnection, 'send' | 'invoke' | 'on' | 'off'>;
type Handler = Parameters<HubConnection['on']>[1];

const MAX_DELAY_MS = 5_000;

/**
 * Extra ping in ms requested with `?netDelay=150`. Dev server only: production
 * builds always return 0.
 */
export function readNetDelay(
    search: string = globalThis.location?.search ?? '',
    isDev: boolean = import.meta.env.DEV,
): number {
    if (!isDev) return 0;
    const delay = Number(new URLSearchParams(search).get('netDelay'));
    return Number.isFinite(delay)
        ? Math.min(Math.max(delay, 0), MAX_DELAY_MS)
        : 0;
}

/**
 * Makes a hub connection behave as if its ping were `delayMs` higher, to
 * reproduce latency bugs locally. Half of the delay applies to outgoing calls
 * and half to incoming events. Every message waits equally, so order is kept.
 */
export function addNetDelay(conn: DelayedConnection, delayMs: number): void {
    const half = delayMs / 2;
    const wait = () => new Promise<void>((done) => setTimeout(done, half));

    const send = conn.send.bind(conn);
    const invoke = conn.invoke.bind(conn);
    const on = conn.on.bind(conn);
    const off = conn.off.bind(conn) as (event: string, cb?: Handler) => void;

    conn.send = async (method, ...args) => {
        await wait();
        await send(method, ...args);
    };
    conn.invoke = async <T>(method: string, ...args: unknown[]) => {
        await wait();
        const result = await invoke<T>(method, ...args);
        await wait();
        return result;
    };

    const delayed = new Map<string, Map<Handler, Handler>>();
    conn.on = (event: string, handler: Handler) => {
        const handlers = delayed.get(event) ?? new Map<Handler, Handler>();
        if (handlers.has(handler)) return;
        const later: Handler = (...args) => {
            setTimeout(() => {
                // Removed while the event was on its way.
                if (handlers.get(handler) === later) handler(...args);
            }, half);
        };
        handlers.set(handler, later);
        delayed.set(event, handlers);
        on(event, later);
    };
    conn.off = (event: string, handler?: Handler) => {
        const handlers = delayed.get(event);
        if (!handler) {
            handlers?.clear();
            off(event);
            return;
        }
        const later = handlers?.get(handler);
        if (!later) return;
        handlers?.delete(handler);
        off(event, later);
    };
}
