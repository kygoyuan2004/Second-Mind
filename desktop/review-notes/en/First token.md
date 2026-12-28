# Waiting to start or waiting for the next line?

Time to first token (TTFT) measures the wait from sending a request to receiving the first token.
The model processes the input prompt in a stage called prefill.
Longer inputs usually take longer to process. Queuing can also add to the wait.

Once generation starts, TPOT or ITL describes the time between subsequent tokens.
This step-by-step generation stage is called decoding.
