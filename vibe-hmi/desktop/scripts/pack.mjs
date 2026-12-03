/**
 * 打包 Electron 版上位机：一个安装包 + 一个便携 zip。
 *
 *   node scripts/pack.mjs                  界面 → 后台 → 安装包 → 便携 zip，全部重做
 *   node scripts/pack.mjs --skip-backend   后台已经打过（build/backend 里有）就不重新打
 *   node scripts/pack.mjs --portable-only  只重做便携 zip
 *
 * 前提：vibe-hmi/.venv（里面有 PyInstaller），desktop 下 npm install 过。
 * 产物在 desktop/dist-electron/ 下（不入库）：
 *   vibe-hmi-setup-<版本>.exe    安装包：装到当前用户下，不需要管理员权限；数据在 %APPDATA%\vibe-hmi\data
 *   vibe-hmi-portable-<版本>.zip 便携版：解压出来是一个 vibe-hmi 文件夹，数据就在这个文件夹里
 *   win-unpacked/                没压缩的程序本身（安装包装的就是它；验证打包结果时直接用它）
 *   portable/vibe-hmi/            便携 zip 的来源
 *
 * 两件事要知道：
 * - 随包带的配置：vibe-hmi/config/*.json 会打进包里（安装包在 resources/config-defaults/ 下，便携版直接在 config/ 里），
 *   其中的 model_config.json 含 API Key。所以 dist-electron/ 不入库，打出来的包只发给信得过的人。
 * - 第一次打包要下载 Electron 本体和 nsis 等工具，默认从 GitHub 下；这台机器连不上 GitHub，
 *   所以脚本在没有另外指定时改用 npmmirror 的镜像（下面 ELECTRON_MIRROR、BUILDER_BINARIES_MIRROR 两行；改成空字符串就回到 GitHub）。
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const DESKTOP = resolve(import.meta.dirname, '..')
const PROJECT = resolve(DESKTOP, '..') // vibe-hmi/
const VENV_PYTHON = join(PROJECT, '.venv', 'Scripts', 'python.exe')
// Windows 10 自带的压缩工具（bsdtar），按扩展名生成 zip
const TAR = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
const DIST = join(DESKTOP, 'dist-electron')
/**
 * 连不上 GitHub 时改用的两个镜像（环境变量已经设了就用环境变量的）；空字符串 = 从 GitHub 下（electron-builder 的默认）：
 * - Electron 本体和它的校验文件（ELECTRON_MIRROR）
 * - electron-builder 自己的打包工具：nsis、7zip 等（ELECTRON_BUILDER_BINARIES_MIRROR）
 */
const ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
const BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'

const args = new Set(process.argv.slice(2))
const skipBackend = args.has('--skip-backend')
const portableOnly = args.has('--portable-only')
const pkg = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf8'))

/** 便携版的标记：程序旁边有这个文件，数据目录就用程序所在的目录（见 src/main/index.ts 的 packagedRoot） */
const PORTABLE_NOTE = [
  '这是一个标记文件：程序旁边有它，数据目录就用程序所在的这个文件夹（config、save、history 都在这里）。',
  '删掉它再运行，数据会改放到 %APPDATA%\\vibe-hmi\\data（这个文件夹里原来的数据不会自动搬过去）。',
  ''
].join('\r\n')

const README = [
  'vibe-hmi 便携版',
  '',
  '用法：双击 vibe-hmi.exe。整个文件夹可以拷到任何地方（U 盘、别的电脑），配置和历史数据都跟着走。',
  '',
  '数据在哪：',
  '  config\\   设备、参数、策略、模型配置',
  '  save\\     历史数据库（history.db）',
  '  history\\  串口日志',
  '换新版本的时候不要直接盖住旧的文件夹：先把旧文件夹里的 config、save、history 拷出来，再放进新解压的文件夹。',
  '',
  '和安装版的区别：安装版的数据在 %APPDATA%\\vibe-hmi\\data，卸载、升级都不会动它；便携版的数据就在这个文件夹里。',
  '程序界面最下面的状态栏写着当前的数据目录。',
  '',
  '不要同时开两个 vibe-hmi（便携版和安装版、或者和旧版）：串口同一时间只能被一个程序占用。',
  ''
].join('\r\n')

