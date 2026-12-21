# Contributing

Use Node.js 24.13 or newer. No npm install is required. Keep changes scoped to one behavior and add a regression test with node:test. Use fake transports and synthetic identities. Never send messages to real accounts in tests.

For adapters, document authentication, event filtering, deduplication IDs, user and conversation boundaries, outbound behavior and failure cases. Add fixtures for rejected credentials, duplicates, missing fields and disabled sending. Keep private keys on the server. Include English and Simplified Chinese labels for console changes.

Run `node --test` and `node scripts/experiment.js`. Explain any change to the workload or measured output. Include screenshots for UI changes without account details. Submit contributions under the repository's MIT license and preserve upstream attribution.
