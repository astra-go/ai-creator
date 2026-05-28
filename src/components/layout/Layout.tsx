import { Outlet, NavLink } from 'react-router-dom'
import { cn } from '@/lib/utils'
import {
  Home, Type, Image, History, Settings,
  Video, Music, Mic, Wand2, Languages, Clapperboard, Scissors,
} from 'lucide-react'

interface NavItem {
  to: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  end?: boolean
  disabled?: boolean
}

const navItems: NavItem[] = [
  { to: '/', label: '首页', icon: Home, end: true },
  { to: '/text', label: '文本生成', icon: Type },
  { to: '/image', label: '图片生成', icon: Image },
  { to: '/video', label: '视频生成', icon: Video },
  { to: '/music', label: '音乐创作', icon: Music },
  { to: '/voice', label: '声音克隆', icon: Mic },
  { to: '/upscale', label: '画质提升', icon: Wand2 },
  { to: '/lipsync', label: 'AI 对口型', icon: Clapperboard },
  { to: '/translate', label: '视频翻译', icon: Languages },
  { to: '/subtitle-remove', label: '字幕移除', icon: Scissors },
]

export default function Layout() {
  return (
    <div className="flex h-screen bg-background overflow-hidden">
      <aside className="w-56 border-r border-border flex flex-col shrink-0">
        <div className="h-14 flex items-center px-4 border-b border-border">
          <span className="font-semibold text-sm">AI Creator</span>
        </div>
        <nav className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5">
          {navItems.map(({ to, label, icon: Icon, end, disabled }) =>
            disabled ? (
              <div
                key={to}
                className="flex items-center gap-2.5 px-3 py-2 rounded-md text-sm text-muted-foreground cursor-not-allowed opacity-50"
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
                <span className="ml-auto text-xs">即将上线</span>
              </div>
            ) : (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors',
                    isActive
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                  )
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </NavLink>
            )
          )}
        </nav>
        <div className="border-t border-border p-2">
          <NavLink
            to="/history"
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors',
                isActive
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
              )
            }
          >
            <History className="w-4 h-4 shrink-0" />
            <span>历史记录</span>
          </NavLink>
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors',
                isActive
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
              )
            }
          >
            <Settings className="w-4 h-4 shrink-0" />
            <span>设置</span>
          </NavLink>
        </div>
      </aside>
      <main className="flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  )
}
