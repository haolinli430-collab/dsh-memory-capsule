/**
 * Memory capsule — a small durable memory shared by every conversation.
 *
 * Host-only bundle with no DSH imports: it registers four model tools on
 * `ctx.tools` and two prompt contributions on `ctx.systemPrompt`. Entries are
 * one JSON file each under `$DSH_HOME/memory/`, newest first in the injected
 * index. Everything is local; nothing leaves the device.
 *
 * @module @local/dsh-memory-capsule
 */

import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomBytes } from 'node:crypto'

/** Loader diagnostics name. */
export const name = 'memory-capsule'

/** Services this plugin contributes to. */
export const inject = ['tools', 'systemPrompt']

const ENTRY_VERSION = 1
const DEFAULT_MAX_ENTRIES = 24
const DEFAULT_MAX_CHARS = 1600
const TITLE_MAX = 80
const BRIEF_MAX = 4000
const TAG_MAX = 24
const TAGS_MAX = 6

const CONTEXT_NAME = 'memory-capsule:index'
const SECTION_NAME = 'memory-capsule:policy'
const DEFAULT_TRIGGER = '提取记忆'

function buildPolicy(config) {
  const trigger = config.trigger
  return `## Memory capsule
You have a small persistent memory that survives across conversations on this device.
- When the user says "${trigger}" (or "extract memory"), summarize THIS conversation and save it. Call memory_capsule_save exactly once with a note covering: what the user wanted, what was decided or produced, important details, and what remains open. Then show the same summary in your reply.
- Also call memory_capsule_save when the user otherwise asks you to remember something or to compress the conversation ("记住…", "存一下", "remember this"), and when they explicitly state a durable preference they want kept.
- Distill, do not transcribe. A "${trigger}" summary may run to about 800 characters; other notes about 400. Drop greetings, tool logs, and repeated context.
- Title: at most 24 characters, naming the topic rather than the session. Reuse an exact title to revise a note instead of adding a near-duplicate.
- Tags: 1-4 short topic words. Newest notes appear in the injected index automatically; use memory_capsule_search for older ones and memory_capsule_read for the full text.
- Never store passwords, API keys, tokens, or other credentials.`
}

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */

function positiveInteger(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

function resolveConfig(raw) {
  const config = raw !== null && typeof raw === 'object' ? raw : {}
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.length > 0
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  const custom = typeof config.dir === 'string' ? config.dir.trim() : ''
  const trigger = typeof config.trigger === 'string' && config.trigger.trim().length > 0
    ? config.trigger.trim()
    : DEFAULT_TRIGGER
  return {
    dir: custom.length > 0 ? custom : join(home, 'memory'),
    maxEntries: positiveInteger(config.maxEntries, DEFAULT_MAX_ENTRIES),
    maxChars: positiveInteger(config.maxChars, DEFAULT_MAX_CHARS),
    trigger,
  }
}

/* ------------------------------------------------------------------ */
/* Store — one JSON file per entry                                     */
/* ------------------------------------------------------------------ */

const caches = new Map()

function directoryStamp(dir) {
  try {
    return statSync(dir).mtimeMs
  } catch {
    return 0
  }
}

function normalizeEntry(value) {
  if (value === null || typeof value !== 'object') return undefined
  const id = typeof value.id === 'string' ? value.id : ''
  const title = typeof value.title === 'string' ? value.title.trim() : ''
  const brief = typeof value.brief === 'string' ? value.brief : ''
  if (id.length === 0 || title.length === 0 || brief.length === 0) return undefined
  const tags = Array.isArray(value.tags)
    ? value.tags.filter(tag => typeof tag === 'string' && tag.length > 0)
    : []
  const created = typeof value.created === 'string' ? value.created : new Date(0).toISOString()
  const updated = typeof value.updated === 'string' ? value.updated : undefined
  const sessionId = typeof value.sessionId === 'string' ? value.sessionId : undefined
  return {
    version: ENTRY_VERSION,
    id,
    title,
    brief,
    tags,
    created,
    ...updated !== undefined ? { updated } : {},
    ...sessionId !== undefined ? { sessionId } : {},
  }
}

function loadEntries(dir) {
  const stamp = directoryStamp(dir)
  const cached = caches.get(dir)
  if (cached !== undefined && cached.stamp === stamp) return cached.entries
  let names = []
  try {
    names = readdirSync(dir).filter(file => file.endsWith('.json'))
  } catch {
    names = []
  }
  const entries = []
  for (const file of names) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, file), 'utf8'))
      const entry = normalizeEntry(parsed)
      if (entry !== undefined) entries.push(entry)
    } catch {
      // A corrupt or hand-edited file is skipped rather than breaking every request.
    }
  }
  entries.sort((left, right) => right.created.localeCompare(left.created))
  caches.set(dir, { stamp, entries })
  return entries
}

