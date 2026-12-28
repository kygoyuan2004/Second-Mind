import { answerMarkdown, recordedAnswer } from '../public/knowledge-review-format.js';
import { studyLesson } from '../public/knowledge-lesson.js';

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// A static transcript, never a chat form. Build fails if a cited line changes.
export function renderLesson(language, notes) {
  const en = language === 'en';
  const t = (zh, english) => en ? english : zh;
  const lesson = studyLesson;
  const turns = lesson.turns;
  if (turns.length !== 2) throw Error('Two recorded turns required');
  const transcript = answerMarkdown(turns.map(turn => recordedAnswer(turn, language, source => {
    const note = notes[lesson.files.indexOf(source.file)];
    return { path: note.name, line: source.line, quote: note.text.split('\n')[source.line - 1] };
  })), language);
  function renderTurn({ question, questionEn, blocks, sources, tools }, i) {
    const fullQuestion = escape(t(question, questionEn));
    const q = fullQuestion;
    const passages = sources.map((source, j) => {
      const index = lesson.files.indexOf(source.file);
      const note = notes[index];
      const label = t('第 ' + source.line + ' 行', 'Line ' + source.line);
      const id = 'lesson-' + i + '-line-' + j;
      const lines = note.text.split('\n');
      const passage = lines[source.line - 1];
      if (!passage || (!en && (note.name !== source.file || !passage.includes(source.quote)))) {
        throw Error('Source out of sync at ' + note.name + ' ' + label);
      }
      const context = lines.flatMap((text, n) => {
        if (!text || Math.abs(n + 1 - source.line) > 1) return [];
        const number = String(n + 1).padStart(2, '0');
        return `<div class="lesson-line"><span>${number}</span><p>${n + 1 === source.line ? '<mark>' + escape(text) + '</mark>' : escape(text)}</p></div>`;
      }).join('');
      return `<article id="${id}" data-passage="${j}" data-sample="${index}" data-row="${source.line}" tabindex="-1">
        <h3><span>[${j + 1}]</span> ${escape(note.name)} <small>${label}</small></h3>
        ${context}
        <div class="lesson-use interactive">
          <button type="button" class="button primary" data-keep>${t('摘进学习卡片','Save to study note')}</button>
          <button type="button" class="subtle" data-locate>${t('打开整篇笔记','Open full note')}</button>
        </div>
      </article>`;
    });
    const answer = blocks.map(({ text, en: translated, refs }) => {
      const links = refs.map(j => {
        if (!passages[j]) throw Error('Unresolved reply citation');
        return `<a data-reference="${j}" href="#lesson-${i}-line-${j}" aria-label="${t('核对引文 ', 'Open citation ')+ (j + 1)}">[${j + 1}]</a>`;
      });
      return `<p>${escape(t(text, translated))} ${links.join(' ')}</p>`;
    }).join('');
    const other = turns[1-i];
    const target = i ? t('回看第一问','Back to the first question') :
      (t('追问  ', 'Follow up  ') + escape(t(other.question, other.questionEn)));
    return `<div class="lesson-turn" data-turn="${i}">
      <div class="lesson-body">
        <h2 tabindex="-1">${q}</h2>
        <div class="lesson-byline">${escape(lesson.model)}<span>${t('回答节选','Translated excerpt')}</span></div>
        <div class="lesson-answer">${answer}</div>
        <details class="lesson-tools"><summary>${t('查看 AI 怎么查笔记', 'See how the AI searched')}</summary>
        <p>${i ? t('原始提问','Full question') : t('示例问题（已精简）','Example question (abridged)')}　${fullQuestion}</p>
        <ol>${tools.map(step => `<li>${escape(t(step.zh, step.en))}</li>`).join('')}</ol></details>
        <button type="button" class="lesson-continue interactive" data-follow="${1-i}">${target} <span aria-hidden="true">${i ? '↩' : '→'}</span></button>
      </div>
      <div class="lesson-sources">
        <p>${t('笔记原文','Source notes')}<span>${t('点回答里的编号切换','Select a number to switch')}</span></p>
        ${passages.join('')}
        <small class="lesson-check">${i ? t('留意第 4 行的条件。一轮接受多个候选时，目标模型就可以少走几步。','Notice the condition on line 4. The target model can skip steps when it accepts multiple guesses.') : t('《首字延迟》第 5 行还提到了排队。要判断这一次为什么慢，还需看实际耗时。','Queuing can also delay the first token. Check a timing trace before diagnosing a specific request.')}</small>
      </div>
    </div>`;
  }
  return `<section id="lesson" data-sync-key="lesson" aria-labelledby="lesson-heading">
    <div class="lesson-head">
      <h1 id="lesson-heading">${t('AI 问答实录', 'AI answer replay')}</h1>
      <p>${t('取自三篇推理笔记。这里回放本机模型的回答，网页不调用 AI。', 'From three notes on LLM inference. Recorded locally in Chinese. No live AI calls.')}</p>
    </div>
    ${turns.map(renderTurn).join('\n')}
    <div class="lesson-foot">
      <button type="button" data-save-lesson="${escape(transcript)}">${t('保存两轮问答 .md','Save both answers .md')}</button>
      <a href="#study">${t('整理学习卡片','Make a study note')} ↓</a>
      <span>${t('想换个问法？在工作台连接模型后可自由提问。', 'Connect a model in the app to ask your own questions.')}</span>
    </div>
  </section>`;
}
