import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCapture } from './browser_capture.mjs';

const step = (requestId) => ({
    type: 'step_result',
    requestId,
    step: requestId,
    result: {
        observation: Array(36).fill(0),
        reward: 0,
        endedByDestruction: false,
        timeLimitReached: false,
        info: { outcome: 'running' },
    },
});

test('aggregates 250000 decisions with bounded default memory and payload', () => {
    const capture = createCapture(36);
    for (let i = 1; i <= 250000; i++) {
        capture.sent(step(i));
        capture.received({ type: 'action', requestId: i, action: 1 });
    }
    capture.received({ type: 'stop', requestId: 250000 });
    assert.equal(capture.data.summary.steps, 250000);
    assert.equal(capture.data.sent.length, 5);
    assert.equal(capture.data.received.length, 5);
    assert.equal(capture.data.summary.stopped, true);
    assert.equal(capture.data.summary.sequenceValid, true);
    assert(JSON.stringify(capture.data).length < 10000);
});

test('validates all records, including errors no longer retained in the tail', () => {
    const capture = createCapture(36);
    const invalid = step(2);
    invalid.result.observation = [NaN];
    capture.sent(invalid);
    capture.sent({
        type: 'reset',
        requestId: 3,
        step: 9,
        result: { reward: 2 },
    });
    for (let i = 4; i < 20; i++) capture.sent(step(i));
    assert.equal(capture.data.summary.sequenceValid, false);
    assert.equal(capture.data.summary.observationsValid, false);
    assert.equal(capture.data.summary.resetsValid, false);
});

test('explicit traces retain records up to the stated limit and flag overflow', () => {
    const capture = createCapture(36, true, 10);
    for (let i = 1; i <= 11; i++) capture.sent(step(i));
    assert.equal(capture.data.sent.length, 10);
    assert.equal(capture.data.summary.traceTruncated, true);
});
