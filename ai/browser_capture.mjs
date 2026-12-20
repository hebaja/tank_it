// This self-contained factory is also injected into Chrome via Function.toString.
export function createCapture(
    observationSize,
    keepTrace = false,
    traceLimit = 50000,
) {
    const data = {
        sent: [],
        received: [],
        summary: {
            steps: 0,
            episodes: 0,
            wins: 0,
            timeouts: 0,
            observationsValid: true,
            resetsValid: true,
            sequenceValid: true,
            lastRequestId: 0,
            stopped: false,
            traceTruncated: false,
        },
    };
    const record = (list, message) => {
        if (keepTrace) {
            if (list.length < traceLimit) list.push(message);
            else data.summary.traceTruncated = true;
        } else {
            list.push(message);
            if (list.length > 5) list.shift();
        }
    };
    return {
        data,
        sent(message) {
            const s = data.summary,
                r = message.result;
            s.sequenceValid &&= message.requestId === s.lastRequestId + 1;
            s.lastRequestId = message.requestId;
            if (message.type === 'step_result') {
                s.steps++;
                s.observationsValid &&=
                    Array.isArray(r.observation) &&
                    r.observation.length === observationSize &&
                    r.observation.every(Number.isFinite);
                s.wins += +(
                    r.endedByDestruction &&
                    (r.info.outcome ? r.info.outcome === 'win' : r.reward > 0)
                );
                s.timeouts += +r.timeLimitReached;
            } else if (message.type === 'reset') {
                s.episodes++;
                s.resetsValid &&= message.step === 0 && r.reward === 0;
            }
            record(data.sent, message);
        },
        received(message) {
            if (message.type === 'stop') data.summary.stopped = true;
            record(data.received, message);
        },
    };
}