function run(title, command, commandArgs, options = {}) {
  console.log(`\n■ ${title}`)
  const result = spawnSync(command, commandArgs, { stdio: 'inherit', cwd: DESKTOP, ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${title}失败（退出码 ${result.status}）`)
}

/** 一个文件或目录（连带着里面所有文件）占了多少 MB */
function megabytes(path) {
  const total = (item) => {
    const stat = statSync(item)
    if (!stat.isDirectory()) return stat.size
    return readdirSync(item).reduce((sum, name) => sum + total(join(item, name)), 0)
  }
  return (total(path) / 1024 / 1024).toFixed(1)
}

function copyShippedConfig(target) {
  /** 便携版的 config/ 就是数据目录的 config/：把随包带的配置直接放进去 */
  mkdirSync(target, { recursive: true })
  const names = readdirSync(join(PROJECT, 'config')).filter((name) => name.endsWith('.json'))
  for (const name of names) cpSync(join(PROJECT, 'config', name), join(target, name))
  return names
}

function buildPortable() {
  console.log('\n■ 便携 zip')
  const source = join(DIST, 'win-unpacked')
  if (!existsSync(join(source, 'vibe-hmi.exe'))) throw new Error(`找不到 ${join(source, 'vibe-hmi.exe')}：先打安装包`)
  const staging = join(DIST, 'portable')
  const target = join(staging, 'vibe-hmi')
  rmSync(staging, { recursive: true, force: true })
  cpSync(source, target, { recursive: true })
  writeFileSync(join(target, 'portable.flag'), PORTABLE_NOTE)
  // 记事本要靠 BOM 才认得出 UTF-8
  writeFileSync(join(target, 'README.txt'), `\ufeff${README}`)
  const shipped = copyShippedConfig(join(target, 'config'))
  const zip = join(DIST, `vibe-hmi-portable-${pkg.version}.zip`)
  rmSync(zip, { force: true })
  run('压缩', TAR, ['-a', '-c', '-f', zip, 'vibe-hmi'], { cwd: staging })
  return { zip, shipped }
}

if (!existsSync(VENV_PYTHON)) {
  throw new Error(`找不到 ${VENV_PYTHON}：先在 vibe-hmi/ 下建虚拟环境并装依赖（见上一级 README）`)
}

if (!portableOnly) {
  run('界面：类型检查 + 构建', 'npm run build', { shell: true })
  if (!skipBackend) {
    run('后台：PyInstaller', VENV_PYTHON, [
      '-m', 'PyInstaller', 'packaging/backend.spec', '--noconfirm',
      '--distpath', 'build/backend', '--workpath', 'build/pyinstaller'
    ])
  } else if (!existsSync(join(DESKTOP, 'build', 'backend', 'vibe-hmi-backend', 'vibe-hmi-backend.exe'))) {
    throw new Error('build/backend 里没有后台程序：去掉 --skip-backend，先把它打出来')
  }
  run('安装包：electron-builder', process.execPath, ['node_modules/electron-builder/cli.js', '--win', 'nsis', '--publish', 'never'], {
    env: {
      ...process.env,
      ELECTRON_MIRROR: process.env.ELECTRON_MIRROR ?? ELECTRON_MIRROR,
      ELECTRON_BUILDER_BINARIES_MIRROR: process.env.ELECTRON_BUILDER_BINARIES_MIRROR ?? BUILDER_BINARIES_MIRROR
    }
  })
}

mkdirSync(DIST, { recursive: true })
const { zip, shipped } = buildPortable()
const setup = join(DIST, `vibe-hmi-setup-${pkg.version}.exe`)

console.log('\n============================================================')
console.log('  打包完成')
console.log('============================================================')
if (existsSync(setup)) console.log(`  安装包    ${setup}    ${megabytes(setup)} MB`)
else console.log(`  安装包    （这次没有重做安装包）`)
console.log(`  便携 zip  ${zip}    ${megabytes(zip)} MB`)
console.log(`  随包带的配置：${shipped.join('、')}`)
console.log('\n  安装版的数据在 %APPDATA%\\vibe-hmi\\data；便携版的数据在解压出来的文件夹里。')
console.log('  包里带着 model_config.json（含 API Key）：只发给信得过的人，dist-electron/ 不要入库。')
