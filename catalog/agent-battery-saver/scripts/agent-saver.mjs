#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const HERE = dirname(fileURLToPath(import.meta.url));
const MODELS_FILE = join(HERE, '..', 'references', 'models.json');

const DEFAULT_POLICY = Object.freeze({
  mode: 'balanced',
  modelId: 'gpt-6-luna',
  maxEstimatedCostUsd: 0.5,
  maxContextTokens: 8000,
  maxOutputTokens: 2048,
  cacheSimilarPrompts: true,
  preferCheaperModels: true,
});

const SIMPLE_PATTERN =
  /^(summari[sz]e|list|rewrite|explain|translate|what is|who is|compare|check|format|extract|count|sort|classify|triage|draft a short|give me|show me|find)\b/i;
const COMPLEX_PATTERN =
  /(implement|refactor|debug|design|architect|migrate|write (a|an) (full|complete|detailed)|multi[- ]step|plan|test suite|security review|performance|optimize|deploy|analyze repository|codebase)/i;

const OPEN_SOURCE_MODEL_IDS = new Set([
  'qwen-2-5-72b',
  'llama-3-3-70b',
  'mistral-large-2',
  'deepseek-flash',
  'deepseek-v4-pro',
]);

const ROUTE_RULES = [
  {
    test: /implement|refactor|debug|codebase|repository|test suite|pull request|unit test|integration test/i,
    task: 'code',
    agent: 'code-agent',
    modelId: 'claude-sonnet-5-5',
    alternateId: 'gpt-6-1-sol',
    openSourceId: 'qwen-2-5-72b',
    reason: 'Long-context code changes need careful tool use and diff reasoning.',
  },
  {
    test: /research|investigate|audit|compare sources|literature|citations|web search|analyze documents/i,
    task: 'research',
    agent: 'research-agent',
    modelId: 'gemini-4-neon',
    alternateId: 'claude-opus-5-5',
    openSourceId: 'deepseek-flash',
    reason: 'Research prompts benefit from a very large context window and source comparison.',
  },
  {
    test: /calculate|math|proof|equation|solve|statistics|reasoning puzzle/i,
    task: 'reasoning',
    agent: 'reasoning-agent',
    modelId: 'gemini-4-neon',
    alternateId: 'gpt-6-astra',
    openSourceId: 'deepseek-v4-pro',
    reason: 'Structured reasoning and math are a better fit for a high-reasoning model.',
  },
  {
    test: /brainstorm|creative|story|poem|blog post|marketing copy|tagline|script|narrative/i,
    task: 'creative',
    agent: 'writing-agent',
    modelId: 'claude-sonnet-5-5',
    alternateId: 'gpt-6-1-sol',
    openSourceId: 'mistral-large-2',
    reason: 'Creative work benefits from strong long-form writing and instruction adherence.',
  },
  {
    test: SIMPLE_PATTERN,
    task: 'simple',
    agent: 'local-agent',
    modelId: 'qwen-2-5-72b',
    alternateId: 'gemini-3-8-flash',
    openSourceId: 'qwen-2-5-72b',
    reason: 'This is a narrow task and does not need a premium frontier model.',
  },
];

