# 知识库问答

> AI 回答可能有误。引文和行号取自回答时的笔记，请核对当前原文。

## 第 1 问

My P99 latency is 1.451 ms. Does that mean only 1% of requests miss a 1 ms deadline? Please answer in two sentences in English.

### AI 回答

No — a P99 of 1.451 ms only means 99% of measured host-side latencies are at or below 1.451 ms, which already exceeds your 1 ms deadline and does \*\*not\*\* imply "only 1% of requests exceed 1 ms" 〔1〕〔2〕. To know the actual deadline miss ratio (the fraction of samples above 1.000 ms), you must count it directly from the raw latency samples, since percentiles and deadline-miss ratio are complementary but distinct metrics 〔3〕〔4〕.

### 笔记原文

- 〔1〕 [[P50、P95 与 P99.md]] · 第 9 行
  > 表示 host 侧测量到的端到端 / host timing（具体覆盖范围取决于 notebook 如何计时）有 99% 不超过 1.451 ms。

- 〔2〕 [[P50、P95 与 P99.md]] · 第 15 行
  > 并\*\*不能推出"只有 1% 超过 1 ms"\*\*。

- 〔3〕 [[P50、P95 与 P99.md]] · 第 17 行
  > 到底有多少样本超过 \*\*1.000 ms\*\*，必须直接从原始样本计算：

- 〔4〕 [[P50、P95 与 P99.md]] · 第 27 行
  > 即所有推理延迟样本中超过 deadline 的样本占比。它和分位数是互补的：分位数告诉你"99% 的样本落在哪个延迟以内"，deadline miss ratio 直接告诉你"超过给定 deadline 的样本占多少"。

## 第 2 问

If 37 of 1,000 requests took longer than 1 ms, what was the timeout rate? One sentence in English, please.

### AI 回答

The timeout rate (deadline miss ratio) was 37/1,000 \= \*\*3.7%\*\*, since it is defined as the fraction of all inference latency samples that exceed the deadline, counted directly from raw samples rather than inferred from percentiles 〔1〕〔2〕.

### 笔记原文

- 〔1〕 [[P50、P95 与 P99.md]] · 第 27 行
  > 即所有推理延迟样本中超过 deadline 的样本占比。它和分位数是互补的：分位数告诉你"99% 的样本落在哪个延迟以内"，deadline miss ratio 直接告诉你"超过给定 deadline 的样本占多少"。

- 〔2〕 [[P50、P95 与 P99.md]] · 第 17 行
  > 到底有多少样本超过 \*\*1.000 ms\*\*，必须直接从原始样本计算：
