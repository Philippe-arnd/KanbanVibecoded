import React from 'react'
import { Link, Navigate } from 'react-router-dom'
import {
  Bot,
  CalendarDays,
  CheckSquare,
  Code,
  DoorOpen,
  Lock,
  Monitor,
  MousePointer,
  Plug,
  Puzzle,
  WifiOff,
} from 'lucide-react'
import { SOURCE_URL, isHosted } from './source'
import { useAuth, wasSignedIn } from './hooks/useAuth'

const FEATURES = [
  {
    title: 'Time Columns',
    color: 'bg-[#FFC8A2]',
    Icon: CalendarDays,
    text: 'Today, Tomorrow, This Week, This Month, Later. Plan by when, not by status.',
  },
  {
    title: 'Dual Space',
    color: 'bg-[#FFB7C5]',
    Icon: CheckSquare,
    text: 'Switch between PRO and PERSONAL mode as fast as a floppy disk. No more mixing groceries and deadlines.',
  },
  {
    title: 'Drag & Drop',
    color: 'bg-[#FFDF91]',
    Icon: MousePointer,
    text: 'Click, hold, move. Deleted something by mistake? Hit Undo, or take it out of the trash within 30 days.',
  },
  {
    title: 'Encrypted',
    color: 'bg-[#89CFF0]',
    Icon: Lock,
    text: 'Task titles are encrypted at rest with a key per user, and the database only shows you your own rows.',
  },
  {
    title: 'K-Liwy',
    color: 'bg-[#88D8B0]',
    Icon: Bot,
    text: 'A pixel-art assistant who watches your workload and cheers you on (or tells you to slow down).',
  },
  {
    title: 'Offline Ready',
    color: 'bg-[#C9B8F0]',
    Icon: WifiOff,
    text: 'Install it on your phone or desktop. The app opens even when the modem is unplugged.',
  },
  {
    title: 'Agent Ready',
    color: 'bg-[#FFC8A2]',
    Icon: Plug,
    text: 'Plug in your AI agent (MCP) or a script with its own token, read-only if you like. A log shows what it did, and one click undoes its deletions.',
  },
  {
    title: 'Bring Your Own UI',
    color: 'bg-[#FFB7C5]',
    Icon: Puzzle,
    text: 'The app runs on a public, documented API. Build the view you want on the same board, or have an agent build it.',
  },
  {
    title: 'No Lock-In',
    color: 'bg-[#FFDF91]',
    Icon: DoorOpen,
    text: 'Export everything in one readable file, mirror it to your own disk, host the app yourself, or delete your account. The door is open both ways.',
  },
]

const SYSTEM_CHECK = [
  ['ENCRYPTION', 'AES-256-GCM'],
  ['ROW LEVEL SECURITY', 'ON'],
  ['EXPORT', 'OPEN FORMAT'],
  ['ADS AND TRACKING COOKIES', 'NONE'],
  // How our own instance is run: another host may do otherwise
  ...(isHosted()
    ? [
        ['BACKUPS', 'DAILY + OFF-SITE'],
        ['DOWNTIME DURING UPDATES', '0 SEC'],
      ]
    : []),
]

