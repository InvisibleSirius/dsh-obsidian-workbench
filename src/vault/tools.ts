/**
 * 模型工具注册：obsidian_* 命名空间。
 * 只读工具始终可用（仍受 Vault 授权与路径防护约束）；写入工具默认关闭，
 * 开启后每次写入必须通过 approval 审批（fail-closed）。
 * 每个结果：ok/错误码分离（未找到 vs 读取失败 vs 未授权等），绝不伪造结果。
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { VaultService } from './service.js'
import type { ContextBus } from './context-bus.js'
import { CITATION_FORMAT_GUIDE } from '../shared/citations.js'

interface ToolScope {
  tools: { register(tool: unknown): () => void }
  logger?: { info(msg: string): void; warn(msg: string): void }
  effect?(fn: () => () => void): void
}

const CITE = ' 引用来源必须使用固定格式 [vault:<vault名>/<相对路径>#<标题>:L<起>-L<止>]；不得编造引用。'
export function registerObsidianTools(scope: ToolScope, service: VaultService, bus: ContextBus): void {
  const register = (tool: unknown): void => {
    if (scope.effect) scope.effect(() => (scope.tools.register as (t: unknown) => () => void)(tool))
    else (scope.tools.register as (t: unknown) => () => void)(tool)
  }

  register(defineTool({
    name: 'obsidian_list_vaults',
    description: '列出已授权的 Obsidian Vault（含激活项、写授权与索引状态）。未授权目录不会出现。',
    parameters: {},
    timeoutMs: 15000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute() {
      const av = service.activeVault()
      return { text: JSON.stringify({ ok: true, vaults: service.listVaults().map(function (v) { return { id: v.id, name: v.name, confirmed: v.confirmed, allowWrite: v.allowWrite, active: av !== null && av.id === v.id } }), writeMode: service.config().writeMode }, null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_list_files',
    description: '列出指定 Vault 中某目录下的子目录与文件（实时读取，默认只读）。返回相对路径与大小/修改时间；.obsidian 等系统目录与用户排除项自动隐藏。' + CITE,
    parameters: {
      vault_id: { type: 'string', description: 'Vault id（obsidian_list_vaults 返回；缺省用当前激活 Vault）' },
      dir: { type: 'string', description: '目录相对路径，留空为 Vault 根' },
    },
    timeoutMs: 15000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { vault_id?: string; dir?: string }) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      const result = await service.tree(vault.id, args.dir ?? '')
      return { text: JSON.stringify(result, null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_read_note',
    description: '读取 Vault 中的 Markdown 笔记全文或片段。可用 heading（标题）或行号限定范围；超过字符上限会截断并明确标记 truncated=true。返回路径、标题、行号范围与规范引用。' + CITE,
    parameters: {
      path: { type: 'string', required: true, description: '笔记相对路径（相对 Vault 根，正斜杠）' },
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
      heading: { type: 'string', description: '只读该标题区块（匹配标题文本）' },
      start_line: { type: 'integer', description: '起始行（1-based；与 end_line 配合）' },
      end_line: { type: 'integer', description: '结束行（1-based，含）' },
      max_chars: { type: 'integer', description: '字符上限（默认按设置，上限 200000）' },
    },
    timeoutMs: 30000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { path: string; vault_id?: string; heading?: string; start_line?: number; end_line?: number; max_chars?: number }) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      const result = await service.readNote(vault.id, args.path, {
        heading: args.heading,
        startLine: args.start_line,
        endLine: args.end_line,
        maxChars: args.max_chars,
      })
      return { text: JSON.stringify(result, null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_search',
    description: '在 Vault 本地全文索引中检索（SQLite FTS5，CJK 逐字匹配；索引未构建时先调用 obsidian_index_status 查看状态）。返回命中笔记路径、标题与含行号的上下文片段。' + CITE,
    parameters: {
      query: { type: 'string', required: true, description: '检索词（支持中文/英文片段）' },
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
      limit: { type: 'integer', description: '返回条数上限（默认 50，最大 200）' },
    },
    timeoutMs: 30000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { query: string; vault_id?: string; limit?: number }) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      const result = await service.search(vault.id, args.query, args.limit ?? 0)
      return { text: JSON.stringify(result, null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_get_outline',
    description: '读取笔记的标题大纲（层级、标题文本、锚点、行号）。用于定位章节后再精读。',
    parameters: {
      path: { type: 'string', required: true, description: '笔记相对路径' },
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
    },
    timeoutMs: 15000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { path: string; vault_id?: string }) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      return { text: JSON.stringify(await service.outline(vault.id, args.path), null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_get_backlinks',
    description: '查找引用了指定笔记的全部笔记（wikilink 与 Markdown 链接，含行号）。返回引用来源路径、显示文本与规范引用。',
    parameters: {
      path: { type: 'string', required: true, description: '被引用笔记的相对路径' },
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
    },
    timeoutMs: 15000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { path: string; vault_id?: string }) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      return { text: JSON.stringify(await service.backlinks(vault.id, args.path), null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_get_tags',
    description: '列出 Vault 全部标签及出现次数（按频次降序）。',
    parameters: {
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
    },
    timeoutMs: 15000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { vault_id?: string }) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      return { text: JSON.stringify(await service.tags(vault.id), null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_get_note_metadata',
    description: '读取笔记元数据：frontmatter、标签、标题、标题数、链接数、行数、大小与修改时间。',
    parameters: {
      path: { type: 'string', required: true, description: '笔记相对路径' },
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
    },
    timeoutMs: 15000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { path: string; vault_id?: string }) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      return { text: JSON.stringify(await service.metadata(vault.id, args.path), null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_get_context',
    description: '组装多篇笔记的上下文包：全文/标题区块/行号范围，受字符预算约束（逐条标记是否截断），并把内容附加到本轮之后的模型上下文。回答必须用 [vault:...] 格式标注来源。' + CITE,
    parameters: {
      paths: { type: 'array', items: { type: 'string' }, description: '笔记相对路径数组' },
      headings: { type: 'array', items: { type: 'string' }, description: '与 paths 对应的标题数组（可为空串）' },
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
      budget_chars: { type: 'integer', description: '总字符预算（默认按设置，上限 200000）' },
    },
    timeoutMs: 60000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { paths?: string[]; headings?: string[]; vault_id?: string; budget_chars?: number }, exec) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      const paths = Array.isArray(args.paths) ? args.paths : []
      const headings = Array.isArray(args.headings) ? args.headings : []
      const items = paths.map(function (p, i) { return { path: p, heading: headings[i] || undefined } })
      const result = await service.buildContextEntries(vault.id, items, args.budget_chars ?? 0)
      if (!result.ok) return { text: JSON.stringify(result, null, 2) }
      const message = bus.buildMessage(result.entries)
      if (message) {
        try {
          exec.deferContext(message)
        } catch {
          /* deferContext 不可用时退化为返回文本，不伪造 */
        }
      }
      return {
        text: JSON.stringify({
          ok: true,
          entries: result.entries.map(function (e) { return { citation: e.citation, kind: e.kind, chars: e.chars, truncated: e.truncated } }),
          totalChars: result.totalChars,
          budgetChars: result.budgetChars,
          injected: !!message,
        }, null, 2),
      }
    },
  }))

  register(defineTool({
    name: 'obsidian_open_note',
    description: '返回打开指定笔记所需的规范定位信息（Vault、相对路径、标题、引用 token），并在工作台界面打开笔记（记录到最近打开）。' + CITE,
    parameters: {
      path: { type: 'string', required: true, description: '笔记相对路径' },
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
      heading: { type: 'string', description: '定位到的标题（可选）' },
    },
    timeoutMs: 15000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { path: string; vault_id?: string; heading?: string }) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      return { text: JSON.stringify(await service.openNote(vault.id, args.path, args.heading), null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_index_status',
    description: '查看或重建 Vault 本地索引（首次构建/增量更新/重建）。返回文件数、标题数、链接数、标签数与后端类型。',
    parameters: {
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
      rebuild: { type: 'boolean', description: 'true 时触发重建并等待完成' },
    },
    timeoutMs: 300000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { vault_id?: string; rebuild?: boolean }) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      if (args.rebuild) {
        const result = await service.rebuild(vault.id)
        return { text: JSON.stringify(result, null, 2) }
      }
      return { text: JSON.stringify({ ok: true, stats: service.indexStatus(vault.id) }, null, 2) }
    },
  }))

  // ── 受控写入（默认关闭；启用后每次写入必须审批） ──

  register(defineTool({
    name: 'obsidian_create_note',
    description: '在 Vault 中新建 Markdown 笔记（受控写入）。默认关闭；开启后需要用户明确审批。目标已存在时拒绝覆盖；写入为原子操作，附操作日志。' + CITE,
    parameters: {
      path: { type: 'string', required: true, description: '新笔记相对路径（.md 结尾，相对 Vault 根）' },
      content: { type: 'string', required: true, description: '笔记完整内容（Markdown）' },
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
    },
    timeoutMs: 120000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { path: string; content: string; vault_id?: string }, exec) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      const result = await service.write(vault.id, 'create', { path: args.path, content: args.content }, { agent: exec.agent, callId: exec.callId, signal: exec.signal })
      return { text: JSON.stringify(result, null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_append_note',
    description: '向已有笔记末尾追加内容（受控写入）。默认关闭；开启后需要用户明确审批；写入前做冲突检测（文件被外部修改则取消）。' + CITE,
    parameters: {
      path: { type: 'string', required: true, description: '笔记相对路径' },
      content: { type: 'string', required: true, description: '要追加的 Markdown 内容' },
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
    },
    timeoutMs: 120000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { path: string; content: string; vault_id?: string }, exec) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      const result = await service.write(vault.id, 'append', { path: args.path, content: args.content }, { agent: exec.agent, callId: exec.callId, signal: exec.signal })
      return { text: JSON.stringify(result, null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_update_note',
    description: '局部修改笔记：old_text 必须唯一匹配，替换为 new_text（受控写入）。默认关闭；开启后需要用户明确审批并展示替换预览；写入前做冲突检测。' + CITE,
    parameters: {
      path: { type: 'string', required: true, description: '笔记相对路径' },
      old_text: { type: 'string', required: true, description: '被替换的唯一片段' },
      new_text: { type: 'string', required: true, description: '替换后的内容' },
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
    },
    timeoutMs: 120000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { path: string; old_text: string; new_text: string; vault_id?: string }, exec) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      const result = await service.write(vault.id, 'update', { path: args.path, oldText: args.old_text, newText: args.new_text }, { agent: exec.agent, callId: exec.callId, signal: exec.signal })
      return { text: JSON.stringify(result, null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_save_note',
    description: '手动保存整篇笔记（编辑器全文件保存，显式用户行为，无需额外审批）。必须提供 expected_hash（上次读取得到的 contentHash）；文件在此期间被外部修改时拒绝覆盖并返回冲突信息（current_hash/current_content）。写开关关闭或 Vault 未授权写入时返回 write_disabled。成功返回新 content_hash 与 mtime。' + CITE,
    parameters: {
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
      request_id: { type: 'string', required: true, description: '隐藏编辑信封中的 requestId；用于把建议绑定到唯一用户操作' },
      path: { type: 'string', required: true, description: '笔记相对路径' },
      content: { type: 'string', required: true, description: '保存的完整新内容（UTF-8）' },
      expected_hash: { type: 'string', required: true, description: '上次读取的 contentHash（冲突保护）' },
    },
    timeoutMs: 60000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { path: string; content: string; expected_hash: string; vault_id?: string }) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      const result = await service.saveNote({
        vaultId: vault.id,
        path: args.path,
        content: args.content,
        expectedHash: args.expected_hash,
      })
      return { text: JSON.stringify(result, null, 2) }
    },
  }))

  register(defineTool({
    name: 'obsidian_propose_edit',
    description: '为笔记中的一段原文创建修改建议（只创建建议，绝不写盘）：用户在编辑器中选中文字并选择操作（改写/精简/扩写/学术化/解释/提取要点/补充论证/检查逻辑/自定义），模型产出 new_text 并用本工具提交。用户在编辑器 Diff 卡中点击“接受”后，系统才会再次校验 expected_hash 并原子写盘；文件在建议生成期间被修改时拒绝应用。' + CITE,
    parameters: {
      vault_id: { type: 'string', description: 'Vault id（缺省用当前激活 Vault）' },
      path: { type: 'string', required: true, description: '笔记相对路径' },
      old_text: { type: 'string', required: true, description: '被替换的原文片段（必须与编辑器选区逐字一致）' },
      new_text: { type: 'string', required: true, description: '建议的新文本' },
      reason: { type: 'string', description: '操作类型：改写/精简/扩写/学术化/解释/提取要点/补充论证/检查逻辑/自定义' },
      expected_hash: { type: 'string', required: true, description: '选区所在笔记当前的 contentHash（由编辑器提供，用于接受时冲突校验）' },
      selection_start: { type: 'number', description: '选区起始字符偏移（可选）' },
      selection_end: { type: 'number', description: '选区结束字符偏移（可选）' },
    },
    timeoutMs: 60000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
      render: function (_args, value) { return [{ type: 'text', text: value.text }] },
    },
    async execute(args: { vault_id?: string; request_id: string; path: string; old_text: string; new_text: string; reason?: string; expected_hash: string; selection_start?: number; selection_end?: number }, exec) {
      const vault = service.vaultById(args.vault_id ?? '') ?? service.activeVault()
      if (!vault) return { text: JSON.stringify({ ok: false, code: 'no_vault', message: '未配置任何 Vault。' }) }
      const sessionId = (exec && typeof (exec as { agent?: { id?: string } }).agent?.id === 'string' ? (exec as { agent: { id: string } }).agent.id : '') || 'unknown'
      const result = service.createProposal({
        sessionId,
        requestId: args.request_id,
        vaultId: vault.id,
        path: args.path,
        selectionStart: args.selection_start,
        selectionEnd: args.selection_end,
        oldText: args.old_text,
        newText: args.new_text,
        reason: args.reason ?? '修改建议',
        expectedHash: args.expected_hash,
      })
      return { text: JSON.stringify(result, null, 2) }
    },
  }))
}

export { CITE, CITATION_FORMAT_GUIDE }
