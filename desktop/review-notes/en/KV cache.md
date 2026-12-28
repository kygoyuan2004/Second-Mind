# Does the model reread everything at every step?

In autoregressive generation, the output of one step determines the input to the next.
The KV cache reuses earlier keys and values instead of computing them again at every step.
When decoding one token, the current query attends to both past and current keys and values.

Longer histories need more cache space.
