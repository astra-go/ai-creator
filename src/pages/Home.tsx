import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Type, Image, Video, Music, Mic, Wand2, Clapperboard, Languages, Scissors } from 'lucide-react'
import { ipc } from '@/lib/tauri'

interface UsageStats {
  total_tasks: number
  success_tasks: number
  failed_tasks: number
  total_cost_usd: number
}

const MODULES = [
  { to: '/text',      label: '文本生成', desc: '对话、摘要、翻译',   icon: Type,        color: 'bg-blue-500/10 text-blue-600 dark:text-blue-400' },
  { to: '/image',     label: '图片生成', desc: 'DALL·E / Stable Diffusion', icon: Image, color: 'bg-purple-500/10 text-purple-600 dark:text-purple-400' },
  { to: '/video',     label: '视频生成', desc: 'Runway Gen-3 文生视频', icon: Video,     color: 'bg-rose-500/10 text-rose-600 dark:text-rose-400' },
  { to: '/music',     label: '音乐创作', desc: 'Suno AI 音乐生成',    icon: Music,       color: 'bg-green-500/10 text-green-600 dark:text-green-400' },
  { to: '/voice',     label: '声音克隆', desc: 'ElevenLabs TTS & 克隆', icon: Mic,       color: 'bg-orange-500/10 text-orange-600 dark:text-orange-400' },
  { to: '/upscale',   label: '画质提升', desc: 'Real-ESRGAN 超分辨率', icon: Wand2,      color: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400' },
  { to: '/lipsync',          label: 'AI 对口型',  desc: 'HeyGen 视频口型同步',    icon: Clapperboard, color: 'bg-pink-500/10 text-pink-600 dark:text-pink-400' },
  { to: '/translate',        label: '视频翻译',   desc: 'Whisper + DeepL 翻译',   icon: Languages,    color: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400' },
  { to: '/subtitle-remove',  label: '字幕移除',   desc: 'ffmpeg / Replicate 修复', icon: Scissors,     color: 'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400' },
]

export default function Home() {
  const navigate = useNavigate()
  const [stats, setStats] = useState<UsageStats | null>(null)

  useEffect(() => {
    ipc<UsageStats>('get_stats').then(setStats).catch(() => {})
  }, [])

  return (
    <div className="p-8 max-w-3xl mx-auto space-y-8">
      <div>
        <h1 className="text-2xl font-bold">AI Creator</h1>
        <p className="text-muted-foreground mt-1 text-sm">选择功能模块开始创作</p>
      </div>

      {/* Stats bar */}
      {stats && (
        <div className="flex gap-4 flex-wrap">
          <StatPill label="总任务" value={stats.total_tasks} />
          <StatPill label="成功" value={stats.success_tasks} />
          <StatPill label="失败" value={stats.failed_tasks} />
          <StatPill label="累计费用" value={`$${stats.total_cost_usd.toFixed(3)}`} isString />
        </div>
      )}

      {/* Module grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {MODULES.map(({ to, label, desc, icon: Icon, color }) => (
          <button
            key={to}
            onClick={() => navigate(to)}
            className="flex flex-col gap-3 p-4 rounded-xl border border-border bg-card hover:bg-accent/50 transition-colors text-left group"
          >
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${color}`}>
              <Icon className="w-4 h-4" />
            </div>
            <div>
              <p className="text-sm font-medium leading-tight">{label}</p>
              <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{desc}</p>
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

function StatPill({ label, value, isString }: { label: string; value: number | string; isString?: boolean }) {
  return (
    <div className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-border bg-card text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{isString ? value : value.toString()}</span>
    </div>
  )
}

