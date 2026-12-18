// Headless Chromium smoke test against an already-running Vite and Python server.
// No extra npm dependencies; Node 22+ supplies fetch and WebSocket.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url =
    process.argv[2] ?? 'http://127.0.0.1:5178/?training=1&episodeSteps=4';
const maxSeconds = Number(process.env.AI_MAX_SECONDS ?? 60);
assert(
    Number.isInteger(maxSeconds) && maxSeconds > 0,
    'Invalid AI_MAX_SECONDS',
);
const profile = await mkdtemp(join(tmpdir(), 'tankit-ai-smoke-'));
const browser = spawn(
    process.env.BROWSER_BIN ?? 'google-chrome',
    [
        '--headless=new',
        '--disable-dev-shm-usage',
        '--disable-background-timer-throttling',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--remote-debugging-port=0',
        `--user-data-dir=${profile}`,
        'about:blank',
        ...(process.env.CHROME_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
    ],
    { stdio: 'ignore' },
);
let browserError;
browser.on('error', (error) => {
    browserError = error;
});
let socket;
let command;
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
        socket?.close();
        browser.kill('SIGTERM');
        process.exit(130);
    });
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
        if (browserError) throw browserError;
        try {
            port = (
                await readFile(join(profile, 'DevToolsActivePort'), 'utf8')
            ).split('\n')[0];
        } catch {}
        if (port) break;
        await delay(100);
    }
    assert(port, 'Browser did not start');
    const targets = await fetch(`http://127.0.0.1:${port}/json`).then(
        (response) => response.json(),
    );
    socket = new WebSocket(
        targets.find((target) => target.type === 'page').webSocketDebuggerUrl,
    );
    await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
    });
    let id = 0;
    const pending = new Map();
    const errors = [];
    socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.id) {
            const request = pending.get(message.id);
            pending.delete(message.id);
            if (message.error)
                request?.reject(new Error(message.error.message));
            else request?.resolve(message.result);
        }
        if (message.method === 'Runtime.exceptionThrown') {
            errors.push(
                message.params.exceptionDetails.exception?.description ??
                    message.params.exceptionDetails.text,
            );
        }
        if (
            message.method === 'Runtime.consoleAPICalled' &&
            message.params.type === 'error'
        ) {
            const description = message.params.args
                .map((arg) => arg.description ?? arg.value)
                .join(' ');
            errors.push(description);
            console.error(description);
        }
    };
    command = (method, params = {}) =>
        new Promise((resolve, reject) => {
            const requestId = ++id;
            const timeout = setTimeout(() => {
                pending.delete(requestId);
                reject(new Error('Browser command timed out'));
            }, 10000);
            pending.set(requestId, {
                resolve: (value) => {
                    clearTimeout(timeout);
                    resolve(value);
                },
                reject: (error) => {
                    clearTimeout(timeout);
                    reject(error);
                },
            });
            socket.send(JSON.stringify({ id: requestId, method, params }));
        });
    await command('Runtime.enable');
    await command('Page.enable');
    await command('Page.addScriptToEvaluateOnNewDocument', {
        source: `
        window.__aiSmoke = { sent: [], received: [] };
        const OriginalSocket = window.WebSocket;
        window.WebSocket = class extends OriginalSocket {
            constructor(...args) {
                super(...args);
                if (String(args[0]).includes(':${Number(process.env.AI_SERVER_PORT ?? 8765)}')) {
                    window.__aiSocket = this;
                    this.addEventListener('message', (event) => window.__aiSmoke.received.push(JSON.parse(event.data)));
                }
            }
            send(data) {
                if (this === window.__aiSocket) window.__aiSmoke.sent.push(JSON.parse(data));
                super.send(data);
            }
        };
    `,
    });
    await command('Page.navigate', { url });
    let result;
    const deadline = Date.now() + maxSeconds * 1000;
    while (Date.now() < deadline) {
        await delay(250);
        const evaluated = await command('Runtime.evaluate', {
            // Não transferir o histórico completo a cada consulta em treinos longos.
            expression:
                'JSON.stringify({ stopped: window.__aiSmoke?.received.some(value => value.type === "stop") })',
            returnByValue: true,
        });
        const progress =
            evaluated.result?.value && JSON.parse(evaluated.result.value);
        if (errors.length || progress?.stopped) break;
    }
    const captured = await command('Runtime.evaluate', {
        expression: 'JSON.stringify(window.__aiSmoke)',
        returnByValue: true,
    });
    if (captured.result?.value) result = JSON.parse(captured.result.value);
    assert.deepEqual(errors, [], 'Browser exceptions');
    assert(
        result?.received.some((value) => value.type === 'stop'),
        `Run did not finish within ${maxSeconds} seconds`,
    );
    const results = result.sent.filter((value) => value.type === 'step_result');
    const resets = result.sent.filter((value) => value.type === 'reset');
    assert(results.length > 0, 'No action results');
    assert(
        results.every(
            (value) =>
                value.result.observation.length ===
                    Number(process.env.AI_OBSERVATION_SIZE ?? 6) &&
                value.result.observation.every(Number.isFinite),
        ),
    );
    assert(
        resets.every((value) => value.step === 0 && value.result.reward === 0),
    );
    assert(result.sent.every((value, index) => value.requestId === index + 1));
    if (process.env.AI_TRACE_PATH) {
        await writeFile(
            process.env.AI_TRACE_PATH,
            JSON.stringify(result, null, 2),
            { flag: 'wx' },
        );
    }
    console.log(
        JSON.stringify(
            {
                status: 'passed',
                steps: results.length,
                episodes: resets.length,
                wins: results.filter(
                    (value) =>
                        value.result.endedByDestruction &&
                        (value.result.info.outcome
                            ? value.result.info.outcome === 'win'
                            : value.result.reward > 0),
                ).length,
                timeouts: results.filter(
                    (value) => value.result.timeLimitReached,
                ).length,
                errors,
            },
            null,
            2,
        ),
    );
} finally {
    if (command) {
        try {
            await command('Runtime.evaluate', {
                expression: 'window.__aiSocket?.close()',
            });
        } catch {}
    }
    socket?.close();
    browser.kill('SIGTERM');
}
