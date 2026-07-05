# LLM Checker

LLM Checker is a local console application that scans your machine and recommends which open LLMs are realistic to run. It is designed for people comparing Ollama, llama.cpp, LM Studio, and other local inference setups without opening a browser.

The project is inspired by the same problem space as LLMFit, but the interface is a console-first radar board with scored model picks, fit bars, runtime detection, and compact system diagnostics.

## Features

- Local hardware scan for OS, CPU threads, RAM, GPU, VRAM, and known LLM runtimes.
- Curated model catalog covering Llama, Qwen, DeepSeek R1 Distill, Mistral, Gemma, Phi, Yi, and embedding models.
- Fit scoring based on RAM/VRAM budget, quantization size, context window, estimated KV cache, and runtime overhead.
- Console dashboard with color, score grades, fit bars, memory estimates, speed estimates, and top-pick explanations.
- Manual hardware overrides for checking another machine before buying hardware.
- JSON output for automation.
- Zero runtime dependencies. Node.js built-ins only.

## Install

Requirements:

- Node.js 20 or newer
- Optional: `ollama`, `llama-cli`, `llama-server`, `lms`, `docker`, or `python` for runtime detection

Run from source:

```bash
git clone https://github.com/sentimentalmija-lgtm/LLMChecker.git
cd LLMChecker
npm test
npm start
```

Install globally from a local checkout:

```bash
npm install -g .
llm-checker
```

You can also use the shorter binary:

```bash
llmcheck
```

## Usage

Show the default dashboard:

```bash
llm-checker
```

Recommend coding models with a 32k context target:

```bash
llm-checker --use-case coding --context 32768
```

Check a hypothetical GPU upgrade:

```bash
llm-checker --ram 64 --vram 24 --gpu "RTX 4090" --use-case reasoning
```

Print only the detected system panel:

```bash
llm-checker system
```

List the bundled model catalog:

```bash
llm-checker models
```

Run diagnostics:

```bash
llm-checker doctor
```

Export machine-readable recommendations:

```bash
llm-checker --json > llm-check.json
```

## Commands

```text
llm-checker [recommend] [options]
llm-checker system [options]
llm-checker models
llm-checker doctor [options]
```

Options:

```text
--use-case <name>     general, chat, coding, reasoning, multilingual, writing, agent, embedding
--context <tokens>    Target context window. Examples: 8192, 32k, 128k
--top <n>             Number of recommendations to show
--sort <name>         score, fit, quality, speed, memory
--ram <gb>            Override detected system RAM
--vram <gb>           Override detected VRAM
--cpu <threads>       Override detected CPU thread count
--gpu <name>          Override primary GPU name
--profile <file>      Load a hardware JSON profile
--json                Print JSON instead of the console dashboard
--show-hostname       Include the local hostname in JSON output
--no-color            Disable ANSI colors
--no-runtimes         Skip runtime command detection
```

JSON output redacts the local hostname by default so command output can be shared more safely in issues or benchmark notes. Add `--show-hostname` when you need the exact machine name in automation.

## Scoring Model

LLM Checker uses practical heuristics, not vendor benchmarks:

- Weight memory is estimated from parameter count and quantization bits per weight.
- KV cache memory grows with requested context length and model size.
- Safe RAM and VRAM budgets leave headroom for the OS, runtime, and other processes.
- GPU, split GPU/RAM, unified-memory GPU, and CPU modes are scored differently.
- Speed is a rough token-per-second estimate based on active parameter count, quantization, CPU threads, VRAM class, and GPU vendor.
- Use-case alignment changes rankings without hiding other viable models.

Treat the output as a planning tool. Real speed and maximum context depend on backend, drivers, batch size, prompt shape, quantization implementation, and background load.

## Development

```bash
npm test
node src/cli.js --no-color
node src/cli.js --json
```

Project layout:

```text
src/cli.js       CLI entry point and argument parsing
src/hardware.js  Local hardware and runtime detection
src/catalog.js   Model and quantization catalog
src/scoring.js   Memory estimation and recommendation engine
src/ui.js        Console dashboard renderer
src/ansi.js      ANSI styling and table helpers
test/            Node test runner tests
```

## Publish

Check the npm package contents:

```bash
npm run pack:check
```

Publish the scoped package publicly:

```bash
npm login
npm version patch
npm publish --access public
```

## Roadmap

- Add user-editable model catalog files.
- Add benchmark import from Ollama or llama.cpp logs.
- Add per-backend launch commands.
- Add richer GPU memory detection for AMD ROCm and Linux integrated GPUs.
- Add snapshot tests for console output.

## License

MIT
