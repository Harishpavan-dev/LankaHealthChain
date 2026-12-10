# Midnight medical consent contract

`compact/medical-consent.compact` uses the Ledger 9 Compact standard library. The issuer proves authority to create an opaque request. A patient-held Ed25519 key signs grants and revocations, and Compact verifies those signatures against a per-request commitment. The patient key and signature are private witnesses. The public ledger records randomized request and scope commitments, expiration, and state transitions.

Run `pnpm contracts:midnight:compile` with Compact 0.37.0, then `pnpm contracts:midnight:test` to check the compiled circuits. See [Midnight setup](../../MIDNIGHT_SETUP.md) for proof generation, deployment and the synthetic API and email scenario.
