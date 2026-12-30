const base = '/Second-Mind/';
const origin = 'https://kygoyuan2004.github.io';
const platforms = ['windows', 'macos', 'linux', 'docker'];
const labels = { windows: 'Windows', macos: 'macOS', linux: 'Linux', docker: 'Docker' };
const packageSuffixes = {
  'windows/x64/.exe': 'windows-x64-setup.exe',
  'linux/x64/.AppImage': 'linux-x86_64.AppImage',
  'linux/amd64/.deb': 'linux-amd64.deb',
  'macos/arm64/.dmg': 'macos-arm64.dmg',
  'macos/x64/.dmg': 'macos-x64.dmg',
};
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function allReleases(manifest) {
  return manifest.preview ? [...manifest.editions, manifest.preview] : manifest.editions;
}

export function releaseTag(edition) {
  return (edition.id === 'pi-preview' ? 'preview-v' : 'v') + edition.version;
}

export function desktopVersion(manifest) {
  const versions = new Set(manifest.editions.map(edition => edition.version));
  return versions.size === 1 ? 'v' + manifest.editions[0].version
    : manifest.editions.map(edition => edition.name + ' v' + edition.version).join(' · ');
}

export function checkReleaseManifest(manifest, published = false) {
  const expected = { claude: 'Second-Mind', pi: 'Second_Mind_PIAGENT_OPTIMIZE' };
  if (manifest.editions.map(edition => edition.id).join() !== 'claude,pi') throw new Error('Both editions are required');
  if (manifest.preview && manifest.preview.id !== 'pi-preview') throw new Error('Invalid preview edition');
  for (const edition of allReleases(manifest)) {
    const id = edition.id;
    const name = { claude: 'Claude SDK', pi: 'Pi Agent', 'pi-preview': 'Pi Agent Preview' }[id];
    const repository = expected[id === 'pi-preview' ? 'pi' : id];
    const tag = releaseTag(edition);
    const port = { claude: 8787, pi: 8788, 'pi-preview': 8789 }[id];
    const repo = 'https://github.com/kygoyuan2004/' + repository;
    const version = edition.version;
    const releaseBase = repo + '/releases/download/' + tag + '/';
    if (!/^\d+\.\d+\.\d+$/.test(version) || edition.name !== name || edition.repo !== repo ||
        edition.release !== repo + '/releases/tag/' + tag || edition.checksums !== releaseBase + 'SHA256SUMS.txt' ||
        edition.port !== port ||
        edition.image !== 'ghcr.io/kygoyuan2004/' + repository.toLowerCase() + ':' + tag) {
      throw new Error('Invalid release metadata for ' + id);
    }
    const signatures = edition.assets.map(file => [file.os, file.arch, file.format].join('/')).sort();
    const required = Object.keys(packageSuffixes).filter(key => id !== 'claude' || !key.startsWith('macos/'));
    if (signatures.join() !== required.sort().join() || new Set(edition.assets.map(a => a.name)).size !== required.length) {
      throw new Error('Incomplete or duplicated platforms in ' + id);
    }
    for (const file of edition.assets) {
      const suffix = packageSuffixes[[file.os, file.arch, file.format].join('/')];
      const prefix = id === 'claude' ? 'SecondMind-' : 'SecondMindPi-';
      if (file.name !== prefix + version + '-' + suffix || file.url !== releaseBase + file.name) {
        throw new Error('Asset filename or URL does not match its platform and architecture: ' + file.name);
      }
      if (file.sha256 === null && file.bytes === null && !published && id !== 'claude') continue;
      if (!/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.bytes) || file.bytes <= 0) {
        throw new Error('Release checksum or byte length missing for ' + file.name);
      }
    }
  }
  if (manifest.preview) {
    const stable = manifest.editions.find(edition => edition.id === 'pi').version.split('.').map(Number);
    const preview = manifest.preview.version.split('.').map(Number);
    const difference = preview.findIndex((part, i) => part !== stable[i]);
    if (difference === -1 || preview[difference] < stable[difference]) {
      throw new Error('A preview must be newer than stable Pi');
    }
  }
}

