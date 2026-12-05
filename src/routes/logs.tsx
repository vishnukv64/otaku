/**
 * Application Logs Route
 *
 * Real-time log viewer for debugging.
 * Uses SSE (Tauri events) instead of polling for auto-refresh.
 */

import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState, useRef, useCallback } from 'react'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import {
  getAppLogs,
  clearAppLogs,
  getLogFilePath,
  startLogsStream,
  stopLogsStream,
  APP_LOGS_EVENT,
  type LogEntry,
} from '../utils/tauri-commands'
import { PageHead } from '@/components/you/PageHead'
import { toolBtn } from '@/components/you/toolBtn'
import {
  RefreshCw,
  Trash2,
  FolderOpen,
  Download,
  Filter,
  Copy,
  Pause,
  Play,
  Search,
  ScrollText,
} from 'lucide-react'
import { isMobile } from '@/utils/platform'
import { ChipRow, ConfirmSheet, EmptyState, Spinner } from '@/components/mobile/you/ui'
import { notifySuccess, notifyError } from '@/utils/notify'
import { invoke } from '@tauri-apps/api/core'

export const Route = createFileRoute('/logs')({
  component: LogsScreen,
})

type LogLevel = 'all' | 'error' | 'warn' | 'info' | 'debug'

function LogsScreen() {
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [filter, setFilter] = useState<LogLevel>('all')
  const [logFilePath, setLogFilePath] = useState<string>('')
  const logsEndRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)

  const loadLogs = useCallback(async () => {
    try {
      const entries = await getAppLogs(500)
      setLogs(entries)
    } catch (error) {
      console.error('Failed to load logs:', error)
      notifyError('Load Failed', `Failed to load logs: ${error}`)
    } finally {
      setLoading(false)
    }
  }, [])

  const loadLogFilePath = async () => {
    try {
      const path = await getLogFilePath()
      setLogFilePath(path)
    } catch (error) {
      console.error('Failed to get log file path:', error)
    }
  }

  // Initial load
  useEffect(() => {
    loadLogs()
    loadLogFilePath()
  }, [loadLogs])

  // SSE-based auto-refresh
  useEffect(() => {
    if (!autoRefresh) return

    let unlisten: UnlistenFn | null = null
    let isMounted = true

    const setup = async () => {
      // Set up event listener for log updates
      unlisten = await listen<LogEntry[]>(APP_LOGS_EVENT, (event) => {
        if (isMounted) {
          setLogs(event.payload)
        }
      })

      // Start the logs stream
      try {
        await startLogsStream()
      } catch (err) {
        console.error('Failed to start logs stream:', err)
      }
    }

    setup()

    return () => {
      isMounted = false
      if (unlisten) {
        unlisten()
      }
      // Stop the stream when auto-refresh is disabled
      stopLogsStream().catch(console.error)
    }
  }, [autoRefresh])

  // Scroll to bottom when new logs arrive
  useEffect(() => {
    if (autoRefresh && logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: 'smooth' })
    }
  }, [logs, autoRefresh])

  const handleClearLogs = async () => {
    try {
      await clearAppLogs()
      setLogs([])
      notifySuccess('Logs Cleared', 'Application logs have been cleared')
    } catch (error) {
      notifyError('Clear Failed', `Failed to clear logs: ${error}`)
    }
  }

  const handleOpenLogFolder = async () => {
    if (!logFilePath) return

    try {
      // Get the directory containing the log file
      const dirPath = logFilePath.substring(0, logFilePath.lastIndexOf('/'))
      await invoke('plugin:shell|open', { path: dirPath })
    } catch (error) {
      notifyError('Open Failed', `Failed to open folder: ${error}`)
    }
  }

  const handleExportLogs = () => {
    const content = logs
      .map((log) => `[${log.timestamp}] [${log.level.toUpperCase()}] ${log.message}`)
      .join('\n')

    const blob = new Blob([content], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `otaku-logs-${new Date().toISOString().split('T')[0]}.txt`
    a.click()
    URL.revokeObjectURL(url)
    notifySuccess('Logs Exported', 'Logs have been exported')
  }

  const q = query.trim().toLowerCase()
  const filteredLogs = logs.filter((log) => {
    if (q && !log.message.toLowerCase().includes(q)) return false
    if (filter === 'all') return true
    return log.level.toLowerCase() === filter
  })

  const handleCopyLogs = async () => {
    try {
      await navigator.clipboard.writeText(
        filteredLogs
          .map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] ${l.message}`)
          .join('\n')
      )
      notifySuccess('Copied', `${filteredLogs.length} log lines copied`)
    } catch (error) {
      notifyError('Copy Failed', `${error}`)
    }
  }

  const getLevelColor = (level: string): string => {
    switch (level.toLowerCase()) {
      case 'error':
        return 'text-flag'
      case 'warn':
        return 'text-[var(--color-warn)]'
      case 'info':
        return 'text-cobalt'
      case 'debug':
        return 'text-ink-3'
      default:
        return 'text-ink-2'
    }
  }

  const getLevelBg = (level: string): string => {
    switch (level.toLowerCase()) {
      case 'error':
        return 'bg-flag/10'
      case 'warn':
        return 'bg-[var(--color-warn)]/10'
      default:
        return ''
    }
  }

  if (isMobile()) {
    const icon = 'flex h-11 w-11 items-center justify-center text-ink disabled:opacity-40'
    return (
      <div className="flex min-h-screen flex-col bg-paper px-4 pb-24 pt-2">
        <div className="mb-3 flex items-center gap-1">
          <div className="relative flex-1">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3"
              aria-hidden="true"
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search logs"
              aria-label="Search logs"
              className="min-h-[44px] w-full  border border-rule bg-sheet pl-9 pr-3 text-[15px] text-ink"
            />
          </div>
          <button
            aria-label={autoRefresh ? 'Pause live logs' : 'Resume live logs'}
            aria-pressed={autoRefresh}
            onClick={() => setAutoRefresh(!autoRefresh)}
            className={icon}
          >
            {autoRefresh ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <button
            aria-label="Copy logs"
            onClick={handleCopyLogs}
            disabled={filteredLogs.length === 0}
            className={icon}
          >
            <Copy size={18} />
          </button>
          <button
            aria-label="Export logs"
            onClick={handleExportLogs}
            disabled={logs.length === 0}
            className={icon}
          >
            <Download size={18} />
          </button>
          <button
            aria-label="Clear logs"
            onClick={() => setConfirmClear(true)}
            disabled={logs.length === 0}
            className={`${icon} !text-flag`}
          >
            <Trash2 size={18} />
          </button>
        </div>
        <ChipRow
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All', count: logs.length },
            {
              id: 'error',
              label: 'Errors',
              count: logs.filter((l) => l.level.toLowerCase() === 'error').length,
            },
            {
              id: 'warn',
              label: 'Warnings',
              count: logs.filter((l) => l.level.toLowerCase() === 'warn').length,
            },
            { id: 'info', label: 'Info' },
            { id: 'debug', label: 'Debug' },
          ]}
        />
        {autoRefresh && (
          <p className="mt-2 font-display text-[13px] text-cobalt italic">Live · auto-scrolling</p>
        )}
        <div className="mt-3 flex-1">
          {loading && logs.length === 0 ? (
            <Spinner label="Loading logs…" />
          ) : filteredLogs.length === 0 ? (
            <EmptyState
              icon={<ScrollText size={44} aria-hidden="true" />}
              title={q || filter !== 'all' ? 'No matching logs' : 'No logs yet'}
              text={
                q || filter !== 'all'
                  ? 'Try another level or search term.'
                  : 'App activity will show up here.'
              }
            />
          ) : (
            <div className="border-y border-rule font-mono-code text-xs">
              {filteredLogs.map((log, index) => (
                <div
                  key={index}
                  className={`border-b border-rule px-2.5 py-1.5 last:border-b-0 ${getLevelBg(log.level)}`}
                >
                  <div className="flex gap-2">
                    <span className={`font-semibold uppercase ${getLevelColor(log.level)}`}>
                      {log.level}
                    </span>
                    <span className="text-ink-3">{log.timestamp}</span>
                  </div>
                  <div className="mt-0.5 break-all text-ink">{log.message}</div>
                </div>
              ))}
              <div ref={logsEndRef} />
            </div>
          )}
        </div>
        <ConfirmSheet
          isOpen={confirmClear}
          onClose={() => setConfirmClear(false)}
          title="Clear all logs?"
          text="This deletes the application log. It can't be undone."
          confirmLabel="Clear logs"
          onConfirm={handleClearLogs}
        />
      </div>
    )
  }

  const iconBtn =
    'grid h-11 w-11 place-items-center border border-rule-strong text-ink hover:bg-hover disabled:opacity-40'
  return (
    <div className="mx-auto flex min-h-screen max-w-4k flex-col px-6 lg:px-14">
      <PageHead
        title="Logs"
        dek={
          <>
            <Link to="/settings" className="not-italic text-cobalt hover:underline">
              Settings
            </Link>{' '}
            ·
            <span className="font-mono-code text-[13px] not-italic">
              {logFilePath || 'Loading…'}
            </span>
          </>
        }
      >
        <div className="relative">
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as LogLevel)}
            aria-label="Level"
            className="min-h-[44px] cursor-pointer appearance-none border border-rule bg-sheet pr-9 pl-3.5 text-[15px] text-ink focus:border-cobalt focus:outline-none"
          >
            <option value="all">All Levels</option>
            <option value="error">Errors</option>
            <option value="warn">Warnings</option>
            <option value="info">Info</option>
            <option value="debug">Debug</option>
          </select>
          <Filter
            size={14}
            className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ink-2"
            aria-hidden="true"
          />
        </div>
        <button
          type="button"
          aria-pressed={autoRefresh}
          onClick={() => setAutoRefresh(!autoRefresh)}
          className={
            autoRefresh
              ? 'inline-flex min-h-[44px] items-center gap-2 bg-ink px-4 text-[15px] font-semibold text-paper'
              : toolBtn()
          }
        >
          <RefreshCw size={14} className={autoRefresh ? 'animate-spin' : ''} aria-hidden="true" />
          Live
        </button>
        <button
          type="button"
          onClick={loadLogs}
          disabled={loading}
          className={iconBtn}
          title="Refresh logs"
          aria-label="Refresh logs"
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
        <button
          type="button"
          onClick={handleExportLogs}
          disabled={logs.length === 0}
          className={iconBtn}
          title="Export logs"
          aria-label="Export logs"
        >
          <Download size={16} />
        </button>
        <button
          type="button"
          onClick={handleOpenLogFolder}
          disabled={!logFilePath}
          className={iconBtn}
          title="Open log folder"
          aria-label="Open log folder"
        >
          <FolderOpen size={16} />
        </button>
        <button
          type="button"
          onClick={handleClearLogs}
          disabled={logs.length === 0}
          className={toolBtn(true)}
        >
          <Trash2 size={16} aria-hidden="true" />
          Clear
        </button>
      </PageHead>

      <p className="mb-3 flex flex-wrap items-center gap-x-4 text-[13px] text-ink-3">
        <span>
          {filteredLogs.length} {filter === 'all' ? 'entries' : `${filter} entries`}
        </span>
        <span className="text-flag">
          {logs.filter((l) => l.level.toLowerCase() === 'error').length} errors
        </span>
        <span className="text-[var(--color-warn)]">
          {logs.filter((l) => l.level.toLowerCase() === 'warn').length} warnings
        </span>
      </p>

      {/* Logs Container */}
      <div className="flex-1 overflow-auto">
        <div className="border-y border-rule">
          {loading && logs.length === 0 ? (
            <div className="flex items-center justify-center py-20">
              <RefreshCw size={24} className="animate-spin text-ink-3" />
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="text-center py-20">
              <p className="font-display text-[22px] font-bold text-ink">
                {filter === 'all' ? 'No logs yet' : `No ${filter} logs`}
              </p>
            </div>
          ) : (
            <div className="font-mono-code text-[13px]">
              {filteredLogs.map((log, index) => (
                <div
                  key={index}
                  className={`
                    flex gap-3 border-b border-rule
                    px-3 py-1.5 last:border-b-0
                    hover:bg-hover
                    ${getLevelBg(log.level)}
                  `}
                >
                  <span className="text-ink-3 whitespace-nowrap shrink-0">{log.timestamp}</span>
                  <span
                    className={`uppercase font-semibold w-12 shrink-0 ${getLevelColor(log.level)}`}
                  >
                    {log.level}
                  </span>
                  <span className="text-ink break-all">{log.message}</span>
                </div>
              ))}
              <div ref={logsEndRef} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
