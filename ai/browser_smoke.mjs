// Headless Chromium smoke test against an already-running Vite and Python server.
// No extra npm dependencies; Node 22+ supplies fetch and WebSocket.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url =
    process.argv[2] ?? 'http://127.0.0.1:5178/?training=1&episodeSteps=4';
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
                if (String(args[0]).includes(':8765')) {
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
    for (let attempt = 0; attempt < 600; attempt++) {
        await delay(100);
        const evaluated = await command('Runtime.evaluate', {
            expression: 'JSON.stringify(window.__aiSmoke)',
            returnByValue: true,
        });
        if (evaluated.result?.value)
            result = JSON.parse(evaluated.result.value);
        if (
            errors.length ||
            result?.received.some((value) => value.type === 'stop')
        )
            break;
    }
    assert.deepEqual(errors, [], 'Browser exceptions');
    assert(
        result?.received.some((value) => value.type === 'stop'),
        'Run did not finish within 60 seconds',
    );
    const results = result.sent.filter((value) => value.type === 'step_result');
    const resets = result.sent.filter((value) => value.type === 'reset');
    assert(results.length > 0, 'No action results');
    assert(
        results.every(
            (value) =>
                value.result.observation.length === 6 &&
                value.result.observation.every(Number.isFinite),
        ),
    );
    assert(
        resets.every((value) => value.step === 0 && value.result.reward === 0),
    );
    assert(result.sent.every((value, index) => value.requestId === index + 1));
    console.log(
        JSON.stringify(
            {
                status: 'passed',
                steps: results.length,
                episodes: resets.length,
                wins: results.filter((value) => value.result.reward > 0).length,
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
