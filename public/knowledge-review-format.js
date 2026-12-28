// Shared by the authenticated workbench and the offline, single-page trial.
// This module has no browser state, file access or network dependencies.
export const reviewStates = {
  zh: { source: '待归类', learning: '学习要点', done: '已完成', ongoing: '进行中', plan: '仅计划' },
  en: { source: 'Unsorted', learning: 'Key ideas', done: 'Completed', ongoing: 'In progress', plan: 'Planned' },
};

export const maxExcerpts = 30;
export const maxQuote = 640;

// Return a verbatim substring, including a late match even in a very long line.
// Unicode-aware matching preserves offsets for characters such as dotted I.
export function excerptFinder(query = '') {
  const term = query.trim().slice(0, 200);
  const pattern = term && new RegExp(term.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'iu');
  return line => {
    const text = line.trim();
    const hit = pattern ? text.search(pattern) : 0;
    if (hit < 0 || !text) return '';
    let start = hit + term.length <= maxQuote ? 0 : Math.max(0, hit - 100);
    if (/[\uDC00-\uDFFF]/u.test(text.charAt(start))) start--;
    return text.slice(start, start + maxQuote).replace(/[\uD800-\uDBFF]$/u, '');
  };
}

// Do not let a task, HTML tag, image or wiki embed from an excerpt become
// active markup in the user's exported note.
function literal(value) {
  return String(value).replace(/[\\`*_[\]{}<>!|~$^#=]/gu, '\\$&')
    .replace(/^(\s*)([-+]|\d+[.)])(?=\s)/gmu, (_, space, token) =>
      space + token.slice(0, -1) + '\\' + token.slice(-1));
}

function noteLink(path) {
  // Fragments and alias separators would change the target in Obsidian.
  if (/[\r\n[\]|#^<>\\`]/u.test(path) || path !== path.trim()) return literal(path.replace(/[\r\n]/gu, ' '));
  return `[[${path}]]`;
}

function lineHint({ check, line }, en) {
  if (check === 'missing') return en ? 'Changed or ambiguous, check the original' : '原文已变或无法唯一定位，待核对';
  if (check === 'unavailable') return en ? 'Source unavailable, check the original' : '暂时无法读取，待核对';
  if (check === 'verified') return en ? `Line ${line} (rechecked)` : `第 ${line} 行（已复核）`;
  return en ? `Line ${line} at capture` : `摘录时第 ${line} 行`;
}

export function reviewMarkdown({ title, items, next, language = 'zh' }) {
  const en = language === 'en';
  const lines = ['# ' + literal(title.trim() || (en ? 'Notes review' : '笔记回顾')), ''];
  for (const [key, name] of Object.entries(reviewStates[language])) {
    const group = items.filter(item => item.state === key);
    if (!group.length) continue;
    lines.push('## ' + name, '');
    for (const item of group) {
      lines.push(`- ${noteLink(item.path)} · ${lineHint(item, en)}`);
      if (item.comment?.trim()) lines.push('  ' + literal(item.comment.trim()));
      for (const part of literal(item.quote).split('\n')) lines.push('  > ' + part);
      lines.push('');
    }
  }
  const todo = next.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  if (todo.length) lines.push(en ? '## Next steps' : '## 下一步', '', ...todo.map(line => '- [ ] ' + literal(line)), '');
  return lines.join('\n');
}

// Build from an explicit allowlist. Never copy a quote or path to fill a missing comment.
export function briefMarkdown({ title, items, next, language = 'zh' }) {
  const en = language === 'en';
  const lines = [];
  for (const [key, name] of Object.entries(reviewStates[language])) {
    const comments = items.filter(item => item.state === key && item.comment?.trim());
    if (!comments.length) continue;
    lines.push('## ' + (key === 'source' ? (en ? 'Notes' : '备注') : name), '');
    for (const item of comments) lines.push('- ' + literal(item.comment.trim()));
    lines.push('');
  }
  const tasks = next.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  if (tasks.length) lines.push(en ? '## Next steps' : '## 下一步', '', ...tasks.map(text => '- [ ] ' + literal(text)), '');
  if (!lines.length) return '';
  return ['# ' + literal(title.trim() || (en ? 'Notes review' : '笔记回顾')), '', ...lines].join('\n');
}

// Keep just the markers used by the answer. Never export the search results,
// unused passages, attachment data, execution log or raw session identifiers.
export function answerTurn(question, answer, evidence) {
  if (!question?.trim() || !answer?.trim() || !evidence) return null;
  const indices = new Map();
  const sources = [];
  const text = answer.replace(/〔依据[：:]([a-zA-Z0-9_-]{1,64})〕/gu, (_, id) => {
    const ref = Object.hasOwn(evidence, id) && evidence[id];
    if (!ref || typeof ref.path !== 'string' || !ref.path || typeof ref.quote !== 'string' ||
      !ref.quote.trim() || !Number.isSafeInteger(ref.line) || ref.line < 1) return '〔原文依据未核验〕';
    if (!indices.has(id)) {
      sources.push({ path: ref.path, quote: ref.quote, line: ref.line });
      indices.set(id, sources.length);
    }
    return '〔' + indices.get(id) + '〕';
  });
  return sources.length ? { question, text, sources } : null;
}

export function recordedAnswer(turn, language = 'zh', sourceFor = source => ({
  path: source.file, line: source.line, quote: source.quote,
})) {
  const en = language === 'en';
  return {
    question: en ? turn.questionEn : turn.question,
    text: turn.blocks.map(block => (en ? block.en : block.text)
      + block.refs.map(index => '〔' + (index + 1) + '〕').join('')).join('\n\n'),
    sources: turn.sources.map(sourceFor),
  };
}

// The export is a snapshot. Only file references from the evidence registry
// can become wiki links. All model text and user-provided text stay literal.
export function answerMarkdown(turns, language = 'zh') {
  const t = (zh, en) => language === 'en' ? en : zh;
  const lines = [t('# 知识库问答', '# Questions for my notes'), '',
    t('> AI 回答可能有误。引文和行号取自回答时的笔记，请核对当前原文。',
      '> AI answers can contain mistakes. Citations reflect the notes at answer time. Check the current text.'), ''];
  for (const [i, { question, text, sources }] of turns.entries()) {
    lines.push('## ' + t('第 ' + (i + 1) + ' 问', 'Question ' + (i + 1)), '', literal(question.trim()),
      '', '### ' + t('AI 回答', 'AI answer'), '', literal(text.trim()), '', '### ' + t('笔记原文', 'Sources'), '');
    for (const [index, source] of sources.entries()) {
      const file = /^(?:[\\/]|[a-z][a-z0-9+.-]*:)|(?:^|[\\/])\.\.(?:[\\/]|$)/iu.test(source.path)
        ? literal(source.path) : noteLink(source.path);
      const last = source.line + source.quote.split('\n').length - 1;
      const range = last === source.line ? String(source.line) : source.line + t(' 至 ', ' to ') + last;
      lines.push(`- 〔${index + 1}〕 ${file} · ` + t('第 ' + range + ' 行', (last === source.line ? 'Line ' : 'Lines ') + range));
      for (const line of literal(source.quote).split('\n')) lines.push('  > ' + line);
      lines.push('');
    }
  }
  return lines.join('\n');
}
