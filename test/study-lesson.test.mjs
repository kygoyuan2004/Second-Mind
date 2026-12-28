import assert from 'node:assert/strict';
import test from 'node:test';
import { readDemoNotes } from '../desktop/demo-vault.mjs';
import { answerMarkdown, answerTurn, recordedAnswer } from '../public/knowledge-review-format.js';
import { studyLesson } from '../public/knowledge-lesson.js';

test('the saved AI answer and follow-up cite actual lines in the bundled study notes', async () => {
  const notes = await readDemoNotes();
  const files = Object.fromEntries(notes.map(({ name, text }) => [name, text.split('\n')]));
  const lesson = studyLesson;
  assert.deepEqual(Object.keys(files), lesson.files);
  assert.equal(lesson.turns.length, 2);
  assert.equal(lesson.question, lesson.turns[0].question);
  assert.ok(lesson.model);
  for (const { sources, question, blocks, tools } of lesson.turns) {
    assert.ok(question && blocks.length > 0 && tools.length > 0);
    assert.ok(sources.length > 0);
    const references = new Set(blocks.flatMap(block => block.refs));
    assert.deepEqual([...references].sort(), sources.map((_, i) => i).sort());
    for (const { file, line, quote } of sources) {
      assert.ok(quote.trim().length >= 5);
      assert.ok(files[file][line - 1].includes(quote), file + ' L' + line);
    }
  }
});

test('answer snapshots keep only cited notes, renumber in order and ignore unknown references', () => {
  const evidence = {
    e1: { path: 'not-shown.md', line: 1, quote: 'not for export' },
    e2: { path: 'Notes/投机解码.md', line: 5, quote: 'A *quoted* line.', sessionId: 'private-id' },
    e3: { path: '首字延迟.md', line: 4, quote: 'A second line.' },
    e4: { path: 'untitled.md', quote: 'no line given' },
  };
  const turn = answerTurn('Why?', '〔依据：e3〕〔依据:e2〕〔依据：e3〕〔依据：missing〕〔依据：e4〕', evidence);
  assert.equal(turn.text, '〔1〕〔2〕〔1〕〔原文依据未核验〕〔原文依据未核验〕');
  assert.deepEqual(turn.sources.map(ref => ref.path), ['首字延迟.md', 'Notes/投机解码.md']);
  const md = answerMarkdown([turn]);
  assert.ok(md.includes('〔1〕 [[首字延迟.md]] · 第 4 行'));
  assert.ok(md.includes('〔2〕 [[Notes/投机解码.md]] · 第 5 行'));
  assert.ok(md.includes('A \\*quoted\\* line.'));
  assert.doesNotMatch(md, /private-id|not-shown|not for export|missing|untitled/u);
  for (const text of ['', 'No mark', '〔依据：e4〕', '〔依据：e5〕', '〔依据：constructor〕']) {
    assert.equal(answerTurn('Question', text, evidence), null);
  }
  assert.equal(answerTurn('', '〔依据：e2〕', evidence), null);
});

test('model and question markup stays literal, references cannot become embeds', () => {
  const turn = answerTurn('![image](https://example.org)', '# Reply\n- [ ] task 〔依据：a〕〔依据：b〕', {
    a: { path: '../elsewhere.md', line: 2, quote: '[[fake]]' },
    b: { path: 'name|alias.md', line: 3, quote: '<script>bad</script>' },
  });
  const md = answerMarkdown([turn, turn], 'en');
  assert.ok(md.includes('## Question 2'));
  assert.ok(md.includes('Line 3'));
  for (const active of ['![', '[[', '<script>', '- [ ] task', '# Reply\n-']) assert.ok(!md.includes(active));
});

test('the Chinese replay exports the recorded quotes, with a fresh citation index per answer', () => {
  const turns = studyLesson.turns.map(turn => recordedAnswer(turn));
  const markdown = answerMarkdown(turns);
  for (const { question, sources } of studyLesson.turns) {
    assert.ok(markdown.includes(question));
    for (const [i, ref] of sources.entries()) {
      assert.ok(markdown.includes('〔' + (i + 1) + '〕 [[' + ref.file + ']] · 第 ' + ref.line + ' 行'));
      assert.ok(markdown.includes(ref.quote));
    }
  }
  assert.doesNotMatch(markdown, /KV Cache\.md|〔3〕/u);
});

test('multiline snapshots show the inclusive range in the selected language', () => {
  const turn = answerTurn('Cache?', 'Here〔依据：ok〕', {
    ok: { path: 'notes.md', line: 3, quote: 'one\ntwo\nthree' },
  });
  assert.ok(answerMarkdown([turn]).includes('第 3 至 5 行'));
  assert.ok(answerMarkdown([turn], 'en').includes('Lines 3 to 5'));
});
