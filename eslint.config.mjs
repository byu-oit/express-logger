import neostandard from 'neostandard'

export default neostandard({
  ts: {
    typeChecking: true,
    project: ['./tsconfig.json', './tsconfig.eslint.json']
  },
  ignores: ['dist/**', 'coverage/**']
})
