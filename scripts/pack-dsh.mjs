import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const harness = resolve(root, '../../deepseek-harness')

function parseArgs(argv) {
  const options = {
    version: undefined,
    dshRange: undefined,
    outDir: join(root, 'dist'),
    skipBuild: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--') continue
    const next = argv[i + 1]
    switch (arg) {
      case '--version':
        if (!next) throw new Error('--version requires a value')
        options.version = next
        i += 1
        break
      case '--dsh-range':
        if (!next) throw new Error('--dsh-range requires a value')
        options.dshRange = next
        i += 1
        break
      case '--out-dir':
        if (!next) throw new Error('--out-dir requires a value')
        options.outDir = resolve(root, next)
        i += 1
        break
      case '--skip-build':
        options.skipBuild = true
        break
      case '-h':
      case '--help':
        console.log(`Usage: node scripts/pack-dsh.mjs [options]

Options:
  --version <semver>   Override package version (default: package.json version)
  --dsh-range <range>  Override engines.dsh SemVer range (default: ^<current-dsh-version>)
  --out-dir <dir>      Output directory for .tgz archive (default: dist)
  --skip-build         Skip running pnpm run build before packing
`)
        process.exit(0)
      default:
        throw new Error(`Unknown option: ${arg}`)
    }
  }
  return options
}

async function manifest(directory) {
  return JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
}

function runPnpm(args, cwd = root) {
  const pkgManager = process.env.npm_execpath
  if (pkgManager && pkgManager.includes('pnpm')) {
    execFileSync(process.execPath, [pkgManager, ...args], { cwd, stdio: 'inherit' })
    return
  }
  execFileSync('pnpm', args, { cwd, stdio: 'inherit' })
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const pkg = await manifest(root)
  const { version: harnessVersion } = await manifest(join(harness, 'apps/cli'))
  const dshRange = options.dshRange ?? `^${harnessVersion}`

  if (!options.skipBuild) {
    runPnpm(['run', 'build'], root)
  }

  const peerDependencies = Object.fromEntries(
    Object.entries(pkg.peerDependencies ?? {}).map(([name, range]) => {
      if (name.startsWith('@deepseek-ai/') && typeof range === 'string' && !/^[~^>=<]/.test(range)) {
        return [name, `^${range}`]
      }
      return [name, range]
    }),
  )

  const release = {
    name: pkg.name,
    version: options.version ?? pkg.version,
    description: pkg.description,
    repository: {
      type: 'git',
      url: 'git+https://github.com/EIoT-Lab/DSH-RAG.git',
    },
    homepage: 'https://github.com/EIoT-Lab/DSH-RAG#readme',
    license: pkg.license,
    type: pkg.type,
    main: pkg.main,
    types: pkg.types,
    exports: pkg.exports,
    files: pkg.files,
    dsh: pkg.dsh,
    engines: {
      ...pkg.engines,
      dsh: dshRange,
    },
    dependencies: pkg.dependencies,
    peerDependencies,
  }

  await mkdir(options.outDir, { recursive: true })
  const stage = await mkdtemp(join(options.outDir, '.stage-dsh-rag-'))
  try {
    await writeFile(join(stage, 'package.json'), JSON.stringify(release, null, 2) + '\n')
    await cp(join(root, 'lib'), join(stage, 'lib'), { recursive: true })
    for (const file of ['cordis.patch.yml', 'README.md', 'README.zh.md', 'LICENSE']) {
      await cp(join(root, file), join(stage, file))
    }
    runPnpm(['pack', '--pack-destination', options.outDir], stage)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

await main()
