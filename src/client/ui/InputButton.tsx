/**
 * InputButton：conversation.input.left 小按钮（session scope）。
 * 打开/关闭左侧导航；消费 root scope 的统一命令
 * pendingAskWithContext（提问 + 上下文同一条命令）/ pendingAiAction
 * （持有 sessionId 与 inputActions）。
 * AI 操作只填充明确指令并触发模型调用 obsidian_propose_edit，绝不直接写文件。
 */
import React, { useEffect } from 'react'
import { useSyncExternalStore } from 'react'
import { getSnapshot, subscribe, toggleLeft, takeAskWithContext, takePendingAiAction, addContext, refreshContext, setActiveSessionId } from '../store.js'
import type { AiActionRequest } from '../store.js'

interface Props {
  sessionId?: string
  inputActions?: { setDraft(text: string): void }
}

/** 明确指令模板：模型只执行 obsidian_propose_edit，绝不直接写文件。 */
const AI_ACTION_PROMPTS: Record<string, (a: AiActionRequest) => string> = {
  '改写': (a) => '请改写我在笔记中选中的文本，使其表达更流畅、更准确。\n\n要求：\n1. 只调用 obsidian_propose_edit 提交建议（reason 填「改写」），绝不直接写文件。\n2. path 填 "' + a.path + '"，old_text 必须与下面「选中文本」逐字一致，new_text 是你改写后的版本。\n3. expected_hash 填 "' + a.expectedHash + '"。\n4. 不要做其它无关操作。\n\n选中文本（第 ' + a.startLine + ' 行附近）：\n"""\n' + a.selectionText + '\n"""',
  '精简': (a) => '请精简我在笔记中选中的文本，去掉冗余，保留核心信息。\n\n要求：\n1. 只调用 obsidian_propose_edit 提交建议（reason 填「精简」），绝不直接写文件。\n2. path 填 "' + a.path + '"，old_text 必须与下面「选中文本」逐字一致，new_text 是你精简后的版本。\n3. expected_hash 填 "' + a.expectedHash + '"。\n4. 不要做其它无关操作。\n\n选中文本（第 ' + a.startLine + ' 行附近）：\n"""\n' + a.selectionText + '\n"""',
  '扩写': (a) => '请扩写我在笔记中选中的文本，补充细节、例子或论证，保持原有语气和结构。\n\n要求：\n1. 只调用 obsidian_propose_edit 提交建议（reason 填「扩写」），绝不直接写文件。\n2. path 填 "' + a.path + '"，old_text 必须与下面「选中文本」逐字一致，new_text 是你扩写后的版本。\n3. expected_hash 填 "' + a.expectedHash + '"。\n4. 不要做其它无关操作。\n\n选中文本（第 ' + a.startLine + ' 行附近）：\n"""\n' + a.selectionText + '\n"""',
  '学术化': (a) => '请将我在笔记中选中的文本改写为更正式、严谨的学术化表达。\n\n要求：\n1. 只调用 obsidian_propose_edit 提交建议（reason 填「学术化」），绝不直接写文件。\n2. path 填 "' + a.path + '"，old_text 必须与下面「选中文本」逐字一致，new_text 是你学术化后的版本。\n3. expected_hash 填 "' + a.expectedHash + '"。\n4. 不要做其它无关操作。\n\n选中文本（第 ' + a.startLine + ' 行附近）：\n"""\n' + a.selectionText + '\n"""',
  '解释': (a) => '请解释我在笔记中选中的文本：先给出通俗易懂的解释，再展开必要的背景与细节。\n\n要求：\n1. 只调用 obsidian_propose_edit 提交建议（reason 填「解释」），绝不直接写文件。\n2. path 填 "' + a.path + '"，old_text 必须与下面「选中文本」逐字一致，new_text 是你扩写解释后的版本（保留原义）。\n3. expected_hash 填 "' + a.expectedHash + '"。\n4. 不要做其它无关操作。\n\n选中文本（第 ' + a.startLine + ' 行附近）：\n"""\n' + a.selectionText + '\n"""',
  '提取要点': (a) => '请提取我在笔记中选中文本的要点，以简洁的要点列表改写该段落。\n\n要求：\n1. 只调用 obsidian_propose_edit 提交建议（reason 填「提取要点」），绝不直接写文件。\n2. path 填 "' + a.path + '"，old_text 必须与下面「选中文本」逐字一致，new_text 是你提取的要点列表。\n3. expected_hash 填 "' + a.expectedHash + '"。\n4. 不要做其它无关操作。\n\n选中文本（第 ' + a.startLine + ' 行附近）：\n"""\n' + a.selectionText + '\n"""',
  '补充论证': (a) => '请为我在笔记中选中的文本补充论证：增加理由、证据或反例，使观点更有说服力。\n\n要求：\n1. 只调用 obsidian_propose_edit 提交建议（reason 填「补充论证」），绝不直接写文件。\n2. path 填 "' + a.path + '"，old_text 必须与下面「选中文本」逐字一致，new_text 是补充论证后的版本。\n3. expected_hash 填 "' + a.expectedHash + '"。\n4. 不要做其它无关操作。\n\n选中文本（第 ' + a.startLine + ' 行附近）：\n"""\n' + a.selectionText + '\n"""',
  '检查逻辑': (a) => '请检查我在笔记中选中文本的逻辑问题（矛盾、跳跃、循环论证、事实错误），并直接在原文上修订。\n\n要求：\n1. 只调用 obsidian_propose_edit 提交建议（reason 填「检查逻辑」），绝不直接写文件。\n2. path 填 "' + a.path + '"，old_text 必须与下面「选中文本」逐字一致，new_text 是修订后的版本（若无问题可保持原样并说明）。\n3. expected_hash 填 "' + a.expectedHash + '"。\n4. 不要做其它无关操作。\n\n选中文本（第 ' + a.startLine + ' 行附近）：\n"""\n' + a.selectionText + '\n"""',
}

