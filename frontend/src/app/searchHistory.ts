import { useSyncExternalStore } from 'react'

// Per browser, newest first.

const KEY = 'kanso.searchHistory'
const LIMIT = 5
const listeners = new Set<() => void>()

function stored(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((q): q is string => typeof q === 'string').slice(0, LIMIT) : []
  } catch {
    return [] // storage blocked or unreadable
  }
}

let history = stored()

function save(next: string[]) {
  history = next
  try {
    if (next.length) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch {
    // storage blocked: kept until the page reloads
  }
  listeners.forEach((listener) => listener())
}

export function addSearch(query: string) {
  const q = query.trim()
  if (q) save([q, ...history.filter((other) => other !== q)].slice(0, LIMIT))
}

export function removeSearch(query: string) {
  save(history.filter((other) => other !== query))
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSearchHistory(): string[] {
  return useSyncExternalStore(subscribe, () => history)
}
