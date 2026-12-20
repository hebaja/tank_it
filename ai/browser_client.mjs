// Minimal repeatable CDP client, using the installed Chrome and Node only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Tab {
    constructor(socket) {
        this.socket = socket;
        this.id = 0;
        this.pending = new Map();
        this.errors = [];
        socket.onmessage = (event) => {
            const message = JSON.parse(event.data);
            if (message.id) {
                const pending = this.pending.get(message.id);
                this.pending.delete(message.id);
                if (message.error)
                    pending?.reject(new Error(message.error.message));
                else pending?.resolve(message.result);
            }
            if (message.method === 'Runtime.exceptionThrown')
                this.errors.push(
                    message.params.exceptionDetails.exception?.description ??
                        message.params.exceptionDetails.text,
                );
            if (
                message.method === 'Runtime.consoleAPICalled' &&
                message.params.type === 'error'
            )
                this.errors.push(
                    message.params.args
                        .map((arg) => arg.description ?? arg.value)
                        .join(' '),
                );
        };
    }
    command(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = ++this.id;
            const timeout = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`Browser command timed out: ${method}`));
            }, 10000);
            this.pending.set(id, {
                resolve: (value) => {
                    clearTimeout(timeout);
                    resolve(value);
                },
                reject: (error) => {
                    clearTimeout(timeout);
                    reject(error);
                },
            });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }
    async evaluate(expression) {
        const data = await this.command('Runtime.evaluate', {
            expression,
            returnByValue: true,
            awaitPromise: true,
        });
        if (data.exceptionDetails)
            throw new Error(
                data.exceptionDetails.exception?.description ??
                    data.exceptionDetails.text,
            );
        return data.result?.value;
    }
    async waitFor(expression, timeoutMs = 15000, diagnosticExpression) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            assert.deepEqual(this.errors, [], 'Browser errors');
            const value = await this.evaluate(expression);
            if (value) return value;
            await delay(100);
        }
        let diagnostic;
        if (diagnosticExpression) {
            try {
                diagnostic = await this.evaluate(diagnosticExpression);
            } catch {
                diagnostic = 'unavailable';
            }
        }
        throw new Error(
            `Browser condition timed out: ${expression}${diagnostic ? `; state=${JSON.stringify(diagnostic)}` : ''}`,
        );
    }
    async navigate(url, source = '') {
        await this.command('Runtime.enable');
        await this.command('Page.enable');
        await this.command('Emulation.setFocusEmulationEnabled', {
            enabled: true,
        });
        if (source)
            await this.command('Page.addScriptToEvaluateOnNewDocument', {
                source,
            });
        await this.command('Page.navigate', { url });
    }
    async close() {
        try {
            await this.command('Page.close');
        } catch {}
        this.socket.close();
    }
}

export async function launchBrowser() {
    const profile = await mkdtemp(join(tmpdir(), 'tankit-combat-check-'));
    const process = spawn(
        globalThis.process.env.BROWSER_BIN ?? 'google-chrome',
        [
            '--headless=new',
            '--disable-dev-shm-usage',
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
            '--autoplay-policy=no-user-gesture-required',
            '--use-gl=angle',
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
            '--remote-debugging-port=0',
            `--user-data-dir=${profile}`,
            'about:blank',
            ...(globalThis.process.env.CHROME_NO_SANDBOX === '1'
                ? ['--no-sandbox']
                : []),
        ],
        { stdio: 'ignore' },
    );
    let error;
    process.on('error', (value) => {
        error = value;
    });
    const tabs = [];
    const close = async () => {
        for (const tab of tabs) tab.socket.close();
        process.kill('SIGTERM');
        await Promise.race([
            new Promise((resolve) => process.once('exit', resolve)),
            delay(3000),
        ]);
        if (process.exitCode === null) process.kill('SIGKILL');
        await rm(profile, {
            recursive: true,
            force: true,
            maxRetries: 3,
            retryDelay: 100,
        });
    };
    try {
        let port;
        for (let i = 0; i < 100; i++) {
            if (error) throw error;
            try {
                port = (
                    await readFile(join(profile, 'DevToolsActivePort'), 'utf8')
                ).split('\n')[0];
            } catch {}
            if (port) break;
            await delay(100);
        }
        assert(port, 'Chrome did not start');
        return {
            async tab() {
                const target = await fetch(
                    `http://127.0.0.1:${port}/json/new?about:blank`,
                    { method: 'PUT' },
                ).then((r) => r.json());
                const socket = new WebSocket(target.webSocketDebuggerUrl);
                await new Promise((resolve, reject) => {
                    socket.onopen = resolve;
                    socket.onerror = reject;
                });
                const tab = new Tab(socket);
                tabs.push(tab);
                return tab;
            },
            close,
        };
    } catch (error) {
        await close();
        throw error;
    }
}