function invalidate(dir) {
  caches.delete(dir)
}

function writeEntry(dir, entry) {
  mkdirSync(dir, { recursive: true })
  const target = join(dir, `${entry.id}.json`)
  const temporary = `${target}.tmp`
  writeFileSync(temporary, `${JSON.stringify(entry, null, 2)}\n`, 'utf8')
  renameSync(temporary, target)
  invalidate(dir)
}

function makeId(date) {
  const pad = value => String(value).padStart(2, '0')
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `${stamp}-${randomBytes(2).toString('hex')}`
}

function findEntry(dir, id) {
  const entries = loadEntries(dir)
  const exact = entries.find(entry => entry.id === id)
  if (exact !== undefined) return exact
  const matches = entries.filter(entry => entry.id.startsWith(id))
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) {
    throw new Error(`memory: id "${id}" matches ${matches.length} entries; pass more characters`)
  }
  return undefined
}

function excerpt(text, limit) {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`
}

function dateOnly(iso) {
  return iso.slice(0, 10)
}

/* ------------------------------------------------------------------ */
/* Prompt contributions                                                */
/* ------------------------------------------------------------------ */

function renderIndex(config) {
  const entries = loadEntries(config.dir)
  if (entries.length === 0) return ''
  const lines = []
  let used = 0
  for (const entry of entries.slice(0, config.maxEntries)) {
    const tags = entry.tags.length > 0 ? ` [${entry.tags.join(', ')}]` : ''
    const line = `- ${entry.id} · ${entry.title} — ${excerpt(entry.brief, 90)}${tags}`
    if (used + line.length + 1 > config.maxChars && lines.length > 0) break
    lines.push(line)
    used += line.length + 1
  }
  const hidden = entries.length - lines.length
  const more = hidden > 0 ? `\n(${hidden} older ${hidden === 1 ? 'note is' : 'notes are'} not shown; use memory_capsule_search.)` : ''
  return 'Memory capsule: durable notes from earlier conversations on this device. Open one with memory_capsule_read(id).\n'
    + `${lines.join('\n')}${more}`
}

/* ------------------------------------------------------------------ */
/* Tools                                                               */
/* ------------------------------------------------------------------ */

function textTool(options) {
  return {
    name: options.name,
    description: options.description,
    parameters: options.parameters,
    output: {
      schema: options.outputSchema,
      render: (_args, value) => [{ type: 'text', text: options.render(value) }],
    },
    async execute(args) {
      return options.execute(args !== null && typeof args === 'object' ? args : {})
    },
  }
}

function requireString(value, field, max) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`memory: \`${field}\` must be a non-empty string`)
  }
  const trimmed = value.trim()
  if (trimmed.length > max) throw new Error(`memory: \`${field}\` must be at most ${max} characters`)
  return trimmed
}

function normalizeTags(value) {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('memory: `tags` must be an array of short strings')
  if (value.length > TAGS_MAX) throw new Error(`memory: at most ${TAGS_MAX} tags`)
  return value.map(tag => requireString(tag, 'tags[]', TAG_MAX))
}

