/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { lstatSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const projectRoot = resolve(import.meta.dirname, '..')

const directorySize = (directory) =>
  readdirSync(directory, { withFileTypes: true }).reduce((total, entry) => {
    const entryPath = join(directory, entry.name)
    if (entry.isDirectory()) return total + directorySize(entryPath)
    if (entry.isSymbolicLink()) return total
    return total + lstatSync(entryPath).size
  }, 0)

const outDirectory = join(projectRoot, 'out')
const rendererDirectory = join(outDirectory, 'renderer')

try {
  const totalBytes = directorySize(outDirectory)
  const rendererBytes = directorySize(rendererDirectory)
  console.log(
    JSON.stringify(
      {
        schemaVersion: 1,
        outDirectory: 'out',
        rendererDirectory: 'out/renderer',
        totalBytes,
        rendererBytes
      },
      null,
      2
    )
  )
} catch (error) {
  console.error('Build output is required before measuring size. Run npm run build first.')
  if (error instanceof Error) console.error(error.message)
  process.exitCode = 1
}
