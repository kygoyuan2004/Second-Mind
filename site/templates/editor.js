// Edits stay in this page. Only the writer can copy or download a template.
const sample = [
  {
    kind: '笔记',
    name: '复现实验',
    fields: ['要验证的结论', '环境与数据版本', '复现步骤', '预期结果与实测差异', '下一次只改哪个条件'],
  },
  {
    kind: '笔记',
    name: '概念辨析',
    fields: ['最容易混淆的地方', '两种说法各自成立的条件', '能区分它们的例子', '我会怎样向别人解释'],
  },
  {
    kind: '笔记',
    name: '排查问题',
    fields: [
      '出现了什么现象',
      '最短复现步骤',
      '已经排除的原因与证据',
      '最终改了哪里',
      '如何确认已经恢复',
    ],
  },
  {
    kind: '日记',
    name: '研究进度',
    fields: ['今天推进了什么', '哪条证据改变了我的判断', '明天从哪里接着做'],
  },
  { kind: '日记', name: '散步随记', fields: ['路上留意到的细节', '当时脑子里在想什么'] },
  {
    kind: '日记',
    name: '一个决定',
    fields: ['我做了什么决定', '选择它的理由', '什么情况下需要重新考虑'],
  },
];
const descriptions = [
  '对照预期和实测结果',
  '记下最容易混淆的一点',
  '从现象追到可复现的原因',
  '记住改变判断的证据',
  '留住路上的一个瞬间',
  '给今天的选择留个理由',
];
const $ = (id) => document.getElementById(id);
const data = sample.map((item) => ({ name: item.name, fields: [...item.fields] }));
const selected = { 笔记: 0, 日记: 3 };
let kind = '笔记',
  raw = false;
