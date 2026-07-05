import {
  box,
  coloredGrade,
  formatGb,
  formatNumber,
  formatTokens,
  progressBar,
  rule,
  style,
  table,
  terminalWidth,
  wrapText,
} from './ansi.js';
import { MODEL_CATALOG, USE_CASES } from './catalog.js';
import { explainRecommendation } from './scoring.js';

function label(text, value) {
  return `${style.gray(text.padEnd(14))} ${value}`;
}

function platformLabel(platform) {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  return platform;
}

function scoreColor(score) {
  if (score >= 80) return style.brightGreen(formatNumber(score, 1));
  if (score >= 60) return style.brightYellow(formatNumber(score, 1));
  return style.brightRed(formatNumber(score, 1));
}

function modeColor(mode) {
  if (!mode.fit) return style.brightRed(mode.label);
  if (mode.id === 'full-gpu' || mode.id === 'unified-gpu') return style.brightGreen(mode.label);
  if (mode.id === 'gpu-split') return style.brightYellow(mode.label);
  return style.cyan(mode.label);
}

function compactList(items, fallback = 'none') {
  if (!items || !items.length) return style.gray(fallback);
  return items.join(', ');
}

export function renderHeader(options = {}) {
  const width = terminalWidth();
  const title = style.bold(style.brightCyan('LLM CHECKER'));
  const subtitle = style.gray('Local console radar for runnable language models');
  const meta = [
    `Use case: ${style.bold(options.useCase || 'general')}`,
    `Context: ${style.bold(formatTokens(options.contextTokens || 8192))}`,
    `Sort: ${style.bold(options.sort || 'score')}`,
  ].join(style.gray(' | '));
  return [
    rule(width, '='),
    `${title}  ${subtitle}`,
    meta,
    rule(width, '='),
  ].join('\n');
}

export function renderSystemPanel(hardware) {
  const gpuLines = hardware.gpu.gpus.length
    ? hardware.gpu.gpus.map((gpu, index) => {
        const memory = `${formatGb(gpu.memoryGb)}${gpu.memoryEstimated ? ' estimated' : ''}`;
        return label(
          index === 0 ? 'GPU' : `GPU ${index + 1}`,
          `${gpu.name} (${gpu.vendor}, ${memory}, ${gpu.source})`,
        );
      })
    : [label('GPU', style.yellow('No dedicated GPU detected'))];

  const runtimeText = compactList(
    hardware.runtimes.map((runtime) => `${runtime.name}${runtime.version ? ` ${runtime.version}` : ''}`),
    'no known LLM runtime detected',
  );

  const lines = [
    label('OS', `${platformLabel(hardware.os.platform)} ${hardware.os.release} ${hardware.os.arch}`),
    label('CPU', `${hardware.cpu.model} (${hardware.cpu.cores} threads)`),
    label('RAM', `${formatGb(hardware.memory.totalGb)} total, ${formatGb(hardware.memory.freeGb)} free`),
    ...gpuLines,
    label('VRAM', `${formatGb(hardware.gpu.totalVramGb)} detected`),
    label('Runtimes', runtimeText),
  ];
  return box('SYSTEM SCAN', lines);
}

export function renderRecommendationTable(recommendations) {
  const width = terminalWidth();
  const rows = recommendations.map((item, index) => ({
    rank: style.gray(String(index + 1).padStart(2, '0')),
    grade: coloredGrade(item.scores.total),
    score: scoreColor(item.scores.total),
    model: style.bold(item.model.name),
    fit: `${progressBar(item.scores.fit, 10)} ${formatNumber(item.scores.fit, 0)}`,
    quant: item.quant.label,
    mode: modeColor(item.mode),
    memory: formatGb(item.memory.totalGb),
    speed: item.tokensPerSecond ? `${formatNumber(item.tokensPerSecond, 1)} t/s` : style.gray('n/a'),
    context: formatTokens(item.model.contextTokens),
    tags: item.model.useCases.slice(0, 3).join(', '),
  }));

  if (width < 90) {
    return table(
      [
        { key: 'rank', label: '#', width: 3, align: 'right' },
        { key: 'score', label: 'Score', width: 6, align: 'right' },
        { key: 'model', label: 'Model', min: 16, max: 30, floor: 12 },
        { key: 'quant', label: 'Quant', width: 7 },
        { key: 'mode', label: 'Mode', width: 11 },
        { key: 'memory', label: 'Memory', width: 8, align: 'right' },
      ],
      rows,
      { width },
    );
  }

  const columns = [
    { key: 'rank', label: '#', width: 3, align: 'right' },
    { key: 'grade', label: 'G', width: 3 },
    { key: 'score', label: 'Score', width: 7, align: 'right' },
    { key: 'model', label: 'Model', min: 18, max: 34, floor: 14 },
    { key: 'fit', label: 'Fit', width: 13 },
    { key: 'quant', label: 'Quant', width: 7 },
    { key: 'mode', label: 'Mode', width: 12 },
    { key: 'memory', label: 'Memory', width: 9, align: 'right' },
  ];

  if (width >= 104) columns.push({ key: 'speed', label: 'Speed', width: 9, align: 'right' });
  if (width >= 114) columns.push({ key: 'context', label: 'Ctx', width: 6, align: 'right' });
  if (width >= 126) columns.push({ key: 'tags', label: 'Best for', min: 12, max: 22, floor: 10 });

  return table(columns, rows, { width });
}