function registerTools(ctx, config) {
  ctx.tools.register(textTool({
    name: 'memory_capsule_save',
    description: 'Save one compact, durable note distilled from the current conversation so a later conversation can use it. Call this when the user says the configured extract phrase (default "提取记忆") or otherwise asks you to remember or compress this conversation; for the extract phrase, summarize the whole conversation in one note. Reusing an existing title updates that note instead of duplicating it.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'brief'],
      properties: {
        title: { type: 'string', description: 'Short label, at most 24 characters. Reuse it to revise the same note.' },
        brief: { type: 'string', description: 'The compressed note: decisions, preferences, constraints, names, ongoing work, next steps. Around 400 characters; never credentials.' },
        tags: { type: 'array', items: { type: 'string' }, description: '1-4 short topic words.' },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'title', 'updated'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        updated: { type: 'boolean' },
      },
    },
    render: value => `${value.updated ? 'Updated' : 'Saved'} memory "${value.title}" (${value.id}).`,
    execute(args, exec) {
      const title = requireString(args.title, 'title', TITLE_MAX)
      const brief = requireString(args.brief, 'brief', BRIEF_MAX)
      const tags = normalizeTags(args.tags)
      const sessionId = typeof exec?.agent?.session?.id === 'string' ? exec.agent.session.id : undefined
      const entries = loadEntries(config.dir)
      const existing = entries.find(entry => entry.title.toLowerCase() === title.toLowerCase())
      const now = new Date()
      if (existing !== undefined) {
        const next = {
          ...existing,
          title,
          brief,
          tags,
          updated: now.toISOString(),
          ...sessionId !== undefined ? { sessionId } : {},
        }
        writeEntry(config.dir, next)
        return { id: next.id, title: next.title, updated: true }
      }
      const entry = {
        version: ENTRY_VERSION,
        id: makeId(now),
        title,
        brief,
        tags,
        created: now.toISOString(),
        ...sessionId !== undefined ? { sessionId } : {},
      }
      writeEntry(config.dir, entry)
      return { id: entry.id, title: entry.title, updated: false }
    },
  }))

  ctx.tools.register(textTool({
    name: 'memory_capsule_search',
    description: 'Find durable notes saved by memory_capsule_save. Omit `query` to list the most recent notes. Matching is a case-insensitive substring over titles, tags, and note text.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'Words to look for. Omit to list recent notes.' },
        limit: { type: 'integer', description: 'Maximum results, 1-50. Defaults to 10.' },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['total', 'results'],
      properties: {
        total: { type: 'integer' },
        results: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'title', 'created', 'excerpt'],
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              created: { type: 'string' },
              excerpt: { type: 'string' },
            },
          },
        },
      },
    },
    render(value) {
      if (value.results.length === 0) return 'No matching memory notes.'
      const lines = value.results.map(item => `- ${item.id} · ${item.title} (${dateOnly(item.created)}) — ${item.excerpt}`)
      return `${value.total} matching note${value.total === 1 ? '' : 's'}:\n${lines.join('\n')}`
    },
    execute(args) {
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
      const limit = Number.isSafeInteger(args.limit) ? Math.min(50, Math.max(1, args.limit)) : 10
      const all = loadEntries(config.dir)
      const matches = query.length === 0
        ? all
        : all.filter(entry => entry.title.toLowerCase().includes(query)
          || entry.brief.toLowerCase().includes(query)
          || entry.tags.some(tag => tag.toLowerCase().includes(query)))
      return {
        total: matches.length,
        results: matches.slice(0, limit).map(entry => ({
          id: entry.id,
          title: entry.title,
          created: entry.created,
          excerpt: excerpt(entry.brief, 120),
        })),
      }
    },
  }))

  ctx.tools.register(textTool({
    name: 'memory_capsule_read',
    description: 'Read one saved memory note in full by its id (or an unambiguous id prefix).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'The id shown in the memory index or by memory_capsule_search.' },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'title', 'brief', 'created'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        brief: { type: 'string' },
        created: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
    render(value) {
      const tags = value.tags !== undefined && value.tags.length > 0 ? `\nTags: ${value.tags.join(', ')}` : ''
      const when = new Date(value.created)
      const stamp = Number.isNaN(when.getTime()) ? value.created : when.toLocaleString('zh-CN', { hour12: false })
      return `# ${value.title}\n${stamp}${tags}\n\n${value.brief}`
    },
    execute(args) {
      const id = requireString(args.id, 'id', 64)
      const entry = findEntry(config.dir, id)
      if (entry === undefined) throw new Error(`memory: no note with id "${id}"`)
      return {
        id: entry.id,
        title: entry.title,
        brief: entry.brief,
        created: entry.created,
        ...entry.tags.length > 0 ? { tags: entry.tags } : {},
      }
    },
  }))

  ctx.tools.register(textTool({
    name: 'memory_capsule_delete',
    description: 'Delete one saved memory note by its id. Use only when the user asks you to forget something.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'The exact id of the note to delete.' },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'deleted'],
      properties: {
        id: { type: 'string' },
        deleted: { type: 'boolean' },
      },
    },
    render: value => value.deleted ? `Deleted memory ${value.id}.` : `Memory ${value.id} was already gone.`,
    execute(args) {
      const id = requireString(args.id, 'id', 64)
      const entry = findEntry(config.dir, id)
      if (entry === undefined) return { id, deleted: false }
      try {
        rmSync(join(config.dir, `${entry.id}.json`))
      } catch {
        return { id: entry.id, deleted: false }
      }
      invalidate(config.dir)
      return { id: entry.id, deleted: true }
    },
  }))
}

/* ------------------------------------------------------------------ */
/* Plugin                                                              */
/* ------------------------------------------------------------------ */

/**
 * Register the memory tools and prompt contributions.
 * @param ctx - registrant context carrying the tool and prompt services.
 * @param rawConfig - optional `{ trigger, dir, maxEntries, maxChars }` from the patch row.
 */
export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  registerTools(ctx, config)
  const prompt = ctx.systemPrompt
  // Prompt services differ between DSH releases; the tools still work without them.
  if (typeof prompt?.context === 'function') {
    prompt.context({
      name: CONTEXT_NAME,
      order: 300,
      interpolate: false,
      text: () => {
        try {
          return renderIndex(config)
        } catch {
          return ''
        }
      },
    })
  }
  if (typeof prompt?.section === 'function') {
    prompt.section({
      name: SECTION_NAME,
      order: 2450,
      interpolate: false,
      text: buildPolicy(config),
    })
  }
}
