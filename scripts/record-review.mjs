// Capture actual browser frames. Holds and cursor travel are paced for reading.
// Run via npm run demo:record with Chrome, FFmpeg (libx264, libass) and CJK fonts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { studyLesson } from '../public/knowledge-lesson.js';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const fps = 25;
const duration = 45;
const captions = [
  [0, '总结长文，第一个字为什么要等很久？', 'Why does my AI take so long to start a summary?'],
  [3, '问 AI，开投机解码能快一点吗？', 'Ask AI if speculative decoding can help.'],
  [6, '模型读了《首字延迟》和《投机解码》。', 'The model opens two notes in the vault.'],
  [9, '两条回答，各自带着可以点开的出处。', 'Both points come with clickable citations.'],
  [12, '先看第一条，模型要处理完整段输入。', 'First, the model has to process the prompt.'],
  [15, '输入越长通常越慢，排队也可能影响等待。', 'Long inputs take time. Queuing can add to the wait.'],
  [18, '再看第二条，第 5 行说能加快后续生成。', 'Line 5 says it can speed up later tokens.'],
  [21, '对读长文这一步，帮助通常不大。', 'It does little for the time spent reading the input.'],
  [24, '接着问，谁先猜，谁来验证？', 'Follow up. Who guesses and who verifies?'],
  [28, '草稿模型先猜，目标模型整段验证。', 'The draft guesses. The target checks the block.'],
  [32, '一轮接受多个候选，就能少走几步。', 'Accept several guesses at once and save steps.'],
  [36, '点「保存问答」，先看看会保存什么。', 'Preview the answer and the lines it cites.'],
  [40, '连同上一问，保存两轮问答和四处引文。', 'Save both answers and all four citations.'],
];


function stamp(seconds, vtt = false) {
  return (vtt ? '00:00:' : '0:00:') + String(seconds).padStart(2, '0') + (vtt ? '.000' : '.00');
}

async function encode(temp, args) {
  await new Promise((resolve, reject) => {
    const ffmpeg = spawn('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', ...args], { cwd: temp, stdio: 'inherit' });
    ffmpeg.once('error', reject);
    ffmpeg.once('close', code => code === 0 ? resolve() : reject(new Error('FFmpeg failed ' + code)));
  });
}

async function renderMovie({ temp, root, frames }) {
  // This task records the built-in three-note lesson, not the two localized website films.
  const output = path.join(root, 'dist/recordings/lesson');
  console.log('Writing the example lesson to', output);
  await mkdir(output, { recursive: true });
  const list = frames.map(({ file, frame }, i) =>
    `file '${file}'\nduration ${((frames[i + 1]?.frame ?? duration * fps) - frame) / fps}`);
  await writeFile(path.join(temp, 'capture.txt'), list.join('\n') + `\nfile '${frames.at(-1).file}'\n`);
  for (const [language, column] of [['zh', 1], ['en', 2]]) {
    const file = path.join(output, 'review-' + language);
    const vtt = ['WEBVTT\n'];
    const ass = [`[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1200
WrapStyle: 2
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,Noto Sans CJK SC,54,&H00FCFAF2,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,4,0,0,0,1
Style: Brand,DejaVu Sans,34,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,4,0,0,0,1
Style: Step,DejaVu Sans Mono,35,&H008AF0FE,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,6,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,${stamp(0)},${stamp(duration)},Brand,,0,0,0,,{\\pos(45,59)}Second Mind
Dialogue: 0,${stamp(0)},${stamp(duration)},Brand,,0,0,0,,{\\pos(300,59)\\c&H867656&}│`];
    captions.forEach((row, i) => {
      const start = row[0], end = captions[i + 1]?.[0] ?? duration;
      vtt.push(`${stamp(start, true)} --> ${stamp(end, true)}\n${row[column]}\n`);
      ass.push(`Dialogue: 0,${stamp(start)},${stamp(end)},Caption,,0,0,0,,{\\pos(370,57)}${row[column]}`);
      ass.push(`Dialogue: 0,${stamp(start)},${stamp(end)},Step,,0,0,0,,{\\pos(1874,59)}0${Math.floor(start / 12) + 1} / 04`);
    });
    await writeFile(file + '.vtt', vtt.join('\n'));
    await writeFile(path.join(temp, 'title.ass'), ass.join('\n') + '\n');
    await encode(temp, ['-f', 'concat', '-safe', '0', '-i', 'capture.txt',
      '-vf', `fps=${fps},trim=duration=${duration},pad=iw:ih+120:0:120:color=0x142637,ass=title.ass,format=yuv420p`,
      '-c:v', 'libx264', '-threads', '4', '-crf', '16', '-preset', 'medium', '-an', '-movflags', '+faststart', file + '.mp4']);
    await encode(temp, ['-ss', '10.2', '-i', file + '.mp4', '-frames:v', '1', '-vf', 'scale=1440:-2', '-q:v', '3', file + '.jpg']);
  }
}

