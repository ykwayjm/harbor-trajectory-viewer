import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

export type Lang = 'en' | 'zh'

/** UI string tables. `{name}` placeholders are filled by t()'s vars argument. */
const messages: Record<Lang, Record<string, string>> = {
  en: {
    'settings.title': 'Model settings',
    'settings.close': 'Close',
    'settings.current': 'Active',
    'settings.key': 'API key',
    'settings.noKey': 'not set',
    'settings.preset': 'Presets',
    'settings.model': 'Model',
    'settings.baseURL': 'API base URL',
    'settings.format': 'API format',
    'settings.apiKey' : 'New API key',
    'settings.keyPlaceholder': 'leave empty to keep the current key',
    'settings.keys': 'Saved keys',
    'settings.addKeyBtn': '+ Add key',
    'settings.keyLabelPlaceholder': 'Name (e.g. WorkAI backup)',
    'settings.keyValuePlaceholder': 'Paste API key (sk-...)',
    'settings.saveKey': 'Save & use',
    'settings.editKey': 'Edit key',
    'settings.editKeyPlaceholder': 'Leave empty to keep existing key',
    'settings.cancel': 'Cancel',
    'settings.deleteKey': 'Delete key',
    'settings.test': 'Test connection',
    'settings.testing': 'Testing…',
    'settings.testOk': 'OK',
    'settings.testFail': 'Failed',
    'settings.save': 'Apply',
    'settings.saved': 'Applied — later requests use the new settings.',
    'settings.note': 'Settings last until the server restarts. To keep them, set HBTV_MODEL / HBTV_API_BASE / HBTV_API_KEY.',
    'tab.timeline': 'Timeline',
    'tab.diffs': 'Diffs',

    'sidebar.openAnother': '← Open another file',
    'sidebar.collapse': 'Collapse panel',
    'sidebar.expand': 'Show session details',
    'sidebar.jobs': 'Jobs',
    'sidebar.job.passed': 'Passed',
    'sidebar.job.failed': 'Failed',
    'sidebar.session': 'Session',
    'sidebar.stats': 'Stats',
    'sidebar.subagents': 'Subagents',
    'sidebar.modifiedFiles': 'Modified files',
    'sidebar.noEdits': 'No file edits in this trajectory.',
    'sidebar.annotations': 'Annotations',
    'sidebar.annCounts': '{s} summaries · {t} translations',
    'sidebar.showTranslations': 'Show translations',
    'sidebar.noAnnotations':
      'No annotations loaded. Generate them with the view-trajectory skill, or load a .hbtv.json file.',
    'sidebar.loadAnnotations': 'Load annotations…',
    'sidebar.parseWarning': '⚠ {n} step(s) could not be parsed.',
    'sidebar.theme': 'Theme',
    'sidebar.language': 'Language',
    'sidebar.themeLight': 'Light',
    'sidebar.themeDark': 'Dark',
    'sidebar.steps': 'steps',
    'sidebar.viewSubagent': 'View subagent trajectory',

    'stat.user': 'user',
    'stat.agent': 'agent',
    'stat.toolCalls': 'tool calls',
    'stat.outTokens': 'out tokens',
    'stat.inTokens': 'in tokens',
    'stat.cacheRead': 'cached',
    'stat.cost': 'cost (USD)',

    'diffs.changes': '{n} change',
    'diffs.changes_plural': '{n} changes',
    'diffs.files': '{n} file',
    'diffs.files_plural': '{n} files',
    'diffs.sourcePatch': 'model_patch.diff',
    'diffs.sourcePatchHint':
      'Showing the canonical patch from verifier/model_patch.diff.',
    'diffs.sourceReconstructed': 'reconstructed',
    'diffs.sourceReconstructedHint':
      'Reconstructed from the trajectory’s edit tool calls (no verifier/model_patch.diff found).',
    'diffs.unified': 'Unified',
    'diffs.split': 'Split',
    'diffs.wrap': 'Wrap',
    'diffs.noEdits':
      'No file edits detected. Agents that edit files via shell commands (e.g. echo > file) have no structured diffs.',
    'diffs.version': 'v{n}',
    'diffs.externalChange': 'external change detected',

    'tool.showInput': 'Show arguments',
    'tool.hideInput': 'Hide arguments',
    'tool.viewDiff': 'view diff →',

    'result.error': 'error',
    'result.result': 'result',
    'result.showResult': 'Show result',
    'result.hideResult': 'Hide result',
    'result.images': '{n} image(s)',
    'result.showLess': 'Show less',
    'result.showMore': 'Show {n} more chars',

    'thinking.label': 'Reasoning',
    'activity.details': 'Tool calls and reasoning',

    'phasemap.label': 'Run overview',
    'phase.explore': 'Reading and inspecting',
    'phase.edit': 'Writing code',
    'phase.run': 'Running experiments',
    'phase.debug': 'Debugging',
    'phase.analysis': 'Reasoning',
    'phase.other': 'Other work',
    'phase.aiAction': 'Summarise',
    'phase.aiRegenerate': 'Re-summarise',
    'phase.aiBusy': 'Summarising…',
    'phase.aiHint': 'Let the model read the messages and name each phase',
    'phase.restoredNote': 'Phase map restored from the previous visit',

    'translate.action': 'Translate the agent’s messages',
    'translate.label': 'Translate',
    'translate.doneNote': '{n} message(s) translated',
    'translate.restoredNote': '{n} translation(s) restored from the previous visit',
    'translate.error': 'Translation failed',
    'translate.failedCount': '{n} failed',

    'cluster.calls': '{n} tool call',
    'cluster.calls_plural': '{n} tool calls',

    'msg.user': 'User',
    'msg.assistant': 'Agent',
    'msg.translation': 'Translation',
    'msg.images': '{n} image(s)',

    'system.label': 'system',
    'observation.label': 'observation',
    'ctx.compaction': 'context compaction',
    'ctx.boundary': 'boundary: {b}',
    'subagent.delegated': 'Delegated subagent(s)',
    'subagent.open': 'open →',
    'subagent.external': 'external file',
    'breadcrumb.root': 'Root',

    'uploader.title': 'Harbor Trajectory Viewer',
    'uploader.tagline':
      'Drop an ATIF trajectory (.json) to visualize the timeline, tool calls, metrics, and code diffs.',
    'uploader.drop': 'Drop a trajectory here',
    'uploader.browse': 'or click to browse',
    'uploader.openFolder': 'Open folder',
    'uploader.noFolderTrajectories': 'No trajectory files found in this folder.',
    'uploader.hintLocation':
      'ATIF trajectories are the *.trajectory.json files Harbor writes to a job’s logs directory.',
    'uploader.hintCli': 'From a terminal you can also run',
    'uploader.emptyFile': 'The file is empty.',
    'uploader.noMessages':
      'No renderable steps found — is this a Harbor ATIF (.json) trajectory?',
    'uploader.feat1': 'Step timeline & tool calls',
    'uploader.feat2': 'Per-file code diffs',
    'uploader.feat3': 'Metrics, subagents & job folders',
    'uploader.demoAlt': 'Harbor Trajectory Viewer screenshot',
    'uploader.sister': 'Sister project',
    'uploader.sisterDesc': 'the same viewer for Claude Code .jsonl session logs',
    'uploader.ccAbout': 'about Claude Code',

    'landing.nav.features': 'Features',
    'landing.nav.quickstart': 'Quick start',
    'landing.nav.demo': 'Live demo',
    'landing.backHome': 'Home',
    'landing.hero.badge': 'Open source · Runs in your browser',
    'landing.hero.title': 'See what your Harbor agent did — turn by turn.',
    'landing.hero.subtitle':
      'Visualize a Harbor ATIF trajectory (.json): a readable timeline of prompts, thinking, tool calls and subagents, plus per-file red / green code diffs and run metrics. Open from the CLI, or drop a file in the browser.',
    'landing.hero.tryDemo': 'Try the live demo',
    'landing.hero.viewGithub': 'View on GitHub',
    'landing.hero.copied': 'Copied!',
    'landing.features.title': 'Everything in one view',
    'landing.features.subtitle':
      'No install required to explore — the live demo runs entirely client-side.',
    'landing.feat.timeline.title': 'Readable timeline',
    'landing.feat.timeline.desc':
      'Prompts, thinking, clustered tool calls and delegated subagents laid out in order, so a long run reads like a story.',
    'landing.feat.tools.title': 'Tool calls, decoded',
    'landing.feat.tools.desc':
      'Inputs and results for each tool are grouped and formatted — no more scrolling raw JSON.',
    'landing.feat.diffs.title': 'Per-file code diffs',
    'landing.feat.diffs.desc':
      'Every edit aggregated into red / green diffs per file (unified or split), or the verifier’s model_patch.diff when present.',
    'landing.feat.theme.title': 'Themes & i18n',
    'landing.feat.theme.desc':
      'Dark / light themes and English / 中文, remembered across sessions.',
    'landing.quickstart.title': 'Quick start',
    'landing.quickstart.subtitle':
      'Point it at any Harbor trajectory file or a folder of jobs — zero config.',
    'landing.quickstart.cliNote': 'Open a trajectory straight from your terminal:',
    'landing.quickstart.browserNote':
      'Prefer the browser? Open the live demo and drop a .json file in.',
    'landing.quickstart.openDemo': 'Open the live demo →',
    'landing.footer.tagline': 'Visualize Harbor ATIF trajectories in the browser.',
    'landing.footer.github': 'GitHub',
    'landing.footer.npm': 'npm',
    'landing.footer.demo': 'Live demo',
  },
  zh: {
    'settings.title': '模型设置',
    'settings.close': '关闭',
    'settings.current': '当前使用',
    'settings.key': '密钥',
    'settings.noKey': '未设置',
    'settings.preset': '常用预设',
    'settings.model': '模型',
    'settings.baseURL': 'API 地址',
    'settings.format': '接口格式',
    'settings.apiKey': '新密钥',
    'settings.keyPlaceholder': '留空则保持现有密钥',
    'settings.keys': '已存密钥',
    'settings.addKeyBtn': '+ 添加新密钥',
    'settings.keyLabelPlaceholder': '备注名称（如：WorkAI 备用）',
    'settings.keyValuePlaceholder': '输入 API 密钥（sk-...）',
    'settings.saveKey': '保存并使用',
    'settings.editKey': '编辑密钥',
    'settings.editKeyPlaceholder': '留空则保持原密钥不变',
    'settings.cancel': '取消',
    'settings.deleteKey': '删除密钥',
    'settings.test': '测试连接',
    'settings.testing': '测试中…',
    'settings.testOk': '连接成功',
    'settings.testFail': '失败',
    'settings.save': '应用',
    'settings.saved': '已应用，后续请求使用新设置。',
    'settings.note': '设置在重启服务后失效。要长期保留，请设置环境变量 HBTV_MODEL / HBTV_API_BASE / HBTV_API_KEY。',
    'tab.timeline': '时间线',
    'tab.diffs': '差异',

    'sidebar.openAnother': '← 打开其他文件',
    'sidebar.collapse': '收起面板',
    'sidebar.expand': '展开会话详情',
    'sidebar.jobs': '任务',
    'sidebar.job.passed': '通过',
    'sidebar.job.failed': '失败',
    'sidebar.session': '会话',
    'sidebar.stats': '统计',
    'sidebar.subagents': '子智能体',
    'sidebar.modifiedFiles': '修改的文件',
    'sidebar.noEdits': '本轨迹没有文件改动。',
    'sidebar.annotations': '标注',
    'sidebar.annCounts': '{s} 条摘要 · {t} 条译文',
    'sidebar.showTranslations': '显示译文',
    'sidebar.noAnnotations':
      '未加载标注。可用 view-trajectory 技能生成，或加载 .hbtv.json 文件。',
    'sidebar.loadAnnotations': '加载标注…',
    'sidebar.parseWarning': '⚠ {n} 个步骤无法解析。',
    'sidebar.theme': '主题',
    'sidebar.language': '语言',
    'sidebar.themeLight': '浅色',
    'sidebar.themeDark': '深色',
    'sidebar.steps': '步骤',
    'sidebar.viewSubagent': '查看子智能体轨迹',

    'stat.user': '用户',
    'stat.agent': '智能体',
    'stat.toolCalls': '工具调用',
    'stat.outTokens': '输出 token',
    'stat.inTokens': '输入 token',
    'stat.cacheRead': '缓存',
    'stat.cost': '成本 (USD)',

    'diffs.changes': '{n} 处改动',
    'diffs.changes_plural': '{n} 处改动',
    'diffs.files': '{n} 个文件',
    'diffs.files_plural': '{n} 个文件',
    'diffs.sourcePatch': 'model_patch.diff',
    'diffs.sourcePatchHint': '展示 verifier/model_patch.diff 中的规范补丁。',
    'diffs.sourceReconstructed': '轨迹重建',
    'diffs.sourceReconstructedHint':
      '由轨迹中的编辑类工具调用重建（未找到 verifier/model_patch.diff）。',
    'diffs.unified': '统一视图',
    'diffs.split': '分栏视图',
    'diffs.wrap': '自动换行',
    'diffs.noEdits':
      '未检测到文件改动。通过 shell 命令（如 echo > file）编辑文件的智能体没有结构化差异。',
    'diffs.version': '第 {n} 版',
    'diffs.externalChange': '检测到外部改动',

    'tool.showInput': '显示参数',
    'tool.hideInput': '隐藏参数',
    'tool.viewDiff': '查看差异 →',

    'result.error': '错误',
    'result.result': '结果',
    'result.showResult': '显示结果',
    'result.hideResult': '隐藏结果',
    'result.images': '{n} 张图片',
    'result.showLess': '收起',
    'result.showMore': '展开剩余 {n} 个字符',

    'thinking.label': '推理',
    'activity.details': '工具调用与推理',

    'phasemap.label': '全局进度',
    'phase.explore': '读取与检查',
    'phase.edit': '写代码',
    'phase.run': '运行实验',
    'phase.debug': '调试纠错',
    'phase.analysis': '分析推理',
    'phase.other': '其他工作',
    'phase.aiAction': '总结',
    'phase.aiRegenerate': '重新总结',
    'phase.aiBusy': '正在总结…',
    'phase.aiHint': '让模型读懂消息内容，为每一段命名',
    'phase.restoredNote': '已恢复上次的总结（无需重新总结）',

    'translate.action': '翻译智能体消息',
    'translate.label': '翻译',
    'translate.doneNote': '已翻译 {n} 条消息',
    'translate.restoredNote': '已恢复上次的 {n} 条翻译（无需重新翻译）',
    'translate.error': '翻译失败',
    'translate.failedCount': '{n} 条失败',

    'cluster.calls': '{n} 次工具调用',
    'cluster.calls_plural': '{n} 次工具调用',

    'msg.user': '用户',
    'msg.assistant': '智能体',
    'msg.translation': '译文',
    'msg.images': '{n} 张图片',

    'system.label': '系统',
    'observation.label': '观察',
    'ctx.compaction': '上下文压缩',
    'ctx.boundary': '边界：{b}',
    'subagent.delegated': '委派的子智能体',
    'subagent.open': '打开 →',
    'subagent.external': '外部文件',
    'breadcrumb.root': '根轨迹',

    'uploader.title': 'Harbor 轨迹查看器',
    'uploader.tagline':
      '拖入 ATIF 轨迹文件 (.json)，可视化时间线、工具调用、指标与代码差异。',
    'uploader.drop': '将轨迹文件拖到这里',
    'uploader.browse': '或点击选择文件',
    'uploader.openFolder': '打开文件夹',
    'uploader.noFolderTrajectories': '文件夹里没有找到轨迹文件。',
    'uploader.hintLocation':
      'ATIF 轨迹是 Harbor 写入任务日志目录的 *.trajectory.json 文件。',
    'uploader.hintCli': '你也可以在终端运行',
    'uploader.emptyFile': '文件为空。',
    'uploader.noMessages': '未找到可渲染的步骤 —— 这是一个 Harbor ATIF (.json) 轨迹文件吗？',
    'uploader.feat1': '步骤时间线与工具调用',
    'uploader.feat2': '按文件代码差异',
    'uploader.feat3': '指标、子智能体与多任务目录',
    'uploader.demoAlt': 'Harbor 轨迹查看器截图',
    'uploader.sister': '姊妹项目',
    'uploader.sisterDesc': '面向 Claude Code .jsonl 会话日志的同款查看器',
    'uploader.ccAbout': '了解 Claude Code',

    'landing.nav.features': '功能',
    'landing.nav.quickstart': '快速开始',
    'landing.nav.demo': '在线演示',
    'landing.backHome': '返回首页',
    'landing.hero.badge': '开源 · 浏览器中运行',
    'landing.hero.title': '看清 Harbor 智能体的每一步。',
    'landing.hero.subtitle':
      '可视化 Harbor ATIF 轨迹（.json）：以清晰的时间线呈现提示词、思考、工具调用与子代理，并按文件展示红 / 绿代码差异及运行指标。可从命令行打开，也可直接在浏览器拖入文件。',
    'landing.hero.tryDemo': '试用在线演示',
    'landing.hero.viewGithub': '在 GitHub 查看',
    'landing.hero.copied': '已复制！',
    'landing.features.title': '所需的一切，尽在一屏',
    'landing.features.subtitle': '无需安装即可体验 —— 在线演示完全在浏览器本地运行。',
    'landing.feat.timeline.title': '清晰的时间线',
    'landing.feat.timeline.desc':
      '提示词、思考、聚合的工具调用与委派的子代理按序排列，再长的运行也能像故事一样读下来。',
    'landing.feat.tools.title': '工具调用一目了然',
    'landing.feat.tools.desc': '每个工具的输入与结果都被归组并格式化，不必再翻阅原始 JSON。',
    'landing.feat.diffs.title': '按文件的代码差异',
    'landing.feat.diffs.desc':
      '所有编辑按文件聚合为红 / 绿差异（统一或分栏视图）；若存在，则优先展示 verifier 的 model_patch.diff。',
    'landing.feat.theme.title': '主题与多语言',
    'landing.feat.theme.desc': '深色 / 浅色主题、中文 / English，并跨会话记住你的选择。',
    'landing.quickstart.title': '快速开始',
    'landing.quickstart.subtitle': '指向任意 Harbor 轨迹文件或任务目录 —— 零配置。',
    'landing.quickstart.cliNote': '直接在终端打开一个轨迹：',
    'landing.quickstart.browserNote': '更喜欢浏览器？打开在线演示并拖入一个 .json 文件即可。',
    'landing.quickstart.openDemo': '打开在线演示 →',
    'landing.footer.tagline': '在浏览器中可视化 Harbor ATIF 轨迹。',
    'landing.footer.github': 'GitHub',
    'landing.footer.npm': 'npm',
    'landing.footer.demo': '在线演示',
  },
}

const STORAGE_KEY = 'hbtv-lang'

export function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'en' || saved === 'zh') return saved
  } catch {
    /* ignore */
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language : 'en'
  return nav && nav.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

export type TFunc = (key: string, vars?: Record<string, string | number>) => string

interface I18nApi {
  lang: Lang
  setLang: (l: Lang) => void
  t: TFunc
}

const I18nContext = createContext<I18nApi>({
  lang: 'en',
  setLang: () => {},
  t: (k) => k,
})

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detectLang)

  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    try {
      localStorage.setItem(STORAGE_KEY, l)
    } catch {
      /* ignore */
    }
  }, [])

  const t = useCallback<TFunc>(
    (key, vars) => {
      const table = messages[lang]
      let str = table[key] ?? messages.en[key] ?? key
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v))
        }
      }
      return str
    },
    [lang],
  )

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nApi {
  return useContext(I18nContext)
}