export function renderDownload(manifest, locale) {
  const zh = locale === 'zh-CN';
  const t = (cn, en) => zh ? cn : en;
  const home = base + (zh ? '' : 'en/');
  const here = home + 'download/';
  const other = base + (zh ? 'en/' : '') + 'download/';
  const pi = manifest.editions.find(edition => edition.id === 'pi');
  const preview = manifest.preview;
  const stable = [pi, manifest.editions.find(edition => edition.id === 'claude')];
  const downloads = preview ? [...stable, preview] : stable;
  const nameFor = edition => edition.id === 'pi-preview' ? t('Pi 测试版', 'Pi preview') : edition.name;
  const ready = edition => edition.assets.every(file => file.sha256);
  const title = t('下载 Second Mind', 'Download Second Mind');
  const description = t('按操作系统选择 Claude SDK 或 Pi Agent，下载安装程序、核对文件校验值，或用 Docker 在自己的设备上部署 Second Mind。', 'Compare Claude SDK and Pi Agent, download the installer for your device, verify the checksum, or run Second Mind with Docker.');
  function snippet(label, command) {
    return `<div class="download-command" data-copy-block><div class="command-head"><strong>${escape(label)}</strong><button class="copy interactive" type="button">${t('复制','Copy')}</button></div><pre><code>${escape(command)}</code></pre></div>`;
  }
  function fileButton(edition, file) {
    const arch = file.os === 'macos' ? (file.arch === 'arm64' ? 'Apple Silicon (arm64)' : 'Intel (x64)') : file.arch;
    const name = nameFor(edition) + ' · ' + arch + ' ' + file.format;
    if (!file.sha256) return `<span class="download-pending">${escape(name)} · ${t('发行验收中','In release testing')}</span>`;
    return `<a class="button download-file" href="${escape(file.url)}" data-build="${escape([edition.id, file.os, file.arch, file.format].join('-'))}" data-version="v${edition.version}" data-size="${Math.round(file.bytes / 1_000_000)} MB">${escape(name)} <span aria-hidden="true">↓</span></a>`;
  }
  function platformCell(edition, os, platformHeading = false) {
    const key = edition.id;
    const files = edition.assets.filter(file => file.os === os);
    let body;
    if (os === 'docker') {
      body = `<code class="image-ref">${escape(edition.image)}</code><p>${t('本机端口','Local port')} <strong>${edition.port}</strong></p><a class="text-link" href="#docker-${key}">${t('查看安装命令','View install commands')} →</a>`;
    } else if (os === 'macos' && key === 'claude') {
      body = `<p>Docker Desktop · Apple Silicon / Intel</p><a class="text-link" href="#docker-claude">${t('用 Docker 安装 Claude SDK','Install Claude SDK with Docker')} →</a>`;
    } else {
      body = `<div class="file-list">${files.map(file => fileButton(edition, file)).join('')}</div>`;
      if (os === 'linux') {
        const appImage = files.find(file => file.format === '.AppImage').name;
        const deb = files.find(file => file.format === '.deb').name;
        body += `<details class="install-hint"><summary>${t('Linux 安装步骤','Linux install steps')}</summary>${snippet('AppImage', 'chmod +x ' + appImage + '\n./' + appImage)}${snippet('Debian / Ubuntu', 'sudo apt install ./' + deb)}</details>`;
      }
      if (os === 'windows') body += `<p>${t('下载后运行安装程序，为当前用户安装。','Run the installer for your current Windows account.')} <a href="#first-open">SmartScreen</a></p>`;
      if (os === 'macos') body += `<p>${platformHeading ? 'macOS 14+ · ' : ''}${t('开源未公证构建','Open-source, unnotarized builds')} · <a href="#first-open">${t('首次打开说明','First launch')}</a></p>`;
    }
    const heading = platformHeading ? labels[os] : nameFor(edition) + ' <small>v' + edition.version + '</small>';
    return `<div class="edition-cell" data-platform="${os}"><h3>${heading}</h3>${body}</div>`;
  }
  function releaseLinks(edition) {
    if (!ready(edition)) return `<p>${t('校验清单将在发行物验收后公布。','Checksums will be available after release verification.')}</p>`;
    return `<p class="download-links"><a href="${edition.release}">${t('发行说明','Release notes')}</a> · <a href="${edition.checksums}">SHA256SUMS.txt</a></p>`;
  }
  function hashCommand(file) {
    if (file.os === 'windows') return 'Get-FileHash .\\' + file.name + ' -Algorithm SHA256';
    return (file.os === 'macos' ? 'shasum -a 256 ' : 'sha256sum ') + file.name;
  }
  function dockerInstructions(edition) {
    const repoName = edition.repo.split('/').at(-1);
    const isPreview = edition.id === 'pi-preview';
    const directory = isPreview ? 'second-mind-pi-preview' : repoName;
    const clone = 'git clone --depth 1 --branch ' + releaseTag(edition) + ' ' + edition.repo + '.git' + (isPreview ? ' ' + directory : '');
    const installArgs = isPreview ? ' init --port ' + edition.port : '';
    const bashEnv = isPreview ? 'SECOND_MIND_CONFIG_HOME="$HOME/.second-mind-pi-preview" ' : '';
    const bash = clone + " &&\n  " + bashEnv + "SECOND_MIND_IMAGE='" + edition.image + "' bash ./" + directory + '/install.sh' + installArgs;
    const powershell = [
      'powershell -NoProfile -ExecutionPolicy RemoteSigned -Command {',
      '  ' + clone,
      '  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
      ...(isPreview ? ["  $env:SECOND_MIND_CONFIG_HOME = Join-Path $env:LOCALAPPDATA 'Second Mind Pi Preview'"] : []),
      "  $env:SECOND_MIND_IMAGE = '" + edition.image + "'",
      '  & .\\' + directory + '\\install.ps1' + installArgs,
      '}',
    ].join('\n');
    return `<article id="docker-${edition.id}" class="install-detail"><h3>${nameFor(edition)} <small>v${edition.version}</small></h3>
<p>${t('安装完成后，在本机浏览器访问','After setup, open')} <code>127.0.0.1:${edition.port}</code></p>
${isPreview ? `<p>${t('管理测试实例时，运行安装脚本也要沿用下方的', 'When managing the preview instance, run the installer with the same')} <code>SECOND_MIND_CONFIG_HOME</code> ${t('和', 'and')} <code>SECOND_MIND_IMAGE</code>${t('。', '.')}</p>` : ''}
${snippet('Linux / macOS · Bash', bash)}
${snippet('Windows · PowerShell', powershell)}</article>`;
  }
  const sections = platforms.map(os => `<section class="platform-row" id="${os}" data-sync-key="platform-${os}" aria-labelledby="heading-${os}">
<div class="platform-name"><h2 id="heading-${os}">${labels[os]}</h2><p>${escape(manifest.platforms[os][zh ? 'zh' : 'en'])}</p></div>
${stable.map(edition => platformCell(edition, os)).join('')}</section>`).join('\n');
  const previewTitle = preview ? 'Pi Agent v' + preview.version + t(' 测试版', ' preview') : '';
  const previewSection = preview ? `<section id="pi-preview" class="download-detail preview-release" data-sync-key="pi-preview" aria-labelledby="preview-title">
<h2 id="preview-title">${previewTitle}</h2>
<p>${t('想试用语音输入，可以先在问答框点击「下载语音模型（约 486 MB）」。下载时可以继续打字，模型就绪后点击「开始口述」。', 'To try dictation, select Download speech model (about 486 MB) in the question box. Keep typing while it downloads, then start dictation when the model is ready.')}</p>
<p>${t('桌面测试版与 Pi 正式版使用同一应用和设置。Docker 测试版命令会创建独立配置，使用端口 8789。', 'The desktop preview uses the same app and settings as stable Pi. The Docker preview commands use a separate configuration and port 8789.')}</p>
${releaseLinks(preview)}
<div class="preview-platforms">${['macos', 'windows', 'linux', 'docker'].map(os => platformCell(preview, os, true)).join('')}</div>
</section>` : '';
  const compare = pi.repo + '/blob/main/' + (zh ? 'README.md' : 'README.en.md') + '#comparison';
  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | ${t('桌面安装包和 Docker 指引','Desktop installers and Docker')}</title>
<meta name="description" content="${escape(description)}"><link rel="canonical" href="${origin + here}">
<link rel="alternate" hreflang="zh-CN" href="${origin + base}download/"><link rel="alternate" hreflang="en" href="${origin + base}en/download/"><link rel="alternate" hreflang="x-default" href="${origin + base}download/">
<meta property="og:type" content="website"><meta property="og:site_name" content="Second Mind"><meta property="og:locale" content="${t('zh_CN','en_US')}"><meta property="og:title" content="${title}"><meta property="og:description" content="${escape(description)}"><meta property="og:url" content="${origin + here}"><meta property="og:image" content="${origin + base}assets/share-${zh ? 'zh' : 'en'}.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:type" content="image/jpeg"><meta name="twitter:card" content="summary_large_image"><meta property="og:image:alt" content="${t('Second Mind · 问自己的笔记，点开看原文。','Second Mind · Ask your notes. Check the source.')}"><meta name="color-scheme" content="light dark">
<link rel="icon" href="${base}second-mind-book-16.png" type="image/png" sizes="16x16">
<link rel="icon" href="${base}second-mind-book-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="${base}second-mind-book-180.png" sizes="180x180">
<link rel="stylesheet" href="${base}styles.css"><script src="${base}site.js" defer></script>
</head>
<body class="download-page">
<a class="skip-link" href="#main">${t('跳到主要内容','Skip to content')}</a>
<header><nav class="shell nav" aria-label="${t('主导航','Main navigation')}"><a class="brand" href="${home}"><img class="mark" width="32" height="32" src="${base}second-mind-book-180.png" alt="Second Mind" aria-hidden="true"><strong>Second Mind</strong></a>
<button type="button" class="nav-toggle" aria-expanded="false" aria-controls="nav-links">${t('菜单','Menu')} ☰</button><div class="nav-links" id="nav-links">
<a href="${home}">${t('首页','Home')}</a><a class="try-link" href="${home}try/">${t('免安装体验','Try in browser')}</a><a href="#downloads">${t('下载','Downloads')}</a><a href="#install-docker">Docker</a><a href="#checksums">${t('校验文件','Checksums')}</a><a href="${other}" hreflang="${t('en','zh-CN')}" lang="${t('en','zh-CN')}">${t('English','中文')}</a></div></nav></header>
<main id="main" class="shell downloads">
<section class="download-hero" data-sync-key="download-hero" aria-labelledby="page-title"><div>
<p class="desktop-version">${t('桌面正式版','Stable desktop release')} <strong>${escape(desktopVersion(manifest))}</strong></p>
<h1 id="page-title">${t('下载','Download')} <span>Second Mind</span></h1>
<p>${t('首次安装或升级旧版 Second Mind Pi，请选 <strong>Pi Agent</strong>。支持 Windows、macOS 和 Linux。','Choose <strong>Pi Agent</strong> for a first install or to upgrade from Second Mind Pi on Windows, macOS or Linux.')}</p>
<p>${t('已在用 <strong>Claude SDK</strong>？升级时仍选这个版本。两版均支持 Docker。','Already using <strong>Claude SDK</strong>? Keep that edition. Both editions also support Docker.')}</p>
<div class="edition-help"><a href="#first-open">${t('看新版界面与升级步骤','See the workspace and upgrade steps')} ↓</a><a class="text-link" href="${compare}">${t('比较两个版本的功能','Compare edition features')} ↗</a></div></div>
<div class="edition-picker interactive">
  <h2>${t('选一个安装包','Find your installer')}</h2>
  <label for="target-device">${t('我的设备','My device')}</label>
  <select id="target-device">
    <option value="">${t('请选择系统和芯片','Choose system and chip')}</option>
    <option value="windows-x64-.exe">Windows 10 / 11 · x64</option>
    <option value="macos-arm64-.dmg">macOS 14+ · Apple Silicon</option>
    <option value="macos-x64-.dmg">macOS 14+ · Intel</option>
    <option value="linux-amd64-.deb">Debian / Ubuntu · x64 (.deb)</option>
    <option value="linux-x64-.AppImage">Linux · x64 (.AppImage)</option>
    <option value="docker">Docker · amd64 / arm64</option>
  </select>
  <label for="target-edition">${t('选择版本','Edition')}</label>
  <select id="target-edition">
    <option value="pi">${t('Pi Agent · 首次安装或升级 Pi','Pi Agent · New or upgrading Pi')}</option>
    <option value="claude">${t('Claude SDK · 沿用原版','Claude SDK · Existing setup')}</option>
  </select>
  <div class="install-choice" aria-live="polite">
    <a class="button primary" id="suggested-file" href="#downloads">${t('查看所有正式版','See all stable releases')}</a>
    <p id="choice-help">${t('选择设备后会显示正式版链接。','Choose a device to find a stable build.')}</p>
  </div>
</div>
</section>
<aside class="download-try">
  <p>${t('先看 AI 如何检索笔记、标注出处，再把有用的段落收进回顾。','See how AI finds and cites notes, then save useful passages to a review.')}</p>
  <a href="${home}try/">${t('免安装体验','Try in browser')} →</a>
</aside>
<nav id="downloads" class="platform-jump" aria-label="${t('选择操作系统','Choose your platform')}">${platforms.map(os => `<a href="#${os}">${labels[os]} ↓</a>`).join('')}${preview ? '<a class="preview-jump" href="#pi-preview">' + previewTitle + '</a>' : ''}</nav>
${sections}
${previewSection}
<section id="first-open" class="download-detail" data-sync-key="first-open">
<h2>${t('打开新版工作台','Open the new workspace')}</h2>
<div class="workspace-guide">
<div>
  <h3>${t('从旧版升级','Upgrading an existing install')}</h3>
  <p>${t('等任务完成，从应用菜单选择「退出」。关掉窗口后，程序可能还在后台运行。安装对应版本，再打开原来的知识库。使用远程工作区时，请一并更新提供服务的电脑。','Finish any running tasks and quit from the app menu. Closing the window may leave the app running. Install the same edition and open your existing vault. For a remote workspace, update the host too.')}</p>
  <p>${t('点「切换工作区」，在页面底部核对版本号。','Choose 切换工作区 (Switch workspace) and check the version in the footer.')}</p>
  <ul class="version-check">${stable.map(edition => '<li>Second Mind ' + edition.version + ' · ' + escape(edition.name) + '</li>').join('')}</ul>
  <h3>${t('第一次使用','First time here?')}</h3>
  <p>${t('点「创建示例库并进入」，用「搜原文」离线查找笔记和图片中的文字。要让 AI 回答，点「连接模型」。','Choose 创建示例库并进入 to open a sample vault. Use 搜原文 to search notes and text in embedded images offline. Select 连接模型 to set up AI answers.')}</p>
  <a download href="${base}assets/second-mind-demo-${zh ? 'zh' : 'en'}.zip">${t('下载示例库（ZIP）','Download sample vault (ZIP)')} ↓</a>
</div>
<figure>
  <a href="${base}desktop-workspace.png"><img src="${base}desktop-workspace.png" alt="${t('Second Mind 本机工作区，左侧切换问答、日记和视频整理，底部输入关键词或问题。','Second Mind local workspace with a navigation sidebar and a search box at the bottom.')}" width="1320" height="835" loading="lazy"></a>
  <figcaption>${t('点击截图放大。打开工作台右上角的「模板」，分别设置','Select the screenshot to enlarge it. Open 模板 (Templates) at the top right to set separate defaults for ')}<a href="${base}desktop-template-diary.png">${t('日记模板','diary entries')}</a>${t('和',' and ')}<a href="${base}desktop-template-note.png">${t('笔记模板','notes')}</a>${t('。','.')}</figcaption>
</figure>
</div>
<div class="install-grid install-security">
  <div><h3>macOS · Pi Agent</h3><p>${t('两个 DMG 均未公证。核对 SHA-256 后，把 Second Mind.app 拖入「应用程序」。升级后从这里打开新版，避免点到程序坞里的旧快捷方式。系统报告损坏或恶意软件时，请停止安装。','Both DMGs are unnotarized. Verify the SHA-256, then drag Second Mind.app to Applications. After upgrading, open it there to avoid a stale Dock shortcut. Stop if macOS reports damage or malware.')} <a href="${pi.repo}/blob/main/docs/macos-desktop.md">${t('查看 macOS 安装说明','Read the macOS guide')} ↗</a></p></div>
  <div><h3>Windows · SmartScreen</h3><p>${t('两个安装包均未签名。请确认下载来源并核对 SHA-256。校验不符或系统报告恶意软件时，请停止安装。从旧版 Pi 升级后，打开快捷方式 Second Mind (Pi Agent)。','Both Windows installers are unsigned. Verify the source and compare the SHA-256 below. Stop if the hash differs or Windows reports malware. After upgrading Pi, use the Second Mind (Pi Agent) shortcut.')}</p></div>
</div>
</section>
<section id="install-docker" class="download-detail" data-sync-key="install-docker"><h2>${t('用 Docker 安装','Install with Docker')}</h2><p>${t('先安装 Git。Linux 使用 Docker Engine 和 Compose v2，macOS 与 Windows 使用 Docker Desktop。两版的运行状态和索引都保存在 Vault 之外。Docker 部署使用独立的数据卷。共用一个 Obsidian Vault 时，请依次执行写入任务。','Install Git first. Use Docker Engine and Compose v2 on Linux, or Docker Desktop on macOS and Windows. Both editions store runtime state and indexes outside the Vault. Each Docker installation uses its own data volume. If the editions share a Vault, run writing tasks one edition at a time.')}</p>
<p>${t('若要在以后重启或更新时沿用同一版本，在安装器显示的实例配置目录中打开','To keep the same version for future restarts or updates, open')} <code>.env</code>${t('，将',' in the instance directory printed by the installer and set')} <code>SECOND_MIND_IMAGE</code> ${t('设为上表中该版本的镜像。','to the image shown for your edition.')}</p>
<div class="install-grid">${downloads.map(dockerInstructions).join('')}</div></section>
<section id="checksums" class="download-detail" data-sync-key="checksums"><h2>${t('校验文件','Verify your download')}</h2>
<p>${t('在下载目录计算文件的 SHA-256，与同版本、同文件名的记录逐字核对。','In the download folder, compute the SHA-256 and compare it with the entry for the same version and filename.')}</p>
<div class="install-grid">${downloads.map(edition => `<article><h3>${nameFor(edition)} <small>v${edition.version}</small></h3>${releaseLinks(edition)}
${edition.assets.filter(file => file.sha256).map(file => `<details class="hash-entry"><summary>${escape(file.name)} <small>${Math.round(file.bytes/1048576)} MiB</small></summary><code>${file.sha256}</code>${snippet(t('计算 SHA-256','Compute SHA-256'),hashCommand(file))}</details>`).join('')}</article>`).join('')}</div>
</section>
</main><footer class="shell download-footer"><a href="${home}">← ${t('返回 Second Mind 首页','Back to Second Mind')}</a></footer>
</body></html>\n`;
}
