import { confirmPassage, registerEvidence } from './knowledge-evidence.mjs';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { canReadImages, imageDescription, findImagesDescription, findNoteImages, readNoteImages } from '../note-image-tool.mjs';

export const FIND_NOTE_IMAGES_TOOL = 'mcp__knowledge__FindNoteImages';
export const READ_NOTE_IMAGES_TOOL = 'mcp__knowledge__ReadNoteImages';
import { KNOWLEDGE_SEARCH_TOOL } from './subagent-policy.mjs';

export function createKnowledgeSearchServer(store, task, options = {}) {
  return createSdkMcpServer({
    name: 'knowledge',
    version: '1.0.0',
    instructions: '只读检索当前 Obsidian 知识库；返回相对路径、标题层级和行号范围。',
    alwaysLoad: true,
    tools: [
      tool('CitePassage', '核对实际读到的原文并生成段落引用，把返回的标记原样贴在对应结论后。',
        { path: z.string().min(1).max(4096), quote: z.string().min(1).max(640),
          line: z.number().int().positive().optional() },
        async (input) => {
          try {
            const marker = await confirmPassage(store, task, input);
            return { content: [{ type: 'text', text: marker }] };
          } catch (error) {
            return { isError: true, content: [{ type: 'text', text: error.message }] };
          }
        }, { alwaysLoad: true }),
      ...(canReadImages(store, task) ? [tool('FindNoteImages', findImagesDescription, {
        query: z.string().min(1).max(200), clues: z.array(z.string().min(1).max(24)).min(1).max(8),
      }, async input => {
        try {
          const result = await findNoteImages(store, task, input);
          return { content: [{ type: 'text', text: JSON.stringify(result) }] };
        } catch {
          return { isError: true, content: [{ type: 'text', text: '请检查图片文字设置及输入的关键词。' }] };
        }
      }, { alwaysLoad: true }), tool('ReadNoteImages', imageDescription, {
        path: z.string().min(1).max(4096).describe('需要回读的 Markdown 笔记路径'),
        line: z.number().int().positive().optional(), query: z.string().min(1).max(200).optional(),
        offset: z.number().int().min(0).max(1_000_000).optional(), limit: z.number().int().min(1).max(4).optional(),
      }, async input => {
        try {
          const result = await readNoteImages(store, task, input);
          return { content: [{ type: 'text', text: JSON.stringify(result) }] };
        } catch {
          return { isError: true, content: [{ type: 'text', text: '请用 FindNoteImages 跨笔记找图，查看图片文字传 path 和可选的 line。请检查图片文字设置。' }] };
        }
      }, { alwaysLoad: true })] : []),
      tool(
        'KnowledgeSearch',
        '用新的检索表达式重新查询知识库。适合复杂追问、同义改写、跨文档核验和“列出全部”。不接受根目录或任务模式参数。',
        {
          query: z.string().min(1).max(500).describe('完整、可独立理解的检索查询'),
          offset: z.number().int().min(0).max(10_000).optional().describe('穷举结果的分页起点'),
          limit: z.number().int().min(1).max(50).optional().describe('本页最多返回条数'),
        },
        async ({ query, offset = 0, limit = 20 }) => {
          try {
            task.abortController.signal.throwIfAborted?.();
            const searchOptions = {
              taskMode: task.taskMode.id,
              allowLongQuery: true,
              signal: task.abortController.signal,
            };
            const result = task.hybridSearchEnabled === false
              ? {
                  route: 'legacy',
                  query,
                  results: await store.search(query, searchOptions),
                  diagnostics: {
                    fallback: 'legacy-scan',
                    embeddingUsed: false,
                    rerankerUsed: false,
                  },
                }
              : await store.hybridSearch(query, searchOptions);
            try {
              await options.onRetrieval?.(result, { query, source: 'agent-search' });
            } catch {}
            const total = result.results.length;
            const items = result.results.slice(offset, offset + limit).map((item) => ({
              path: item.path,
              headings: item.headings || (item.heading ? [item.heading] : []),
              startLine: item.startLine,
              endLine: item.endLine,
              lineNumbers: item.lineNumbers,
              snippet: item.snippet,
              relatedPaths: item.relatedPaths || [],
              passages: (item.passages || []).map((p) => ({ ...p, citation: registerEvidence(task, p) })),
            }));
            return {
              content: [{
                type: 'text',
                text: JSON.stringify({
                  route: result.route,
                  exhaustive: Boolean(result.exhaustive),
                  complete: Boolean(result.complete),
                  total,
                  offset,
                  nextOffset: offset + items.length < total ? offset + items.length : null,
                  items,
                }),
              }],
            };
          } catch (error) {
            return {
              isError: true,
              content: [{ type: 'text', text: String(error?.message || '知识库检索失败。') }],
            };
          }
        },
        { alwaysLoad: true },
      ),
    ],
  });
}

export { KNOWLEDGE_SEARCH_TOOL };

export const CITE_PASSAGE_TOOL = 'mcp__knowledge__CitePassage';
