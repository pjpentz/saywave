import assert from 'node:assert/strict'
import test from 'node:test'

import { REVIEW_MARKDOWN_TRANSFORMERS } from '../src/renderer/components/functional/editor/reviewMarkdownTransformers.ts'

const unorderedListTransformer = REVIEW_MARKDOWN_TRANSFORMERS.find(
  (transformer) =>
    transformer.type === 'element' &&
    transformer.dependencies.some((dependency) => dependency.getType() === 'list')
)

test('review editor recognizes star and dash bullet markers', () => {
  assert.ok(unorderedListTransformer)
  assert.ok('regExp' in unorderedListTransformer)

  for (const marker of ['-', '–', '—', '*']) {
    assert.equal(unorderedListTransformer.regExp.test(`${marker} `), true)
  }
  assert.equal(unorderedListTransformer.regExp.test('+ '), false)
})

test('review editor bullet shortcuts preserve leading indentation', () => {
  assert.ok(unorderedListTransformer)
  assert.ok('regExp' in unorderedListTransformer)

  assert.equal(unorderedListTransformer.regExp.exec('    - ')?.[1], '    ')
  assert.equal(unorderedListTransformer.regExp.test('not-a-list '), false)
})
