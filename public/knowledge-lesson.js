// Captured from the Pi workspace over desktop/review-notes/zh. No model call
// during replay. List numbers and internal evidence IDs become reference links.
// The replay shortens the first question. Recording also asked for a short, two-point answer with citations.
export const studyLesson = {
  "question": "让 AI 总结长文时，等第一个字特别慢。开投机解码有用吗？",
  "model": "Qwen3-4B-Instruct-2507",
  "files": [
    "投机解码.md",
    "首字延迟.md",
    "KV Cache.md"
  ],
  "turns": [
    {
      "question": "让 AI 总结长文时，等第一个字特别慢。开投机解码有用吗？",
      "questionEn": "My AI takes ages to start summarizing a long document. Would speculative decoding help?",
      "blocks": [
        {
          "text": "首字延迟源于预填充阶段，输入越长越费时，与模型处理整段提示词有关。",
          "en": "The wait for the first token comes from prefill. Processing the whole prompt takes longer for longer inputs.",
          "refs": [
            0
          ]
        },
        {
          "text": "投机解码优化解码阶段的TPOT/ITL，可加速后续生成，但不改善预填充。",
          "en": "Speculative decoding can reduce TPOT/ITL during decoding. It speeds up subsequent tokens, with little benefit to prefill.",
          "refs": [
            1
          ]
        }
      ],
      "sources": [
        {
          "file": "首字延迟.md",
          "line": 4,
          "quote": "模型先处理输入的整段提示词，这个阶段叫预填充（Prefill）。",
          "basis": "read"
        },
        {
          "file": "投机解码.md",
          "line": 5,
          "quote": "投机解码主要优化 Decode 的 TPOT/ITL，不会明显加速 Prefill。",
          "basis": "read"
        }
      ],
      "tools": [
        {
          "zh": "在三篇学习笔记中按关键词检索。",
          "en": "Keyword search across three notes."
        },
        {
          "zh": "读取《投机解码》第 1 至 8 行。",
          "en": "Read lines 1 to 8 of Speculative decoding."
        },
        {
          "zh": "读取《首字延迟》第 1 至 8 行。",
          "en": "Read lines 1 to 8 of First token."
        },
        {
          "zh": "核对两处引文，保留笔记名和行号。",
          "en": "Matched two passages to their filenames and line numbers."
        }
      ]
    },
    {
      "question": "投机解码里，谁先猜，谁来验证？这能节省什么？",
      "questionEn": "In speculative decoding, who guesses and who verifies? What does this save?",
      "blocks": [
        {
          "text": "草稿模型先猜后续 token，目标模型验证整段候选。",
          "en": "The draft model predicts upcoming tokens. The target model verifies the whole block.",
          "refs": [
            0
          ]
        },
        {
          "text": "节省串行解码步骤，降低 TPOT/ITL，提升长输出场景下的生成速度。",
          "en": "This saves sequential decoding steps, reducing TPOT/ITL and speeding up long replies.",
          "refs": [
            1
          ]
        }
      ],
      "sources": [
        {
          "file": "投机解码.md",
          "line": 3,
          "quote": "草稿模型先猜几个后续 token，目标模型再一次验证这整段候选。",
          "basis": "retrieval"
        },
        {
          "file": "投机解码.md",
          "line": 4,
          "quote": "一轮能接受多个候选时，目标模型就少走了几次串行步骤。",
          "basis": "retrieval"
        }
      ],
      "tools": [
        {
          "zh": "在三篇学习笔记中按关键词检索。",
          "en": "Keyword search across three notes."
        },
        {
          "zh": "本轮直接引用《投机解码》的命中片段，没有重新打开全文。",
          "en": "The follow-up cites exact matches in Speculative decoding without reopening the note."
        },
        {
          "zh": "核对两处引文，保留笔记名和行号。",
          "en": "Matched two passages to their filenames and line numbers."
        }
      ]
    }
  ]
};