const current = () => data[selected[kind]];
const put = (id, value) => {
  $(id).textContent = value;
};
const paths = {
  up: 'M5 15l7-7 7 7',
  down: 'M5 9l7 7 7-7',
  remove: 'M5 5l14 14M19 5 5 19',
  pick: 'M4 12l5 5L20 6',
};
function icon(id) {
  const ns = 'http://www.w3.org/2000/svg',
    svg = document.createElementNS(ns, 'svg'),
    p = document.createElementNS(ns, 'path');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 24 24');
  p.setAttribute('d', paths[id]);
  svg.append(p);
  return svg;
}
function say(text, error = false) {
  put('feedback', text);
  $('feedback').classList.toggle('bad', error);
}
function markdown() {
  const [first, ...rest] = current().fields.map((s) => s.trim());
  return (
    [
      kind === '日记' ? '# {{date}} 日记' : '# {{title}}',
      '## ' + first,
      '{{content}}',
      ...rest.map((s) => '## ' + s),
    ].join('\n\n') + '\n\n'
  );
}
function fitName() {
  const field = $('filename'),
    style = getComputedStyle(field);
  const ruler = document.createElement('span');
  ruler.style.cssText = 'position:fixed;top:-90px;left:0;visibility:hidden;white-space:pre;';
  ruler.style.font = style.font;
  ruler.textContent = field.value || '模板名称';
  document.body.append(ruler);
  field.style.width = Math.max(94, Math.ceil(ruler.getBoundingClientRect().width) + 15) + 'px';
  ruler.remove();
}
function check() {
  fitName();
  const name = current().name.trim().replace(/\.md$/i, ''),
    headings = current().fields;
  const none = headings.findIndex((x) => !x.trim());
  let error = '';
  if (
    !name ||
    /\.md$/i.test(name) ||
    /[<>:"/\\|?*\x00-\x1F]/.test(name) ||
    /[. ]$/.test(name) ||
    /^(?:con|prn|nul|aux|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ||
    /^\./.test(name)
  )
    error = '请使用普通文件名，去掉路径和特殊符号。';
  else if (none >= 0) error = '请填好第 ' + (none + 1) + ' 栏的标题，或将这一栏移除。';
  else if (headings.some((x) => /\{\{(?:date|title|content).*?\}\}/i.test(x)))
    error = '栏目名称请用普通文字，日期和正文位置会自动生成。';
  $('download').disabled = $('copy').disabled = !!error;
  $('add').disabled = headings.length >= 24;
  if (error) say(error, true);
  else say('');
  $('source').value = markdown();
  return !error;
}
function setView(value) {
  raw = value;
  $('editor').hidden = value;
  $('source').hidden = !value;
  $('filename').readOnly = false;
  $('outline').setAttribute('aria-pressed', String(!value));
  $('raw').setAttribute('aria-pressed', String(value));
  if (check() && raw) say('预览仅供核对。回到「编辑提纲」修改栏目。');
}
function list() {
  $('options').replaceChildren();
  sample.forEach((entry, i) => {
    if (entry.kind !== kind) return;
    const btn = document.createElement('button'),
      number = document.createElement('b'),
      label = document.createElement('span'),
      title = document.createElement('strong'),
      desc = document.createElement('small');
    number.textContent = String((i % 3) + 1).padStart(2, '0');
    number.setAttribute('aria-hidden', 'true');
    title.textContent = entry.name;
    desc.textContent = descriptions[i];
    label.append(title, desc);
    btn.className = 'option';
    btn.append(number, label, icon('pick'));
    btn.setAttribute('aria-pressed', String(selected[kind] === i));
    btn.addEventListener('click', () => {
      selected[kind] = i;
      render();
      $('options').children[i % 3].focus({ preventScroll: true });
    });
    $('options').append(btn);
  });
}
function draw(focus = -1) {
  const fields = current().fields;
  $('fields').replaceChildren();
  fields.forEach((value, i) => {
    const row = document.createElement('li'),
      num = document.createElement('span'),
      field = document.createElement('input');
    row.className = 'field';
    num.className = 'n';
    num.textContent = String(i + 1).padStart(2, '0');
    num.setAttribute('aria-hidden', 'true');
    field.value = value;
    field.maxLength = 70;
    field.placeholder = '输入栏目名称';
    field.setAttribute('aria-label', '第 ' + (i + 1) + ' 栏标题');
    field.addEventListener('input', () => {
      fields[i] = field.value;
      check();
    });
    row.append(num, field);
    for (const [action, label] of [
      ['up', '上移'],
      ['down', '下移'],
      ['remove', '移除'],
    ]) {
      const b = document.createElement('button');
      b.className = 'icon ' + action;
      b.title = label + '第 ' + (i + 1) + ' 栏';
      b.setAttribute('aria-label', b.title);
      b.append(icon(action));
      b.disabled =
        action === 'up' ? i === 0 : action === 'down' ? i === fields.length - 1 : fields.length <= 1;
      b.addEventListener('click', () => {
        if (action === 'remove') {
          fields.splice(i, 1);
          draw(Math.min(i, fields.length - 1));
        } else {
          const j = i + (action === 'up' ? -1 : 1);
          [fields[i], fields[j]] = [fields[j], fields[i]];
          draw(j);
        }
      });
      row.append(b);
    }
    $('fields').append(row);
  });
  check();
  if (focus >= 0) $('fields').children[focus].querySelector('input').focus();
}
function render() {
  const daily = kind === '日记';
  for (const btn of $('kind').children)
    btn.setAttribute('aria-pressed', String(btn.dataset.kind === kind));
  put('mode', daily ? '日记' : '随心记');
  put('folder', '模板/' + kind + '/');
  put('sideTitle', daily ? '一天可以写好几次' : '新笔记有独立的标题');
  put(
    'sideInfo',
    daily
      ? '当天已有日记时，先核对原文。点「确认追加」，只把这一次的记录放到末尾。'
      : '这里填的是模板名称。到软件里写完后，还能为每篇笔记单独命名。',
  );
  put('extra', daily ? '已有今天的日记时，新内容会在确认后接到文末。' : '每篇笔记都可以单独命名。');
  $('filename').value = current().name;
  list();
  draw();
  setView(raw);
}
for (const btn of $('kind').children)
  btn.addEventListener('click', () => {
    kind = btn.dataset.kind;
    render();
  });
$('filename').addEventListener('input', () => {
  current().name = $('filename').value;
  check();
});
$('outline').onclick = () => setView(false);
$('raw').onclick = () => setView(true);
$('add').onclick = () => {
  const fields = current().fields;
  if (fields.length < 24) {
    fields.push('');
    draw(fields.length - 1);
  }
};
$('reset').onclick = () => {
  const i = selected[kind],
    defaults = sample[i],
    now = current();
  if (
    (now.name !== defaults.name || now.fields.join('\n') !== defaults.fields.join('\n')) &&
    !confirm('恢复这份模板的原始名称和栏目？其他模板会保留。')
  )
    return;
  data[i] = { name: defaults.name, fields: [...defaults.fields] };
  render();
  say('已恢复当前模板。');
};
$('download').onclick = () => {
  if (!check()) return;
  const name = current().name.trim().replace(/\.md$/i, '') + '.md';
  const url = URL.createObjectURL(new Blob([markdown()], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.download = name;
  a.href = url;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  say('已请求下载「' + name + '」。请在软件的模板菜单里选择这个文件。');
};
$('copy').onclick = async () => {
  if (!check()) return;
  try {
    await navigator.clipboard.writeText(markdown());
    say('已复制 Markdown 原文。');
  } catch {
    setView(true);
    $('source').focus();
    $('source').select();
    say('已选中原文，按 Ctrl + C 或 ⌘ + C 复制。');
  }
};
render();
window.addEventListener('resize', fitName);
