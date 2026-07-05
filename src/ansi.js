const ANSI_PATTERN = /\x1B\[[0-?]*[ -/]*[@-~]/g;

export function colorsEnabled() {
  return process.env.NO_COLOR !== '1' && process.env.NO_COLOR !== 'true';
}

export function color(code, text) {
  if (!colorsEnabled()) return String(text);
  return `\x1b[${code}m${text}\x1b[0m`;
}

export const style = {
  bold: (text) => color('1', text),
  dim: (text) => color('2', text),
  red: (text) => color('31', text),
  green: (text) => color('32', text),
  yellow: (text) => color('33', text),
  blue: (text) => color('34', text),
  magenta: (text) => color('35', text),
  cyan: (text) => color('36', text),
  white: (text) => color('37', text),
  gray: (text) => color('90', text),
  brightRed: (text) => color('91', text),
  brightGreen: (text) => color('92', text),
  brightYellow: (text) => color('93', text),
  brightBlue: (text) => color('94', text),
  brightMagenta: (text) => color('95', text),
  brightCyan: (text) => color('96', text),
};

export function stripAnsi(text) {
  return String(text).replace(ANSI_PATTERN, '');
}

export function visibleLength(text) {
  return stripAnsi(text).length;
}

export function padRight(text, width) {
  const value = String(text);
  const missing = Math.max(0, width - visibleLength(value));
  return value + ' '.repeat(missing);
}

export function padLeft(text, width) {
  const value = String(text);
  const missing = Math.max(0, width - visibleLength(value));
  return ' '.repeat(missing) + value;
}

export function truncate(text, width) {
  const raw = String(text);
  if (visibleLength(raw) <= width) return raw;
  if (width <= 1) return '.'.slice(0, width);

  let output = '';
  let length = 0;
  let inAnsi = false;
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '\x1b') inAnsi = true;
    if (!inAnsi) length += 1;
    if (length >= width) break;
    output += char;
    if (inAnsi && char === 'm') inAnsi = false;
  }
  return `${output}.`;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function formatGb(value, digits = 1) {
  if (!Number.isFinite(value)) return 'n/a';
  return `${value.toFixed(digits)} GB`;
}

export function formatNumber(value, digits = 1) {
  if (!Number.isFinite(value)) return 'n/a';
  return value.toFixed(digits);
}

export function formatTokens(tokens) {
  if (!Number.isFinite(tokens)) return 'n/a';
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`;
  return String(Math.round(tokens));
}

export function progressBar(value, width = 18) {
  const score = clamp(Number(value) || 0, 0, 100);
  const filled = Math.round((score / 100) * width);
  const empty = Math.max(0, width - filled);
  const bar = `${'#'.repeat(filled)}${'-'.repeat(empty)}`;
  if (score >= 80) return style.green(bar);
  if (score >= 60) return style.yellow(bar);
  return style.red(bar);
}

export function grade(score) {
  if (score >= 90) return 'S';
  if (score >= 80) return 'A';
  if (score >= 70) return 'B';
  if (score >= 60) return 'C';
  if (score >= 45) return 'D';
  return 'F';
}

export function coloredGrade(score) {
  const value = grade(score);
  if (score >= 80) return style.brightGreen(value);
  if (score >= 60) return style.brightYellow(value);
  return style.brightRed(value);
}

export function terminalWidth(defaultWidth = 112) {
  const envWidth = Number(process.env.COLUMNS);
  const detectedWidth = Number.isFinite(process.stdout.columns) ? process.stdout.columns : envWidth;
  return clamp(detectedWidth || defaultWidth, 76, 140);
}

export function rule(width = terminalWidth(), char = '-') {
  return style.gray(char.repeat(width));
}

export function box(title, lines, options = {}) {
  const width = options.width || terminalWidth();
  const border = options.borderColor || style.gray;
  const titleText = title ? ` ${title} ` : '';
  const topFill = Math.max(0, width - titleText.length - 2);
  const top = `+${titleText}${'-'.repeat(topFill)}+`;
  const bottom = `+${'-'.repeat(width - 2)}+`;
  const body = lines.map((line) => {
    const clipped = truncate(line, width - 4);
    return `| ${padRight(clipped, width - 4)} |`;
  });
  return [border(top), ...body, border(bottom)].join('\n');
}

export function table(columns, rows, options = {}) {
  const width = options.width || terminalWidth();
  const minWidths = columns.map((column) => column.min || 3);
  const fixedWidth = columns.reduce((sum, column, index) => {
    if (column.width) return sum + column.width;
    return sum + minWidths[index];
  }, 0);
  const spacing = Math.max(0, columns.length - 1) * 2;
  const flexible = columns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => !column.width);
  const extra = Math.max(0, width - fixedWidth - spacing);
  const widths = columns.map((column, index) => {
    if (column.width) return column.width;
    const share = flexible.length ? Math.floor(extra / flexible.length) : 0;
    return Math.min(column.max || 999, minWidths[index] + share);
  });
  const totalWidth = () => widths.reduce((sum, item) => sum + item, 0) + spacing;

  if (totalWidth() > width) {
    let deficit = totalWidth() - width;
    const floors = columns.map((column, index) => column.floor ?? Math.min(widths[index], column.width ? 4 : minWidths[index]));

    while (deficit > 0) {
      const candidates = widths
        .map((columnWidth, index) => ({ index, room: columnWidth - floors[index] }))
        .filter((item) => item.room > 0)
        .sort((a, b) => b.room - a.room);

      if (!candidates.length) break;

      for (const candidate of candidates) {
        if (deficit <= 0) break;
        widths[candidate.index] -= 1;
        deficit -= 1;
      }
    }
  }

  const renderCell = (value, column, index) => {
    const content = truncate(value ?? '', widths[index]);
    const pad = column.align === 'right' ? padLeft : padRight;
    return pad(content, widths[index]);
  };

  const header = columns
    .map((column, index) => renderCell(style.bold(column.label), column, index))
    .join('  ');
  const separator = style.gray(widths.map((item) => '-'.repeat(item)).join('  '));
  const body = rows.map((row) =>
    columns
      .map((column, index) => renderCell(row[column.key], column, index))
      .join('  '),
  );
  return [header, separator, ...body].join('\n');
}

export function wrapText(text, width) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (visibleLength(next) > width && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}