export function Landing() {
  const { session, loading } = useAuth()

  // Redirect during render, not in an effect: an effect runs after the paint,
  // so a signed-in user used to see the whole landing for a frame.
  if (session) return <Navigate to="/app" replace />

  if (loading) {
    // A returning user is almost always headed for the board: show nothing
    // rather than a landing-styled screen.
    if (wasSignedIn()) return null
    return (
      <div className="min-h-screen bg-[#586A7A] flex items-center justify-center">
        <div className="text-white font-mono animate-pulse">LOADING SYSTEM...</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#586A7A] font-mono text-black p-4 md:p-8">
      {/* Main Window Container */}
      <div className="max-w-6xl mx-auto bg-[#E0EBDD] border-2 border-black shadow-[8px_8px_0px_black]">
        {/* Navbar / Menu */}
        <div className="border-b-2 border-black bg-[#E0EBDD] p-4 flex justify-between items-center sticky top-0 z-10">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-black flex items-center justify-center text-white font-bold text-xl">
              K
            </div>
            <span className="font-bold text-lg tracking-tight uppercase hidden md:inline">
              Vibecodé Systems Inc.
            </span>
          </div>
          <Link
            to="/login"
            className="bg-[#89CFF0] hover:bg-[#7bc0e0] text-black font-bold py-2 px-6 border-2 border-black shadow-[4px_4px_0px_black] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-none flex items-center gap-2"
          >
            <Monitor size={18} />
            LAUNCH APP
          </Link>
        </div>

        {/* HERO SECTION */}
        <div className="p-8 md:p-20 flex flex-col items-center text-center border-b-2 border-black bg-graphy">
          <div className="inline-block bg-[#FFC8A2] border-2 border-black px-4 py-1 mb-6 font-bold text-sm shadow-[4px_4px_0px_black] rotate-2">
            NEW! OPEN TO YOUR AGENTS
          </div>
          <h1 className="text-4xl md:text-7xl font-black mb-6 uppercase tracking-tighter leading-none">
            Manage your life
            <br />
            with a super OS.
          </h1>
          <p className="text-lg md:text-xl mb-10 max-w-2xl font-bold text-gray-700">
            No more soft and round modern software. Discover the raw power of Neo-Retro Kanban.
            Organize your Pro and Personal tasks with a style that rocks. Your board, your data,
            your agents.
          </p>
          <div className="flex flex-col md:flex-row gap-6">
            <Link
              to="/login"
              className="bg-[#88D8B0] text-black text-xl font-bold py-4 px-10 border-2 border-black shadow-[6px_6px_0px_black] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none hover:bg-[#75cba0] transition-none"
            >
              START NOW {'>'}
            </Link>
            <a
              href={SOURCE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-[#E0EBDD] text-black text-xl font-bold py-4 px-10 border-2 border-black shadow-[6px_6px_0px_black] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none hover:bg-white transition-none"
            >
              LEARN MORE
            </a>
          </div>
        </div>

        {/* FEATURES GRID */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-[2px] bg-black">
          {FEATURES.map(({ title, color, Icon, text }) => (
            <div
              key={title}
              className="p-10 bg-[#E0EBDD] hover:bg-[#FFFFE1] transition-colors group"
            >
              <div
                className={`w-16 h-16 ${color} border-2 border-black mb-6 flex items-center justify-center shadow-[4px_4px_0px_black] group-hover:translate-x-1 group-hover:translate-y-1 group-hover:shadow-none transition-all`}
              >
                <Icon size={32} aria-hidden="true" />
              </div>
              <h3 className="text-2xl font-bold mb-3 uppercase">{title}</h3>
              <p className="text-gray-700 leading-relaxed">{text}</p>
            </div>
          ))}
        </div>

        {/* SYSTEM CHECK / TERMINAL */}
        <div className="bg-black text-green-400 p-8 font-mono border-t-2 border-black">
          <p className="mb-2">{'>'} RUNNING SYSTEM_CHECK.EXE...</p>
          <div className="border border-green-700 p-4 bg-gray-900 mb-4 space-y-1">
            {SYSTEM_CHECK.map(([label, value]) => (
              <p key={label} className="flex justify-between gap-4">
                <span>{label}</span>
                <span className="text-white">
                  {value} <span className="text-green-400">[OK]</span>
                </span>
              </p>
            ))}
          </div>
          <p className="animate-pulse">{'>'} _</p>
        </div>

        {/* FOOTER */}
        <div className="bg-[#E0EBDD] p-6 text-center border-t-2 border-black text-sm font-bold uppercase flex flex-col items-center gap-2">
          <p>© 2026 Vibecodé Systems. Free software, yours to run and change.</p>
          <a
            href={SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-black/60 transition-colors"
          >
            Source code (AGPL-3.0) <Code size={16} />
          </a>
          <Link to="/privacy" className="underline hover:text-black/60">
            Privacy
          </Link>
          <p className="opacity-50">Optimized for Netscape Navigator and Internet Explorer 4.0.</p>
        </div>
      </div>
    </div>
  )
}
