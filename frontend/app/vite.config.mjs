import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The Terms dialog imports docs/terms-and-conditions.md?raw, which lives above
// this package. Allow the dev server (and Vitest) to read the repo root so the
// rendered document stays the single source of truth.
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

export default defineConfig({
    plugins: [react()],
    server: {
        port: 3000,
        host: true,
        fs: { allow: [repoRoot] },
    },
    test: {
        environment: 'jsdom',
        setupFiles: ['./src/test/setup.ts'],
        restoreMocks: true,
        unstubGlobals: true,
        unstubEnvs: true,
        // First render per worker pays for jsdom + module transforms and can
        // take seconds on a cold cache; the 5s default flakes on busy runners.
        testTimeout: 20_000,
        hookTimeout: 20_000,
    },
});
