const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')

async function main () {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'logger-glob-{1,2}-'))
  try {
    fs.writeFileSync(path.join(cwd, 'keep.js'), '')
    fs.writeFileSync(path.join(cwd, 'skip.js'), '')
    for (const consumer of ['jest-config', '@jest/reporters', 'jest-runtime', 'test-exclude']) {
      const fromConsumer = createRequire(require.resolve(`${consumer}/package.json`))
      const { glob, globSync } = fromConsumer('glob')
      const options = { cwd, root: cwd, ignore: ['/skip.js'] }
      assert.deepEqual((await glob('*.js', options)).sort(), ['keep.js'], consumer)
      assert.deepEqual(globSync('*.js', options).sort(), ['keep.js'], consumer)
    }
    const TestExclude = require('test-exclude')
    const exclude = new TestExclude({ cwd, include: ['**/*.js'], exclude: ['skip.js'] })
    assert.deepEqual(exclude.globSync().sort(), ['keep.js'])
    assert.deepEqual((await exclude.glob()).sort(), ['keep.js'])
    console.log('Jest and coverage glob exclusion checks passed in a directory containing braces')
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