function buildAiActionPrompt(action: AiActionRequest): string {
  if (action.operation === '自定义' && action.customInstruction) {
    return '请按下面的自定义指令处理我在笔记中选中的文本：\n\n自定义指令：' + action.customInstruction + '\n\n要求：\n1. 只调用 obsidian_propose_edit 提交建议（reason 填「自定义」），绝不直接写文件。\n2. path 填 "' + action.path + '"，old_text 必须与下面「选中文本」逐字一致，new_text 是处理后的版本。\n3. expected_hash 填 "' + action.expectedHash + '"。\n4. 不要做其它无关操作。\n\n选中文本（第 ' + action.startLine + ' 行附近）：\n"""\n' + action.selectionText + '\n"""'
  }
  const fn = AI_ACTION_PROMPTS[action.operation]
  if (!fn) return ''
  return fn(action)
}

export function InputButton(props: Props): React.ReactElement {
  const snap = useSyncExternalStore(subscribe, getSnapshot)

  useEffect(() => {
    if (!props.sessionId) return
    void refreshContext(props.sessionId)
  }, [props.sessionId])

  useEffect(() => {
    const timer = window.setInterval(() => {
      // 消费 root scope 统一命令（Reader 发起）：先注入上下文，成功后再填提问，
      // 单槽原子出队 —— 不存在“提问已填充但上下文尚未注入”的竞态。
      const ask = takeAskWithContext()
      if (ask && props.sessionId) {
        setActiveSessionId(props.sessionId)
        void addContext(props.sessionId, ask.contextItems, snap.state?.activeVaultId ?? '').then((res) => {
          if (!res.ok) {
            console.warn('[obsidian-workbench] 加入上下文失败：' + (res.message ?? ''))
          }
          // question 为空 = 只加入上下文（如“加入上下文”按钮），不填输入框。
          if (ask.question && props.inputActions) {
            let question = ask.question
            if (ask.withSelection && snap.selectionText) {
              question = ask.question + '\n\n（选中文本已作为上下文加入，见上方 chips）'
            }
            props.inputActions.setDraft(question)
          }
        })
      }
      // AI 编辑操作：填充明确指令（模型只提交建议，写盘由接受流程完成）
      const aiAction = takePendingAiAction()
      if (aiAction && props.inputActions) {
        if (props.sessionId) setActiveSessionId(props.sessionId)
        const prompt = buildAiActionPrompt(aiAction)
        if (prompt) {
          // 选中文本同时加入上下文（与询问选中文本一致），确保模型逐字可见
          void addContext(props.sessionId ?? '', [{ path: aiAction.path, selectionText: aiAction.selectionText, startLine: aiAction.startLine }], snap.state?.activeVaultId ?? '').then(() => {
            props.inputActions?.setDraft(prompt)
          })
        }
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [props.sessionId, props.inputActions, snap.selectionText, snap.state?.activeVaultId])

  return React.createElement('button', {
    type: 'button',
    title: '打开 Obsidian 笔记导航（' + snap.contextEntries.length + ' 段上下文待注入）',
    onClick: () => toggleLeft(),
    style: {
      height: 26,
      padding: '0 8px',
      borderRadius: 8,
      border: '1px solid transparent',
      background: 'none',
      color: 'var(--dsw-alias-label-secondary, #ccc)',
      cursor: 'pointer',
      fontSize: 13,
      display: 'inline-flex',
      alignItems: 'center',
      gap: 4,
    },
  }, snap.contextEntries.length > 0 ? '📚' + snap.contextEntries.length : '📚')
}
