import React, { useState } from 'react'
import { Plus, Briefcase, Home, Loader2 } from 'lucide-react'
import { SettingsMenu } from './SettingsMenu'
import { lensTrack } from '../openlens.js'

// Board switch (Pro / Personal), settings, title, counter and the new-task form.
export function BoardHeader({ mode, onModeChange, loading, todoCount, onAddTask, settings }) {
  const [input, setInput] = useState('')
  const isPro = mode === 'pro'

  const switchTo = (next) => () => {
    if (mode !== next) lensTrack('board_switched')
    onModeChange(next)
  }

  const submit = (e) => {
    e.preventDefault()
    if (!input.trim()) return
    onAddTask(input)
    setInput('')
  }

  const tab = (active) =>
    `px-4 py-1.5 rounded-sm text-sm font-bold flex items-center gap-2 transition-all ${active ? 'bg-white text-black shadow-[2px_2px_0px_0px_#00000080]' : 'text-black/70'}`

  return (
    <div className="flex flex-col md:flex-row justify-between mb-8 gap-4 bg-[#FFDF91] p-4 rounded-none border-2 border-black">
      <div className="flex flex-col gap-4 w-full md:w-auto">
        <div className="flex justify-between items-center w-full md:w-auto gap-4">
          <div className="bg-black/10 p-1 rounded-sm inline-flex items-center self-start border-2 border-black">
            <button
              onClick={switchTo('pro')}
              data-feature="switch-board"
              aria-pressed={isPro}
              className={tab(isPro)}
            >
              <Briefcase size={16} /> Pro
            </button>
            <button
              onClick={switchTo('perso')}
              data-feature="switch-board"
              aria-pressed={!isPro}
              className={tab(!isPro)}
            >
              <Home size={16} /> Personal
            </button>
            <div className="w-px h-4 bg-black/20 mx-1"></div>
            <SettingsMenu {...settings} />
          </div>
        </div>
        <div>
          <h1 className="text-2xl font-bold flex gap-2 items-center text-black">
            <img src="/favicon.svg" alt="" className="w-8 h-8" /> My Vibecodé Kanban
          </h1>
          <div className="flex items-center gap-2 text-black/80 text-sm mt-1">
            {loading ? (
              <span className="flex items-center gap-1">
                <Loader2 className="animate-spin" size={14} /> Synchronizing...
              </span>
            ) : (
              <span>{todoCount} tasks to do</span>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-col md:flex-row gap-2 md:items-center">
        <form
          onSubmit={submit}
          data-feature="add-task"
          className="flex gap-2 items-center w-full md:w-auto"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-label="New task"
            className="bg-white p-3 rounded-none w-full md:w-80 outline-none border-2 border-black focus:shadow-[2px_2px_0px_0px_#000] transition-none"
            placeholder={`New ${isPro ? 'Pro' : 'Personal'} task...`}
          />
          <button
            type="submit"
            data-feature="add-task"
            aria-label="Add task"
            className="bg-[#88D8B0] text-black p-3 rounded-none font-bold border-2 border-black shadow-[2px_2px_0px_0px_#000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-none"
            disabled={loading}
          >
            <Plus />
          </button>
        </form>
      </div>
    </div>
  )
}
