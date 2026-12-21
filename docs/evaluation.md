# Request accounting and routing evaluation

## Architecture

![Figure 1. Ingress adapters, session processing, local and model routes, SQLite and operator console](architecture.svg)

**Figure 1. Message and control paths.** Adapters normalize a message into channel, user, conversation, event ID, text and addressing signal. The engine serializes work for each channel–user–conversation tuple. Adding the event ID yields a deduplication key stored for approximately 24 hours. Operator actions use separate credentials. SQLite holds budgets, tickets, event results and a role-level audit log.

Local rules run before inference. A task is a request to generate a response. An attempt is a call to a provider. A failed primary attempt consumes capacity even if the fallback succeeds. When the budget is exhausted, FAQ and ticket routes remain available.

## Reproducible routing experiment

![Figure 2. Model attempts, generated answers and blocked questions in a synthetic workload](requests.svg)

**Figure 2. Request volume under a fixed workload.** The experiment sends 600 unaddressed messages, 300 exact FAQ matches and 100 open questions in that order. Ambient replies are disabled. A fixed clock holds the daily budget constant. The first row is an analytical baseline. The other rows run the engine with a simulated provider.

For $N$ input events and $a_i$ provider attempts for event $i$, total requests $R$ and relative reduction $S$ against one call per event are

$$
R = \sum_{i=1}^{N} a_i, \qquad S = 1 - \frac{R}{N}.
$$

Local routing produces 100 calls for 1,000 inputs in this workload. One simulated HTTP 503 increases the count to 101. With that failure and a cap of 60 calls, **59 of 100 open questions receive generated replies** and 41 receive a local limit notice.

This experiment measures request volume. It cannot predict production savings, latency or answer quality. Token lengths, provider prices, hosting, storage and network charges vary. The demo incurs no external API charges.

```sh
node --test
node scripts/experiment.js
```

[Experiment source](../scripts/experiment.js) · [Raw counts](experiment.json) · [CI runs](https://github.com/TusanWave/Pinqo/actions)


## Interpretation

The workload is deterministic. Running the same sequence twice checks reproducibility, not statistical significance. Silence, exact matches and model-eligible inputs are assigned in advance. There is no classifier quality estimate. The experiment neither samples customer conversations nor evaluates model output.

With disjoint groups of $I$ ignored events, $F$ FAQ hits and $G$ generation candidates, $N=I+F+G$. If all candidates succeed on the first attempt, $R=G$. Under the simulated first-attempt failure and a healthy fallback, the number of completed generations for $G>0$ and a fixed nonnegative request cap $B$ is

$$
C = \min(G, \max(0, B-1)).
$$

This identity assumes adequate task capacity, successful fallback requests, no other in-flight work and no daily reset. At $B=60$ and $G=100$, the engine records 59 model answers and 41 local limit notices. This serves as a consistency check on the request ledger. Real retry patterns, provider throttling and input costs are outside the experiment.
