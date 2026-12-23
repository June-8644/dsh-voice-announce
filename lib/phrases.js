/**
 * Default spoken phrases and the helpers that turn agent events into one short
 * sentence worth saying out loud.
 */

/** Tool names that appear in an approval request, in words a human reads aloud. */
const TOOL_LABELS = {
  pwsh: '运行命令',
  bash: '运行命令',
  write: '写文件',
  edit: '改文件',
  present: '生成交付文件',
  workflow: '跑多智能体流程',
  subagent: '派发子任务',
  subagent_fork: '派发子任务',
  web_fetch: '访问网页',
  web_search: '联网搜索',
  install_bundle: '安装插件',
  plugin_manager: '改插件配置',
};

export const DEFAULT_PHRASES = {
  done: '任务完成',
  interrupted: '任务已中断',
  cancelled: '任务已停止',
  error: '任务出错，请查看',
  blocked: '任务被拦截，需要你确认',
  maxTokens: '输出达到上限',
  approval: '需要你授权',
  question: '需要你回答一个问题',
  ready: '语音播报已就绪',
};

/** Turn endings that are worth announcing, mapped to the phrase key. */
export const TURN_END_KINDS = {
  completed: 'done',
  aborted: 'interrupted',
  interrupted: 'interrupted',
  blocked: 'blocked',
  error: 'error',
  'max-tokens': 'maxTokens',
};

/**
 * Flatten an assistant message into plain speakable text.
 * @param {any} message logged `assistant/message` payload.
 * @returns {string} the concatenated text blocks, whitespace-collapsed.
 */
export function assistantText(message) {
  const content = message?.content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Shorten a sentence so it is worth speaking: strips markdown noise, drops
 * URLs and code fences, and cuts on a natural boundary.
 * @param {string} text source text.
 * @param {number} limit maximum characters.
 * @returns {string} the shortened text ('' when nothing survives).
 */
export function shorten(text, limit) {
  const cleaned = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[>#\-*+\d.\s]+/gm, ' ')
    .replace(/[*_~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= limit) return cleaned;
  const head = cleaned.slice(0, limit);
  const cut = Math.max(head.lastIndexOf('，'), head.lastIndexOf('。'), head.lastIndexOf('；'), head.lastIndexOf(','));
  return (cut > limit / 2 ? head.slice(0, cut) : head).trim();
}

/**
 * Name the action an approval prompt is about.
 * @param {string} toolName tool being authorized.
 * @returns {string} a short human phrase.
 */
export function describeTool(toolName) {
  if (!toolName) return '执行一个操作';
  return TOOL_LABELS[toolName] ?? toolName;
}
