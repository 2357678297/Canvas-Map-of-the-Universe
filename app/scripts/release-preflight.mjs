import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { validateThemeFiles } from './validate-theme-deployment.mjs'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const warnings = []
const file = (...parts) => path.join(root, ...parts)
const rel = (abs) => path.relative(root, abs).replaceAll(path.sep, '/')
const exists = (...parts) => fs.existsSync(file(...parts))
const read = (...parts) => fs.readFileSync(file(...parts), 'utf8')
const fail = (message) => failures.push(message)
const warn = (message) => warnings.push(message)
const sha = (abs) => crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex')
function assertContains(label, text, pattern) {
  if (typeof pattern === 'string' ? !text.includes(pattern) : !pattern.test(text)) fail(`${label} missing ${typeof pattern === 'string' ? `"${pattern}"` : `pattern ${pattern}`}`)
}
function compareFiles(leftParts, rightParts) {
  const left = file(...leftParts)
  const right = file(...rightParts)
  if (!fs.existsSync(left)) return fail(`missing ${rel(left)}`)
  if (!fs.existsSync(right)) return fail(`missing ${rel(right)}`)
  if (sha(left) !== sha(right)) fail(`not synced: ${rel(left)} != ${rel(right)}`)
}
function walkFiles(rootDir, current = rootDir, output = []) {
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const absolute = path.join(current, entry.name)
    if (entry.isDirectory()) walkFiles(rootDir, absolute, output)
    else if (entry.isFile()) output.push(path.relative(rootDir, absolute))
  }
  return output
}
function checkDistEntry() {
  const indexPath = file('dist', 'index.html')
  if (!fs.existsSync(indexPath)) return fail('missing dist/index.html')
  const html = fs.readFileSync(indexPath, 'utf8')
  const scripts = [...html.matchAll(/src="\/(assets\/[^\"]+\.js)"/g)].map((m) => m[1])
  const styles = [...html.matchAll(/href="\/(assets\/[^\"]+\.css|bg\.css[^\"]*)"/g)].map((m) => m[1])
  if (!scripts.length) fail('dist/index.html has no JS entry')
  for (const asset of scripts) if (!exists('dist', asset)) fail(`dist/index.html references missing JS: /${asset}`)
  for (const asset of styles) if (!exists('dist', asset.split('?')[0])) fail(`dist/index.html references missing CSS: /${asset}`)
}
function checkCssUrls(cssRelPath) {
  const cssPath = file(cssRelPath)
  if (!fs.existsSync(cssPath)) return fail(`missing ${cssRelPath}`)
  const css = fs.readFileSync(cssPath, 'utf8')
  for (const [, ref] of css.matchAll(/url\((['"]?)(\/[^)'\"]+)\1\)/g)) {
    const clean = decodeURIComponent(ref.split('?')[0]).replace(/^\/+/, '')
    if (!exists('dist', clean) && !exists('public', clean)) fail(`${cssRelPath} references missing static asset: ${ref}`)
  }
}
function checkPublicDistStaticTree() {
  if (!exists('public')) return fail('missing public directory')
  if (!exists('dist')) return fail('missing dist directory')
  for (const relative of walkFiles(file('public'))) {
    const source = file('public', relative)
    const deployed = file('dist', relative)
    const label = relative.replaceAll(path.sep, '/')
    if (!fs.existsSync(deployed)) { fail(`dist missing public static asset: ${label}`); continue }
    if (fs.statSync(source).size !== fs.statSync(deployed).size) fail(`public/dist static size mismatch: ${label}`)
  }
}
function checkLalangExpressions() {
  for (const name of ['happy.png', 'question.png', 'thinking.png']) {
    for (const rootName of ['public', 'dist']) if (!exists(rootName, 'agent', 'lalang', 'expressions', name)) fail(`missing ${rootName}/agent/lalang/expressions/${name}`)
  }
}
function checkReleaseSafety() {
  const packageText = read('package.json')
  if (!packageText.includes('"build"')) fail('package build script missing')
  const serverText = read('server', 'server.js')
  assertContains('single-origin server', serverText, 'dist')
  if (exists('dist', 'server')) fail('dist contains server directory')
  for (const forbidden of ['server/.env', 'server/data', 'node_modules']) if (walkFiles(file('dist')).some((item) => item.includes(forbidden))) warn(`dist includes unexpected path marker: ${forbidden}`)
  for (const relative of [['server', 'services', 'provider-runtime-policy.js'], ['server', 'services', 'billing-wallet-service.js']]) if (!exists(...relative)) fail(`missing ${relative.join('/')}`)
}
function checkDeploymentScripts() {
  try {
    const result = validateThemeFiles(root, { baseline: '.tmp/theme-deployment-baseline.json' })
    for (const error of result.errors) fail(`deployment contract: ${error}`)
  } catch (error) {
    fail(`deployment contract: ${error.message}`)
  }
}
checkDistEntry()
checkCssUrls('dist/bg.css')
checkPublicDistStaticTree()
checkLalangExpressions()
checkReleaseSafety()
checkDeploymentScripts()
for (const item of warnings) console.warn(`WARN ${item}`)
if (failures.length) {
  console.error('\nRelease preflight failed:')
  for (const item of failures) console.error(`- ${item}`)
  process.exit(1)
}
console.log('Release preflight passed.')
