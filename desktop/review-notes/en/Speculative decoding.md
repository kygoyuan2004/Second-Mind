# Speeding up generation

A draft model predicts several more tokens. The target model verifies the whole block at once.
Accepting several guesses in one pass saves sequential steps for the target model.
Speculative decoding mainly reduces time per output token. It does little for prefill.
It works especially well for long outputs with low concurrency and memory bandwidth constraints.

If the input is long and the answer short, reading the input can dominate the wait.