function die(message) {
  process.stderr.write(`agent-saver: ${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const flags = {};
  const list = { tool: [] };
  const positional = [];
  const booleans = new Set([
    'json',
    'verified',
    'approve',
    'stdin',
    'help',
    'no-cache',
    'no-cheaper',
    'off',
    'balanced',
    'max',
  ]);

  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index];
    if (!raw.startsWith('--')) {
      positional.push(raw);
      continue;
    }
    const body = raw.slice(2);
    const eq = body.indexOf('=');
    const key = eq === -1 ? body : body.slice(0, eq);
    let value = eq === -1 ? undefined : body.slice(eq + 1);

    if (booleans.has(key)) {
      flags[key] = true;
      continue;
    }
    if (value === undefined) {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) die(`missing value for --${key}`);
      value = next;
      index += 1;
    }
    if (key === 'tool') list.tool.push(value);
    else flags[key] = value;
  }

  if (flags.off) flags.mode = 'off';
  if (flags.balanced) flags.mode = 'balanced';
  if (flags.max) flags.mode = 'max';
  if (flags['no-cache']) flags.cache = false;
  if (flags['no-cheaper']) flags.cheaper = false;
  if (flags.tools) {
    for (const item of String(flags.tools).split(',')) {
      const tool = item.trim();
      if (tool) list.tool.push(tool);
    }
  }
  return { flags, list, positional };
}

function pick(flags, ...names) {
  for (const name of names) if (flags[name] !== undefined) return flags[name];
  return undefined;
}

function number(value, fallback, label) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) die(`${label} must be a number`);
  return parsed;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round6(value) {
  return Number(Number(value).toFixed(6));
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function usd(value) {
  return `$${Number(value || 0).toFixed(4)}`;
}

function redact(value, max = 180) {
  return String(value || '')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[redacted-key]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/[\w.+-]+@[\w.-]+/g, '[email]')
    .replace(/\b\d{4,}\b/g, '[number]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function normalize(value) {
  return redact(value, Number.MAX_SAFE_INTEGER)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s._-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function estimateTokens(value) {
  if (!value) return 0;
  return Math.ceil(String(value).trim().length / 4);
}

function loadModels() {
  try {
    const parsed = JSON.parse(readFileSync(MODELS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const MODELS = loadModels();

function findModel(modelId, flags = {}) {
  const needle = String(modelId || DEFAULT_POLICY.modelId).trim().toLowerCase();
  const known =
    MODELS.find((model) => model.id.toLowerCase() === needle || model.name.toLowerCase() === needle) ||
    MODELS.filter((model) => needle.startsWith(model.id.toLowerCase())).sort(
      (a, b) => String(b.id).length - String(a.id).length
    )[0];

  if (known) return known;

  return {
    id: needle || 'custom-model',
    name: 'Custom or unknown model',
    provider: 'Custom',
    contextWindow: Math.max(1, number(pick(flags, 'context-window', 'contextWindow'), 200000, 'context-window')),
    inputCostPer1M: number(pick(flags, 'input-rate', 'inputRate'), 2, 'input-rate'),
    outputCostPer1M: number(pick(flags, 'output-rate', 'outputRate'), 8, 'output-rate'),
    cacheReadCostPer1M: number(pick(flags, 'cache-rate', 'cacheRate'), 0.2, 'cache-rate'),
    intelligenceScore:
      pick(flags, 'intelligence', 'intelligenceScore') === undefined
        ? null
        : number(pick(flags, 'intelligence', 'intelligenceScore'), 0, 'intelligence'),
    supportsBatch: false,
    fallback: true,
  };
}

function blendedRate(model) {
  return Number(model.inputCostPer1M || 0) + Number(model.outputCostPer1M || 0) * 3;
}

function priceTokens(model, inputTokens, outputTokens, cachedReadTokens = 0, flags = {}) {
  const cached = clamp(Math.round(cachedReadTokens), 0, Math.round(inputTokens));
  const fresh = Math.max(0, Math.round(inputTokens) - cached);
  const inputRate = number(pick(flags, 'input-rate', 'inputRate'), model.inputCostPer1M ?? 2, 'input-rate');
  const outputRate = number(pick(flags, 'output-rate', 'outputRate'), model.outputCostPer1M ?? 8, 'output-rate');
  const cacheRate = number(pick(flags, 'cache-rate', 'cacheRate'), model.cacheReadCostPer1M ?? inputRate, 'cache-rate');
  return round6((fresh * inputRate + cached * cacheRate + Math.round(outputTokens) * outputRate) / 1_000_000);
}

function stateDir(flags) {
  return resolve(pick(flags, 'dir', 'state-dir', 'stateDir') || process.env.AGENT_SAVER_DIR || '.agent-saver');
}

function runsDir(dir) {
  return join(dir, 'runs');
}

function policyFile(dir) {
  return join(dir, 'policy.json');
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

function writeJsonAtomic(filePath, value) {
  ensureDir(dirname(filePath));
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(tmp, filePath);
}

function loadPolicy(dir) {
  const path = policyFile(dir);
  if (!existsSync(path)) return { ...DEFAULT_POLICY };
  try {
    const stored = JSON.parse(readFileSync(path, 'utf8'));
    const mode = ['off', 'balanced', 'max'].includes(stored.mode) ? stored.mode : DEFAULT_POLICY.mode;
    return {
      mode,
      modelId: String(stored.modelId || DEFAULT_POLICY.modelId),
      maxEstimatedCostUsd: clamp(number(stored.maxEstimatedCostUsd, DEFAULT_POLICY.maxEstimatedCostUsd, 'max cost'), 0.01, 100),
      maxContextTokens: clamp(Math.round(number(stored.maxContextTokens, DEFAULT_POLICY.maxContextTokens, 'max context')), 512, 2_000_000),
      maxOutputTokens: clamp(Math.round(number(stored.maxOutputTokens, DEFAULT_POLICY.maxOutputTokens, 'max output')), 128, 32_000),
      cacheSimilarPrompts: stored.cacheSimilarPrompts !== false,
      preferCheaperModels: stored.preferCheaperModels !== false,
    };
  } catch {
    return { ...DEFAULT_POLICY };
  }
}

function savePolicy(dir, policy) {
  writeJsonAtomic(policyFile(dir), policy);
  return policy;
}

function listRuns(dir) {
  const folder = runsDir(dir);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .map((name) => {
      try {
        return JSON.parse(readFileSync(join(folder, name), 'utf8'));
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function readRun(dir, runId) {
  const safeId = basename(String(runId || ''));
  if (!/^[a-zA-Z0-9._-]+$/.test(safeId)) die('invalid run id');
  const path = join(runsDir(dir), `${safeId}.json`);
  if (!existsSync(path)) die(`run not found: ${safeId}`);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    die(`run is unreadable: ${safeId}`);
  }
}

function saveRun(dir, run) {
  writeJsonAtomic(join(runsDir(dir), `${run.id}.json`), run);
}

function readTextFlag(flags, primary, fallbackPath) {
  if (flags[primary] !== undefined) return String(flags[primary]);
  if (flags[fallbackPath] !== undefined) return readFileSync(resolve(String(flags[fallbackPath])), 'utf8');
  if (primary === 'prompt' && flags.stdin) return readFileSync(0, 'utf8');
  return '';
}

function dedupeContext(context) {
  const lines = String(context || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const seen = new Set();
  const kept = [];
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const normalized = normalize(lines[index]);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    kept.unshift(lines[index]);
  }
  const text = kept.join('\n');
  return { text, removedTokens: Math.max(0, estimateTokens(context) - estimateTokens(text)) };
}

function trimToTokens(text, maxTokens) {
  const originalTokens = estimateTokens(text);
  if (originalTokens <= maxTokens) return { text, removedTokens: 0 };
  const lines = String(text || '').split(/\r?\n/);
  const kept = [];
  let used = 0;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const lineTokens = estimateTokens(lines[index]);
    if (used + lineTokens > maxTokens) continue;
    kept.unshift(lines[index]);
    used += lineTokens;
  }
  const result = kept.join('\n').trim();
  return { text: result, removedTokens: Math.max(0, originalTokens - estimateTokens(result)) };
}

function optimizePrompt(prompt, complexity) {
  const cleaned = String(prompt || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\b(please kindly|kindly|if you could|as much as possible|in order to)\b/gi, (match) =>
      match.toLowerCase() === 'in order to' ? 'to' : ''
    )
    .trim();
  if (complexity !== 'simple') return cleaned;
  return trimToTokens(cleaned, 2000).text;
}

function classifyPrompt(prompt, contextTokens) {
  const sample = String(prompt || '').slice(0, 4000);
  const simple = SIMPLE_PATTERN.test(sample);
  const complex = COMPLEX_PATTERN.test(sample);
  if (complex || contextTokens > 12000 || sample.length > 3500) return complex ? 'complex' : 'mixed';
  if (simple) return 'simple';
  return 'mixed';
}

function recommendCheaperModel(current, requiredContextTokens, complexity, mode, flags) {
  if (mode === 'off' || current.fallback) return undefined;
  const candidates = MODELS.filter(
    (model) => model.id !== current.id && Number(model.contextWindow || 0) >= requiredContextTokens
  );
  if (!candidates.length) return undefined;

  const currentRate = blendedRate(current);
  const minIntelligence = complexity === 'simple' ? 18 : mode === 'max' ? 30 : 45;
  const affordable = candidates.filter((model) => {
    const rate = blendedRate(model);
    if (rate >= currentRate * 0.85) return false;
    if (model.intelligenceScore == null) return complexity === 'simple';
    return model.intelligenceScore >= minIntelligence;
  });
  if (!affordable.length) return undefined;

  affordable.sort((a, b) => blendedRate(a) - blendedRate(b));
  if (mode === 'max') return affordable[0].id;
  const sameProvider = affordable.find((model) => model.provider === current.provider);
  return (sameProvider || affordable[0]).id;
}

function stopRules(mode) {
  if (mode === 'max') return { maxSteps: 8, timeoutMs: 120000, stopOnRepeatedToolCalls: 2 };
  if (mode === 'balanced') return { maxSteps: 15, timeoutMs: 300000, stopOnRepeatedToolCalls: 2 };
  return { maxSteps: 30, timeoutMs: 600000, stopOnRepeatedToolCalls: 5 };
}

function unique(list) {
  return [...new Set(list.filter(Boolean))];
}

function commandGate(args) {
  const { flags, list } = args;
  const dir = stateDir(flags);
  const policy = loadPolicy(dir);
  const mode = ['off', 'balanced', 'max'].includes(flags.mode) ? flags.mode : policy.mode;
  const prompt = readTextFlag(flags, 'prompt', 'prompt-file');
  if (!prompt) die('gate needs --prompt, --prompt-file, or --stdin with piped text');
  const context = readTextFlag(flags, 'context', 'context-file');
  const system = String(flags.system || '');
  const modelId = String(pick(flags, 'model', 'model-id') || policy.modelId);
  const model = findModel(modelId, flags);
  const maxCost = number(pick(flags, 'max-cost', 'maxCost'), policy.maxEstimatedCostUsd, 'max-cost');
  const maxContext = Math.round(number(pick(flags, 'max-context', 'maxContext'), policy.maxContextTokens, 'max-context'));
  const maxOutput = Math.round(number(pick(flags, 'max-output', 'maxOutput'), policy.maxOutputTokens, 'max-output'));
  const preferCheaper = flags.cheaper === undefined ? policy.preferCheaperModels : Boolean(flags.cheaper);
  const useCache = flags.cache === undefined ? policy.cacheSimilarPrompts : Boolean(flags.cache);
  const tools = unique(list.tool.map((tool) => String(tool).trim().toLowerCase()));
  const requestedOutput = clamp(number(pick(flags, 'output-tokens', 'outputTokens'), maxOutput, 'output-tokens'), 128, 32000);

  const promptTokens = estimateTokens(prompt);
  const systemTokens = estimateTokens(system);
  const rawContextTokens = estimateTokens(context);
  const originalInputTokens = promptTokens + systemTokens + rawContextTokens;
  const outputTokens = Math.min(requestedOutput, maxOutput);
  const complexity = classifyPrompt(prompt, rawContextTokens);
  const wasteFlags = [];
  const reasons = [];

  if (rawContextTokens > maxContext) wasteFlags.push('oversized_context');
  if (requestedOutput > maxOutput) wasteFlags.push('high_output_cap');
  if (promptTokens > 2000) wasteFlags.push('prompt_too_long');
  if (complexity === 'simple' && blendedRate(model) > 6) wasteFlags.push('simple_task_on_premium_model');

  const deduped = context ? dedupeContext(context) : { text: '', removedTokens: 0 };
  if (deduped.removedTokens > 24) wasteFlags.push('duplicate_context');
  const contextTrim = mode === 'off' ? { text: context, removedTokens: 0 } : trimToTokens(deduped.text, maxContext);
  if (contextTrim.removedTokens > 40 && !wasteFlags.includes('oversized_context')) wasteFlags.push('redundant_context');
  if (tools.length !== list.tool.filter(Boolean).length) wasteFlags.push('repeated_planned_tool_calls');

  const optimizedPrompt = mode === 'off' ? String(prompt) : optimizePrompt(prompt, complexity);
  const optimizedContext = mode === 'off' ? context : contextTrim.text;
  const optimizedInputTokens = estimateTokens(optimizedPrompt) + systemTokens + estimateTokens(optimizedContext);

  const recommended =
    complexity === 'simple' || (mode === 'max' && complexity === 'mixed')
      ? recommendCheaperModel(model, optimizedInputTokens, complexity, mode, flags)
      : undefined;
  const finalModelId = preferCheaper && recommended ? recommended : model.id;
  const finalModel = finalModelId === model.id ? model : findModel(finalModelId, flags);
  if (finalModelId !== model.id) reasons.push(`Routed ${complexity} task from ${model.id} to cheaper ${finalModelId}.`);

  const originalCostUsd = priceTokens(model, originalInputTokens, outputTokens, 0, flags);
  const optimizedCostUsd = finalModel.fallback
    ? originalCostUsd
    : priceTokens(finalModel, optimizedInputTokens, outputTokens, 0, flags);
  const savedEstimateUsd = round6(Math.max(0, originalCostUsd - optimizedCostUsd));
  if (mode !== 'off' && optimizedInputTokens < originalInputTokens) {
    reasons.push(`Trimmed ${originalInputTokens - optimizedInputTokens} input tokens.`);
  }
  if (finalModel.fallback && model.fallback) {
    reasons.push('Unknown model: using local fallback rates. Pass --input-rate and --output-rate for accuracy.');
  }

  const promptHash = sha256(normalize(`${system}\n${prompt}`));
  const cacheKey = sha256(normalize(`${finalModelId}\n${system}\n${optimizedPrompt}\n${optimizedContext}`));
  const cachedRun = useCache && mode !== 'off'
    ? listRuns(dir).find(
        (run) =>
          run.cacheKey === cacheKey &&
          run.status === 'finished' &&
          run.verified === true &&
          run.outcome === 'completed'
      )
    : undefined;

  let decision = 'allow';
  let status = 'running';
  if (cachedRun) {
    decision = 'cache_hit';
    reasons.unshift('A verified local run already matches this task. Reuse your saved result and skip the model call.');
  } else if (mode !== 'off' && originalCostUsd > maxCost && !flags.approve) {
    decision = originalCostUsd > maxCost * 3 ? 'block' : 'require_approval';
    status = 'blocked';
    reasons.push(`Estimated ${usd(originalCostUsd)} exceeds the ${usd(maxCost)} guardrail.`);
  } else if (mode !== 'off' && (wasteFlags.length || savedEstimateUsd > 0)) {
    decision = 'optimize';
  }

  const runId = randomUUID();
  const run = {
    id: runId,
    local: true,
    status: 'gated',
    createdAt: new Date().toISOString(),
    mode,
    agent: String(pick(flags, 'agent', 'agent-name') || 'local-agent').slice(0, 80),
    task: String(pick(flags, 'task', 'task-id') || '').slice(0, 120) || undefined,
    modelId: finalModelId,
    originalModelId: model.id,
    promptHash,
    promptSummary: redact(prompt, 180),
    cacheKey,
    decision,
    reasons,
    wasteFlags: unique(wasteFlags),
    estimatedInputTokens: originalInputTokens,
    optimizedInputTokens,
    outputTokens,
    estimatedCostUsd: originalCostUsd,
    optimizedCostUsd,
    savedEstimateUsd,
    maxOutputTokens: outputTokens,
    stopRules: stopRules(mode),
    cacheHit: Boolean(cachedRun),
    rawPromptWritten: false,
  };
  ensureDir(dir);
  saveRun(dir, run);

  const result = {
    ok: status !== 'blocked',
    command: 'gate',
    local: true,
    runId,
    decision,
    status,
    reasons: unique(reasons),
    wasteFlags: unique(wasteFlags),
    estimate: {
      originalInputTokens,
      optimizedInputTokens,
      outputTokens,
      originalCostUsd,
      optimizedCostUsd,
      savedEstimateUsd,
    },
    forward: decision === 'block' ? null : {
      model: finalModelId,
      prompt: optimizedPrompt,
      context: optimizedContext || undefined,
      system: system || undefined,
      maxOutputTokens: outputTokens,
      stopRules: stopRules(mode),
    },
    privacy: {
      rawPromptWrittenToDisk: false,
      stateDir: dir,
    },
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

function commandFinish(args) {
  const { flags, list } = args;
  const dir = stateDir(flags);
  const runId = String(pick(flags, 'run', 'run-id') || '');
  if (!runId) die('finish needs --run <runId from gate>');
  const run = readRun(dir, runId);

  const outcome = ['completed', 'partial', 'failed'].includes(flags.outcome) ? flags.outcome : 'completed';
  const verified = Boolean(flags.verified);
  const inputTokens = Math.max(0, Math.round(number(pick(flags, 'input-tokens', 'inputTokens'), 0, 'input-tokens')));
  const outputTokens = Math.max(0, Math.round(number(pick(flags, 'output-tokens', 'outputTokens'), 0, 'output-tokens')));
  const cachedTokens = Math.max(0, Math.round(number(pick(flags, 'cached-tokens', 'cachedTokens'), 0, 'cached-tokens')));
  const files = Math.max(0, Math.round(number(pick(flags, 'files', 'files-changed'), 0, 'files')));
  const tests = Math.max(0, Math.round(number(pick(flags, 'tests', 'tests-passed'), 0, 'tests')));
  const failedTests = Math.max(0, Math.round(number(pick(flags, 'test-failures', 'failed-tests'), 0, 'test-failures')));
  const commits = Math.max(0, Math.round(number(pick(flags, 'commits'), 0, 'commits')));
  const retries = Math.max(0, Math.round(number(pick(flags, 'retries'), 0, 'retries')));
  const wastedTokens = Math.max(0, Math.round(number(pick(flags, 'wasted-tokens', 'wastedTokens'), 0, 'wasted-tokens')));
  const durationMs = Math.max(0, Math.round(number(pick(flags, 'duration-ms', 'durationMs'), 0, 'duration-ms')));
  const tools = unique(list.tool.map((tool) => String(tool).trim().toLowerCase()));
  const duplicateTools = list.tool.filter(Boolean).length - tools.length;

  const model = findModel(run.modelId, flags);
  const actualCostUsd = priceTokens(model, inputTokens, outputTokens, Math.min(cachedTokens, inputTokens), flags);

  const finishFlags = [...(run.wasteFlags || [])];
  if (retries >= 2) finishFlags.push('repeated_retries');
  if (duplicateTools > 0) finishFlags.push('tool_call_loop');
  if (failedTests > 0) finishFlags.push('failed_tests');
  if (wastedTokens > 200) finishFlags.push('wasted_output');

  let contribution = 0;
  if (outcome === 'completed') contribution += 30;
  if (outcome === 'partial') contribution += 12;
  if (verified) contribution += 25;
  contribution += Math.min(15, tools.length * 4);
  contribution += files > 0 ? 10 : 0;
  contribution += tests > 0 ? 10 : 0;
  contribution += commits > 0 ? 10 : 0;
  contribution -= retries * 3;
  contribution -= failedTests * 5;
  contribution -= Math.min(30, Math.round(wastedTokens / 200));
  if (outcome === 'failed') contribution -= 20;
  contribution = clamp(Math.round(contribution), 0, 100);

  const wasteScore = clamp(
    Math.round(finishFlags.length * 12 + wastedTokens / 100 + retries * 4 + failedTests * 6),
    0,
    100
  );

  const finished = {
    ...run,
    status: 'finished',
    finishedAt: new Date().toISOString(),
    outcome,
    verified,
    taskSummary: redact(pick(flags, 'summary', 'task-summary') || run.promptSummary, 180),
    tools,
    usage: { inputTokens, outputTokens, cachedTokens },
    actualCostUsd,
    filesChanged: files,
    testsPassed: tests,
    failedTests,
    commits,
    retries,
    wastedTokens,
    durationMs,
    contributionScore: contribution,
    wasteScore,
    wasteIncident: wasteScore >= 40,
    wasteFlags: unique(finishFlags),
  };
  saveRun(dir, finished);

  const result = {
    ok: true,
    command: 'finish',
    local: true,
    runId,
    outcome,
    verified,
    contributionScore: contribution,
    wasteScore,
    wasteIncident: finished.wasteIncident,
    wasteFlags: finished.wasteFlags,
    savedEstimateUsd: finished.savedEstimateUsd || 0,
    actualCostUsd,
    taskSummary: finished.taskSummary,
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

function commandReport(args) {
  const { flags } = args;
  const dir = stateDir(flags);
  const runs = listRuns(dir);
  const finished = runs.filter((run) => run.status === 'finished');
  const gated = runs.filter((run) => run.status === 'gated');
  const totalSaved = round6(finished.reduce((sum, run) => sum + Number(run.savedEstimateUsd || 0), 0));
  const totalSpend = round6(finished.reduce((sum, run) => sum + Number(run.actualCostUsd || 0), 0));
  const totalWastedTokens = finished.reduce((sum, run) => sum + Number(run.wastedTokens || 0), 0);
  const wasteIncidents = finished.filter((run) => run.wasteIncident).length;
  const avgContribution = finished.length
    ? Math.round(finished.reduce((sum, run) => sum + Number(run.contributionScore || 0), 0) / finished.length)
    : 0;
  const cacheHits = finished.filter((run) => run.cacheHit).length;

  const byModel = {};
  const byAgent = {};
  for (const run of finished) {
    const model = byModel[run.modelId] || { modelId: run.modelId, runs: 0, savedUsd: 0, spendUsd: 0, contribution: 0 };
    model.runs += 1;
    model.savedUsd += Number(run.savedEstimateUsd || 0);
    model.spendUsd += Number(run.actualCostUsd || 0);
    model.contribution += Number(run.contributionScore || 0);
    byModel[run.modelId] = model;

    const agent = byAgent[run.agent] || { agent: run.agent, runs: 0, savedUsd: 0, spendUsd: 0, contribution: 0 };
    agent.runs += 1;
    agent.savedUsd += Number(run.savedEstimateUsd || 0);
    agent.spendUsd += Number(run.actualCostUsd || 0);
    agent.contribution += Number(run.contributionScore || 0);
    byAgent[run.agent] = agent;
  }

  const modelRows = Object.values(byModel).map((row) => ({
    ...row,
    savedUsd: round6(row.savedUsd),
    spendUsd: round6(row.spendUsd),
    avgContribution: row.runs ? Math.round(row.contribution / row.runs) : 0,
  }));
  const agentRows = Object.values(byAgent)
    .map((row) => ({
      ...row,
      savedUsd: round6(row.savedUsd),
      spendUsd: round6(row.spendUsd),
      avgContribution: row.runs ? Math.round(row.contribution / row.runs) : 0,
    }))
    .sort((a, b) => b.savedUsd - a.savedUsd);

  const report = {
    ok: true,
    command: 'report',
    local: true,
    stateDir: dir,
    totals: {
      runs: runs.length,
      finished: finished.length,
      gated: gated.length,
      cacheHits,
      savedEstimateUsd: totalSaved,
      actualSpendUsd: totalSpend,
      wastedTokens: totalWastedTokens,
      wasteIncidents,
      avgContributionScore: avgContribution,
    },
    byModel: modelRows.sort((a, b) => b.savedUsd - a.savedUsd),
    byAgent: agentRows,
    recent: finished
      .slice(-8)
      .reverse()
      .map((run) => ({
        runId: run.id,
        outcome: run.outcome,
        verified: Boolean(run.verified),
        modelId: run.modelId,
        savedEstimateUsd: run.savedEstimateUsd || 0,
        actualCostUsd: run.actualCostUsd || 0,
        contributionScore: run.contributionScore || 0,
        wasteScore: run.wasteScore || 0,
        taskSummary: run.taskSummary || run.promptSummary || '',
      })),
  };

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  const lines = [
    'LOCAL AGENT BATTERY SAVER REPORT',
    `Runs: ${report.totals.runs} (${report.totals.finished} finished, ${report.totals.gated} gated)`,
    `Estimated saved: ${usd(totalSaved)}`,
    `Actual spend: ${usd(totalSpend)}`,
    `Cache hits: ${cacheHits}`,
    `Waste: ${wasteIncidents} incident(s), ${totalWastedTokens} wasted tokens`,
    `Avg contribution: ${avgContribution}/100`,
    '',
    'By model',
    ...(modelRows.length
      ? modelRows.map((row) => `  ${row.modelId.padEnd(24)} ${usd(row.savedUsd)} saved · ${usd(row.spendUsd)} spent · ${row.avgContribution}/100`)
      : ['  none yet']),
    '',
    'By agent',
    ...(agentRows.length
      ? agentRows.map((row) => `  ${String(row.agent).padEnd(24)} ${usd(row.savedUsd)} saved · ${usd(row.spendUsd)} spent · ${row.avgContribution}/100`)
      : ['  none yet']),
    '',
    `State: ${dir} · 100% local`,
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

function commandPolicy(args) {
  const { flags } = args;
  const dir = stateDir(flags);
  const current = loadPolicy(dir);
  const hasPatch = [
    'mode',
    'model',
    'model-id',
    'max-cost',
    'max-context',
    'max-output',
    'cache',
    'cheaper',
  ].some((key) => flags[key] !== undefined);

  if (!hasPatch) {
    process.stdout.write(`${JSON.stringify({ ok: true, command: 'policy', local: true, stateDir: dir, policy: current }, null, 2)}\n`);
    return;
  }

  const patch = {
    mode: ['off', 'balanced', 'max'].includes(flags.mode) ? flags.mode : current.mode,
    modelId: String(pick(flags, 'model', 'model-id') || current.modelId),
    maxEstimatedCostUsd: clamp(number(pick(flags, 'max-cost', 'maxCost'), current.maxEstimatedCostUsd, 'max-cost'), 0.01, 100),
    maxContextTokens: clamp(Math.round(number(pick(flags, 'max-context', 'maxContext'), current.maxContextTokens, 'max-context')), 512, 2_000_000),
    maxOutputTokens: clamp(Math.round(number(pick(flags, 'max-output', 'maxOutput'), current.maxOutputTokens, 'max-output')), 128, 32_000),
    cacheSimilarPrompts: flags.cache === undefined ? current.cacheSimilarPrompts : Boolean(flags.cache),
    preferCheaperModels: flags.cheaper === undefined ? current.preferCheaperModels : Boolean(flags.cheaper),
  };
  const policy = savePolicy(dir, patch);
  process.stdout.write(`${JSON.stringify({ ok: true, command: 'policy', local: true, stateDir: dir, policy }, null, 2)}\n`);
}

function routePrompt(prompt, contextTokens, tools) {
  const sample = String(prompt || '').slice(0, 8000);
  if (contextTokens > 20000 || sample.length > 12000) {
    return {
      task: 'long-context',
      agent: 'research-agent',
      modelId: 'gemini-4-neon',
      alternateId: 'claude-opus-5-5',
      openSourceId: 'deepseek-flash',
      reason: 'The prompt and context exceed normal working memory; a very large context window avoids chunking.',
    };
  }
  if (tools.length >= 3) {
    return {
      task: 'tool-heavy',
      agent: 'code-agent',
      modelId: 'gpt-6-1-sol',
      alternateId: 'claude-sonnet-5-5',
      openSourceId: 'qwen-2-5-72b',
      reason: 'Multiple planned tool calls need an agent that is reliable at sequencing and verification.',
    };
  }
  const rule = ROUTE_RULES.find((candidate) => candidate.test.test(sample));
  return rule
    ? { task: rule.task, agent: rule.agent, modelId: rule.modelId, alternateId: rule.alternateId, openSourceId: rule.openSourceId, reason: rule.reason }
    : {
        task: 'mixed',
        agent: 'general-agent',
        modelId: 'gpt-6-1-sol',
        alternateId: 'gemini-4-neon',
        openSourceId: 'qwen-2-5-72b',
        reason: 'A balanced general model is the safest default for a mixed or unclear request.',
      };
}

function recommendation(modelId, kind, reason, inputTokens, outputTokens, flags) {
  const model = findModel(modelId, flags);
  return {
    kind,
    modelId: model.id,
    name: model.name,
    provider: model.provider,
    openSource: OPEN_SOURCE_MODEL_IDS.has(model.id) || ['Meta', 'Alibaba', 'Mistral', 'DeepSeek'].includes(model.provider),
    fitsContext: Number(model.contextWindow || 0) >= inputTokens,
    estimatedCostUsd: model.fallback ? null : priceTokens(model, inputTokens, outputTokens, 0, flags),
    reason,
  };
}

function printRouteSummary(result) {
  const primary = result.recommendations[0];
  const openSource = result.recommendations.find((item) => item.kind === 'open-source');
  const lines = [
    'Prompt Router — local preflight',
    `Task: ${result.task} · Best agent: ${result.bestAgent}`,
    `Tokens: ~${result.estimate.inputTokens.toLocaleString()} input + ~${result.estimate.outputTokens.toLocaleString()} output = ~${result.estimate.totalTokens.toLocaleString()} total`,
    `Current model ${result.current.modelId}: ~${usd(result.estimate.currentCostUsd)}`,
    `Recommended: ${primary.name} (${primary.modelId}) · ~${primary.estimatedCostUsd === null ? 'unknown' : usd(primary.estimatedCostUsd)}`,
    openSource
      ? `Open-weight option: ${openSource.name} (${openSource.modelId}) · ~${openSource.estimatedCostUsd === null ? 'unknown' : usd(openSource.estimatedCostUsd)}`
      : 'Open-weight option: none in the local table for this context size.',
    `Why: ${primary.reason}`,
    'No prompt text was sent or written. Run gate next to get the optimized payload.',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

function commandRoute(args) {
  const { flags, list } = args;
  const prompt = readTextFlag(flags, 'prompt', 'prompt-file');
  if (!prompt) die('route needs --prompt, --prompt-file, or --stdin with piped text');
  const context = readTextFlag(flags, 'context', 'context-file');
  const tools = unique(list.tool.map((tool) => String(tool).trim().toLowerCase()));
  const inputTokens = estimateTokens(prompt) + estimateTokens(String(flags.system || '')) + estimateTokens(context);
  const outputTokens = clamp(
    Math.round(number(pick(flags, 'output-tokens', 'outputTokens'), 1024, 'output-tokens')),
    128,
    32000
  );
  const currentId = String(pick(flags, 'model', 'model-id') || 'gpt-6-1-sol');
  const current = findModel(currentId, flags);
  const routed = routePrompt(prompt, estimateTokens(context), tools);
  const recommendations = [
    recommendation(routed.modelId, 'best', routed.reason, inputTokens, outputTokens, flags),
    recommendation(routed.alternateId, 'alternate', 'A strong second choice if the first model is unavailable.', inputTokens, outputTokens, flags),
    recommendation(routed.openSourceId, 'open-source', 'Open-weight model that can run locally or via an open inference provider.', inputTokens, outputTokens, flags),
  ];
  const result = {
    ok: true,
    command: 'route',
    local: true,
    task: routed.task,
    bestAgent: routed.agent,
    current: { modelId: current.id, name: current.name, provider: current.provider },
    estimate: {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      currentCostUsd: current.fallback ? null : priceTokens(current, inputTokens, outputTokens, 0, flags),
      savingsVsCurrentUsd: null,
    },
    recommendations,
    next: 'Run gate on the chosen model to trim context and produce the forward payload.',
    privacy: {
      rawPromptWrittenToDisk: false,
      networkCalls: 0,
      promptSummary: redact(prompt, 120),
    },
  };
  const bestCost = recommendations[0].estimatedCostUsd;
  if (result.estimate.currentCostUsd !== null && bestCost !== null) {
    result.estimate.savingsVsCurrentUsd = round6(Math.max(0, result.estimate.currentCostUsd - bestCost));
  }
  if (flags.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else printRouteSummary(result);
}

function printHelp() {
  process.stdout.write(`Agent Battery Saver — local OpenCode skill CLI

Usage:
  agent-saver.mjs <command> [options]

Commands:
  route    Preflight a prompt: estimate tokens and recommend an agent/model locally.
  gate     Gate a prompt before a model call and return a forward payload.
  finish   Record the real outcome of a gated run.
  report   Print local savings, spend, waste, and contribution scores.
  policy   Show or update local mode and caps.
  help     Show this help.

Route:
  --prompt <text> | --prompt-file <path> | --stdin
  --context <text> | --context-file <path> --system <text>
  --model <id> --output-tokens <n> --tool <name> --json

Gate:
  --prompt <text> | --prompt-file <path> | --stdin
  --context <text> | --context-file <path>
  --system <text>
  --model <id> --mode off|balanced|max
  --agent <name> --task <id>
  --tool <name> (repeatable) or --tools <a,b,c>
  --max-cost <usd> --max-context <tokens> --max-output <tokens>
  --input-rate <usd/1m> --output-rate <usd/1m>
  --approve --no-cache --no-cheaper --json

Finish:
  --run <runId> --outcome completed|partial|failed [--verified]
  --summary <text> --input-tokens <n> --output-tokens <n>
  --tools <a,b,c> --files <n> --tests <n> --failed-tests <n>
  --commits <n> --retries <n> --wasted-tokens <n> --duration-ms <n>

Report:
  --json

Global:
  --dir <path>   State directory (default: ./.agent-saver or $AGENT_SAVER_DIR)

100% local. No network calls. Raw prompts and provider responses are never written to disk.
`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args.positional[0] || (args.flags.help ? 'help' : 'help');
  if (args.flags.help) {
    printHelp();
    return;
  }
  switch (command) {
    case 'route':
      commandRoute(args);
      return;
    case 'gate':
      commandGate(args);
      return;
    case 'finish':
      commandFinish(args);
      return;
    case 'report':
      commandReport(args);
      return;
    case 'policy':
      commandPolicy(args);
      return;
    default:
      if (command !== 'help') process.stderr.write(`Unknown command: ${command}\n\n`);
      printHelp();
      if (command !== 'help') process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  die(error instanceof Error ? error.message : String(error));
}