export function renderTopCards(recommendations) {
  return recommendations.slice(0, 3).map((item, index) => {
    const title = `PICK ${index + 1}: ${item.model.name}`;
    const scoreLine = [
      `${style.gray('Score')} ${scoreColor(item.scores.total)} ${coloredGrade(item.scores.total)}`,
      `${style.gray('Quant')} ${style.bold(item.quant.label)}`,
      `${style.gray('Mode')} ${modeColor(item.mode)}`,
      `${style.gray('Memory')} ${formatGb(item.memory.totalGb)}`,
      `${style.gray('Speed')} ${item.tokensPerSecond ? `${formatNumber(item.tokensPerSecond, 1)} tok/s` : 'n/a'}`,
    ].join('  ');
    const reasons = explainRecommendation(item).flatMap((reason) => wrapText(`- ${reason}`, terminalWidth() - 4));
    const notes = wrapText(style.gray(item.model.notes), terminalWidth() - 4);
    return box(title, [scoreLine, ...reasons, ...notes]);
  }).join('\n\n');
}

export function renderDashboard(hardware, recommendations, options = {}) {
  const tips = wrapText('Tip: run "llm-checker --use-case coding --context 32768" or "llm-checker doctor".', terminalWidth());
  const sections = [
    renderHeader(options),
    renderSystemPanel(hardware),
    style.bold('MODEL RADAR'),
    renderRecommendationTable(recommendations),
    style.bold('TOP PICKS'),
    renderTopCards(recommendations),
    tips.map((line) => style.gray(line)).join('\n'),
  ];
  return sections.join('\n\n');
}

export function renderCatalog() {
  const rows = MODEL_CATALOG.map((model) => ({
    name: style.bold(model.name),
    family: model.family,
    params: `${model.paramsB}B${model.activeParamsB ? `/${model.activeParamsB}B active` : ''}`,
    context: formatTokens(model.contextTokens),
    quality: formatNumber(model.quality, 0),
    useCases: model.useCases.join(', '),
  }));
  return [
    renderHeader({ useCase: 'catalog', contextTokens: 8192, sort: 'family' }),
    table(
      [
        { key: 'name', label: 'Model', min: 24, max: 36 },
        { key: 'family', label: 'Family', width: 18 },
        { key: 'params', label: 'Params', width: 14, align: 'right' },
        { key: 'context', label: 'Ctx', width: 8, align: 'right' },
        { key: 'quality', label: 'Q', width: 5, align: 'right' },
        { key: 'useCases', label: 'Use cases', min: 22, max: 42 },
      ],
      rows,
    ),
    style.gray(`Use cases: ${USE_CASES.join(', ')}`),
  ].join('\n\n');
}

export function renderDoctor(hardware, recommendations, options = {}) {
  const warnings = [];
  const usefulGpu = hardware.gpu.totalVramGb >= 4 || hardware.gpu.gpus.some((gpu) => gpu.sharedMemory && gpu.memoryGb >= 8);
  if (!usefulGpu) warnings.push('No LLM-capable GPU memory was detected. CPU mode will work, but larger models will be slow.');
  if (hardware.gpu.gpus.some((gpu) => gpu.memoryEstimated)) {
    warnings.push('GPU memory was reported by the operating system and may be an estimate. Use --vram to override it if needed.');
  }
  if (hardware.memory.totalGb < 16) warnings.push('System RAM is below 16 GB. Prefer 1B-7B models and Q4 or smaller quantization.');
  if (!hardware.runtimes.length) warnings.push('No known local LLM runtime was detected. Install Ollama, llama.cpp, or LM Studio to run models.');
  if (!recommendations.some((item) => item.mode.fit && item.scores.total >= 70)) {
    warnings.push('No high-confidence recommendation was found for the current target context.');
  }

  const status = warnings.length ? style.brightYellow('Needs attention') : style.brightGreen('Ready');
  const lines = [
    label('Status', status),
    label('Best model', recommendations[0] ? recommendations[0].model.name : 'n/a'),
    label('Best mode', recommendations[0] ? recommendations[0].mode.label : 'n/a'),
    label('Warnings', warnings.length ? `${warnings.length}` : '0'),
    ...warnings.flatMap((warning) => wrapText(`- ${warning}`, terminalWidth() - 4)),
  ];
  return [
    renderHeader(options),
    renderSystemPanel(hardware),
    box('DOCTOR', lines),
  ].join('\n\n');
}

export function renderHelp() {
  return [
    style.bold(style.brightCyan('LLM Checker')),
    '',
    'Usage:',
    '  llm-checker [recommend] [options]',
    '  llm-checker system [options]',
    '  llm-checker models',
    '  llm-checker doctor [options]',
    '',
    'Options:',
    '  --use-case <name>     general, chat, coding, reasoning, multilingual, writing, agent, embedding',
    '  --context <tokens>    Target context window. Examples: 8192, 32k, 128k',
    '  --top <n>             Number of recommendations to show',
    '  --sort <name>         score, fit, quality, speed, memory',
    '  --ram <gb>            Override detected system RAM',
    '  --vram <gb>           Override detected VRAM',
    '  --cpu <threads>       Override detected CPU thread count',
    '  --gpu <name>          Override primary GPU name',
    '  --profile <file>      Load a hardware JSON profile',
    '  --json                Print JSON instead of the console dashboard',
    '  --show-hostname       Include the local hostname in JSON output',
    '  --no-color            Disable ANSI colors',
    '  --no-runtimes         Skip runtime command detection',
    '  -h, --help            Show help',
    '  -v, --version         Show version',
    '',
    'Examples:',
    '  llm-checker',
    '  llm-checker --use-case coding --context 32768',
    '  llm-checker --ram 32 --vram 12 --gpu "RTX 3060"',
    '  llm-checker doctor --no-color',
  ].join('\n');
}
