import { createContext, useContext } from 'react'

/**
 * #100: what the live page's rows need to open a file in the file panel,
 * without passing it through every component: the file a Write or Edit
 * step sent, a brief's attached file for one of its `affects` items, and
 * how to open one. Null outside the live page (rows then show plain text).
 */
export interface FileLinks {
  /** The path of the file change a step sent, or null. */
  stepFile: (stepId: number) => string | null
  /** The path of the file a brief attached for an `affects` item, or null. */
  attached: (decisionId: string, item: string) => string | null
  open: (path: string) => void
}

export const FilesContext = createContext<FileLinks | null>(null)

export const useFileLinks = () => useContext(FilesContext)