export async function recordReview({ origin, auth, root, temp }) {
  const browser = await chromium.launch({ executablePath: process.env.SECOND_MIND_TEST_CHROME || undefined });
  const frames = [];
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5,
      locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      errors.push('External request during capture');
      return route.abort();
    });
    const login = await page.request.post(origin + '/api/login', {
      headers: { origin, 'x-vaultmind-request': '1' }, data: { username: auth.username, password: auth.password },
    });
    assert.ok(login.ok());
    await page.goto(origin + '/?knowledgeBaseId=default&sample=review');
    await page.locator('[data-study-question]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    let frame = 0;
    let point = { x: 985, y: 462 };
    function at(time) {
      const target = Math.round(time * fps);
      assert.ok(target >= frame, `Capture exceeded ${time}s by ${frame - target} frames`);
      frame = target;
    }
    async function take(pressed = false) {
      // Chrome screenshots exclude the system pointer. Show only the recorded
      // mouse coordinates and click ring, including inside native modal dialogs.
      await page.evaluate(({ x, y, pressed }) => {
        const parent = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
        let dot = document.getElementById('capture-pointer');
        if (!dot) {
          dot = document.createElement('span');
          dot.id = 'capture-pointer';
          dot.setAttribute('aria-hidden', 'true');
        }
        if (dot.parentNode !== parent) parent.append(dot);
        const size = pressed ? 34 : 20;
        (document.querySelector('dialog[open]') || document.body).append(dot);
        dot.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;width:${size}px;height:${size}px;left:${x - size / 2}px;top:${y - size / 2}px;border:2px solid white;border-radius:50%;background:${pressed ? '#075fc299' : '#075fc2'};box-shadow:0 0 0 4px #0960ca40,0 2px 6px #14263755;`;
      }, { ...point, pressed });
      const file = 'frame-' + frame + '.png';
      await page.screenshot({ path: path.join(temp, file), animations: 'disabled', caret: 'hide' });
      if (frames.at(-1)?.frame === frame) frames.pop();
      frames.push({ frame: frame++, file });
    }
    async function move(target, count = 14, fromLeft = .5, fromTop = .5) {
      await target.waitFor();
      const box = await target.boundingBox();
      assert.ok(box);
      const start = point;
      const x = box.x + fromLeft * box.width, y = box.y + fromTop * box.height;
      assert.ok(x >= 0 && x < 1280 && y >= 0 && y < 720, 'Target off screen ' + target);
      for (let j = 1; j <= count; j++) {
        const k = .5 - .5 * Math.cos(Math.PI * j / count);
        point = { x: start.x + (x - start.x) * k, y: start.y + (y - start.y) * k };
        await page.mouse.move(point.x, point.y);
        await take();
      }
    }
    async function click(target, count, x, y) {
      await move(target, count, x, y);
      await take(true);
      frame += 3;
      await target.click();
      await take();
    }
    const find = css => page.locator(css);
    const prompt = find('#knowledge-prompt');
    const send = find('#knowledge-send');
    const first = find('.knowledge-message.assistant').first();
    const second = find('.knowledge-message.assistant').nth(1);
    const citation = (answer, index) => answer.locator('.knowledge-evidence-link').nth(index);
    const mark = find('mark.knowledge-cited-passage');
    const close = find('#knowledge-source-close');
    async function verifyTurn(node, turn) {
      await node.locator('.knowledge-message-usage').waitFor({ timeout: 65000 });
      const text = await node.innerText();
      for (const block of turn.blocks) assert.ok(text.includes(block.text.replace(/。$/u, '')), 'Answer changed. Review the transcript before recording.');
      for (const [i, reference] of turn.sources.entries()) {
        const title = await citation(node, i).getAttribute('title');
        assert.ok(title.includes(reference.quote), 'Cannot match a recorded source');
      }
    }
    async function checkSource(turn, ref) {
      await mark.waitFor();
      assert.equal(await mark.innerText(), studyLesson.turns[turn].sources[ref].quote);
      await take();
    }
    // Only the actual app controls are used. The live model chooses its own
    // reads and citations. Refuse to produce a movie with stale captions.
    await take();
    at(1.2);
    await click(find('[data-study-question]'), 17, .27, .72);
    assert.equal(await prompt.inputValue(), studyLesson.question);
    at(3.25);
    await click(send, 20);
    await page.locator('.knowledge-process[open]').waitFor();
    at(4.6);
    await take();
    await page.locator('.knowledge-process-list li').filter({ hasText: '已读笔记原文' }).first().waitFor();
    at(6.3);
    await take();
    await verifyTurn(first, studyLesson.turns[0]);
    at(9.1);
    await take();
    at(11.2);
    await move(citation(first, 0), 18, .86, .82);
    at(12.3);
    await click(citation(first, 0), 7);
    await checkSource(0, 0);
    at(13.5);
    await move(mark, 18, .92, 1.36);
    at(16.1);
    await click(close, 18);
    at(17.2);
    await move(citation(first, 1), 17, .7, .93);
    at(18.2);
    await click(citation(first, 1), 5);
    await checkSource(0, 1);
    at(19.5);
    await move(mark, 17, .84, 1.38);
    at(22.7);
    await click(close, 17);
    at(24);
    await click(find('.study-next-question'), 20, .65, .73);
    assert.equal(await prompt.inputValue(), studyLesson.turns[1].question);
    at(26);
    await click(send, 18);
    await page.locator('.knowledge-process[open]').waitFor();
    at(27);
    await take();
    await verifyTurn(second, studyLesson.turns[1]);
    at(28.3);
    await take();
    at(29.7);
    await move(citation(second, 0), 16, .82, .9);
    at(31.2);
    await click(citation(second, 1), 12);
    await checkSource(1, 1);
    at(32.6);
    await move(mark, 17, .92, 1.5);
    at(34.9);
    await click(close, 16);
    at(36);
    await click(second.locator('.answer-preview-button'), 18);
    const dialog = find('.answer-preview');
    const output = dialog.locator('textarea');
    assert.ok(!(await output.inputValue()).includes(studyLesson.question));
    at(38.7);
    await click(dialog.locator('input'), 18);
    const both = await output.inputValue();
    for (const turn of studyLesson.turns) {
      assert.ok(both.includes(turn.question));
      for (const ref of turn.sources) assert.ok(both.includes(ref.quote));
    }
    at(41.4);
    const savedFile = page.waitForEvent('download');
    await click(dialog.locator('[data-save]'), 23);
    assert.equal(await readFile(await (await savedFile).path(), 'utf8'), both);
    at(43.3);
    await take();
    assert.deepEqual(errors, []);
    console.log(`Captured ${frames.length} browser frames and checked two answers with four sources.`);
  } finally {
    await browser.close();
  }
  await renderMovie({ root, temp, frames });
}

const { values } = parseArgs({ options: { provider: { type: 'string' }, pi: { type: 'string' } } });
const root = fileURLToPath(new URL('..', import.meta.url));
// This is maintainer-only tooling. No provider or Pi checkout is needed for
// normal builds, playback of the committed video, or the standalone trial.
const pi = values.pi || path.resolve(root, '../Second-Mind-Pi');
const source = pathToFileURL(path.resolve(pi, 'scripts/demo-loopback.mjs'));
const { readLoopbackProvider, startLoopbackDemo } = await import(source.href);
const provider = await readLoopbackProvider(values.provider);
if (provider.model !== studyLesson.model) throw Error('Use the recorded model or update the lesson before capturing.');
const demo = await startLoopbackDemo(provider);
try {
  await recordReview({ root, origin: demo.origin, auth: demo.auth, temp: demo.temp });
  assert.ok(demo.calls > 0, 'No live model call');
  console.log('Loopback model calls:', demo.calls);
} finally {
  await demo.close();
}
