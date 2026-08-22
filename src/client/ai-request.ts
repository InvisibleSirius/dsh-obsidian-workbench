/** User-visible intent and hidden model context for a structured note edit. */

export interface AiRequestEnvelope {
  requestId: string
  visibleText: string
  operation: string
  vaultId: string
  path: string
  selection: string
  line: number
  expectedHash: string
  hiddenInstructions: string
  customInstruction?: string
  selectionStart?: number
  selectionEnd?: number
}

export type AiRequestPhase = 'queued' | 'prepared' | 'cancelled'

export interface AiRequestStatus {
  envelope: AiRequestEnvelope
  phase: AiRequestPhase
}

function requestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID
  if (randomUuid) return randomUuid.call(globalThis.crypto)
  return 'ai-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

function operationText(operation: string): string {
  if (operation === '改写') return '使表达更准确、自然'
  if (operation === '精简') return '保留核心信息并去掉冗余'
  if (operation === '扩写') return '补充必要的细节与论证'
  if (operation === '学术化') return '使表达更正式、严谨'
  if (operation === '解释') return '补充清晰、易懂的解释'
  if (operation === '提取要点') return '提取为清晰的要点'
  if (operation === '补充论证') return '补充理由、证据或反例'
  if (operation === '检查逻辑') return '修订矛盾、跳跃或事实问题'
  if (operation === '自定义') return '按自定义要求处理'
  return '处理选中的内容'
}

/** Build the only text that may enter the visible conversation composer. */
export function visibleAiIntent(operation: string, selection: string, customInstruction?: string): string {
  const count = Array.from(selection).length
  const detail = customInstruction ? '：' + customInstruction.trim() : ''
  if (operation === '自定义') return `按自定义要求处理选中的 ${count} 个字${detail}。`
  return `${operation}选中的 ${count} 个字，${operationText(operation)}${detail}。`
}

/** Build technical instructions that never enter the visible composer. */
export function hiddenAiInstructions(input: {
  requestId: string
  operation: string
  vaultId: string
  path: string
  selection: string
  expectedHash: string
  line: number
  customInstruction?: string
}): string {
  return [
    '这是一个结构化 Obsidian 修改请求的隐藏上下文。',
    '用户已经明确选择了操作；只调用 obsidian_propose_edit 创建建议，绝不直接写盘。',
    'request_id=' + input.requestId,
    'reason=' + input.operation,
    'vault_id=' + input.vaultId,
    'path=' + input.path,
    'expected_hash=' + input.expectedHash,
    'selection_line=' + input.line,
    'old_text 必须与 selection 逐字一致。',
    input.customInstruction ? 'custom_instruction=' + input.customInstruction : '',
    '<selection>',
    input.selection,
    '</selection>',
  ].filter(Boolean).join('\n')
}

/** Create one immutable request envelope from the note read and exact selection. */
export function createAiRequestEnvelope(input: {
  operation: string
  vaultId: string
  path: string
  selection: string
  expectedHash: string
  line: number
  customInstruction?: string
  selectionStart?: number
  selectionEnd?: number
}): AiRequestEnvelope {
  const id = requestId()
  return {
    requestId: id,
    visibleText: visibleAiIntent(input.operation, input.selection, input.customInstruction),
    operation: input.operation,
    vaultId: input.vaultId,
    path: input.path,
    selection: input.selection,
    line: input.line,
    expectedHash: input.expectedHash,
    hiddenInstructions: hiddenAiInstructions({ ...input, requestId: id }),
    ...(input.customInstruction ? { customInstruction: input.customInstruction } : {}),
    ...(input.selectionStart === undefined ? {} : { selectionStart: input.selectionStart }),
    ...(input.selectionEnd === undefined ? {} : { selectionEnd: input.selectionEnd }),
  }
}
